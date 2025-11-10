// server.js - API Node.js cho PCCC + Realtime Dashboard
const cors = require('cors');
app.use(cors());
const express = require('express');
const mqtt = require('mqtt');
const http = require('http');
const socketIo = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, { cors: { origin: "*" } });

app.use(express.json());

// === THƯ MỤC LƯU DỮ LIỆU ===
const DATA_DIR = path.join(__dirname, 'data');
const LOG_FILE = path.join(DATA_DIR, 'sensor.log');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);

// === KẾT NỐI MQTT (HiveMQ Cloud) ===
const mqttClient = mqtt.connect('mqtts://d57b2c70e92640f7bc8f878a251d4666.s1.eu.hivemq.cloud:8883', {
  username: 'ADMIN1',
  password: 'Quang123456',
  rejectUnauthorized: false
});

mqttClient.on('connect', () => {
  console.log('MQTT: Đã kết nối HiveMQ');
  mqttClient.subscribe('pccc/sensor');
});

mqttClient.on('message', (topic, message) => {
  if (topic === 'pccc/sensor') {
    try {
      const data = JSON.parse(message.toString());
      saveAndBroadcast(data);
    } catch (err) {
      console.error('Lỗi parse JSON:', err.message);
    }
  }
});

// === HÀM LƯU + GỬI REALTIME ===
function saveAndBroadcast(data) {
  const time = new Date().toISOString();
  const logLine = `${time} | Temp: ${data.temp}°C | Hum: ${data.hum}%\n`;
  fs.appendFile(LOG_FILE, logLine, () => {});

  io.emit('sensor', { time, ...data }); // Gửi tới web
  console.log('API: Nhận & phát →', data);
}

// === API ENDPOINTS ===

// 1. POST: Nhận dữ liệu từ ESP32 (nếu gửi trực tiếp)
app.post('/api/sensor', (req, res) => {
  const data = req.body;
  if (data.temp !== undefined && data.hum !== undefined) {
    saveAndBroadcast(data);
    res.json({ status: 'OK', received: data });
  } else {
    res.status(400).json({ error: 'Thiếu temp hoặc hum' });
  }
});

// 2. GET: Lấy dữ liệu mới nhất
app.get('/api/latest', (req, res) => {
  fs.readFile(LOG_FILE, 'utf8', (err, data) => {
    if (err || !data.trim()) return res.json({ temp: null, hum: null });
    const lines = data.trim().split('\n');
    const last = lines[lines.length - 1];
    const match = last.match(/Temp: ([\d.]+)°C.*Hum: ([\d.]+)%/);
    if (match) {
      res.json({ temp: parseFloat(match[1]), hum: parseFloat(match[2]) });
    } else {
      res.json({ temp: null, hum: null });
    }
  });
});

// 3. GET: Lấy lịch sử (20 dòng cuối)
app.get('/api/history', (req, res) => {
  fs.readFile(LOG_FILE, 'utf8', (err, data) => {
    if (err || !data.trim()) return res.json([]);
    const lines = data.trim().split('\n').slice(-20);
    const history = lines.map(line => {
      const [time, rest] = line.split(' | ');
      const temp = rest.match(/Temp: ([\d.]+)°C/)?.[1];
      const hum = rest.match(/Hum: ([\d.]+)%/)?.[1];
      return { time, temp: parseFloat(temp), hum: parseFloat(hum) };
    });
    res.json(history);
  });
});

// 4. DASHBOARD REALTIME
app.get('/', (req, res) => {
  res.send(`
<!DOCTYPE html>
<html>
<head>
  <title>PCCC API - Realtime</title>
  <meta charset="UTF-8">
  <script src="/socket.io/socket.io.js"></script>
  <style>
    body { font-family: Arial; background: #f0f2f5; margin: 0; padding: 20px; }
    .card { background: white; padding: 20px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); margin-bottom: 20px; }
    h1 { color: #2c3e50; text-align: center; }
    .value { font-size: 2em; font-weight: bold; text-align: center; }
    .temp { color: #e74c3c; }
    .hum { color: #3498db; }
    #log { max-height: 300px; overflow-y: auto; background: #f8f9fa; padding: 10px; border-radius: 8px; font-family: monospace; font-size: 0.9em; }
    .api { background: #ecf0f1; padding: 15px; border-radius: 8px; margin-top: 20px; }
    code { background: #2c3e50; color: #ecf0f1; padding: 2px 6px; border-radius: 4px; }
  </style>
</head>
<body>
  <h1>PCCC - HỆ THỐNG GIÁM SÁT NHIỆT ĐỘ & ĐỘ ẨM</h1>

  <div class="card">
    <div><strong>Nhiệt độ:</strong> <span id="temp" class="value temp">--°C</span></div>
    <div><strong>Độ ẩm:</strong> <span id="hum" class="value hum">--%</span></div>
  </div>

  <div class="card">
    <h3>Lịch sử (20 lần gần nhất)</h3>
    <div id="log">--</div>
  </div>

  <div class="api card">
    <h3>API Endpoints</h3>
    <p><strong>POST</strong> <code>/api/sensor</code> → Gửi dữ liệu</p>
    <p><strong>GET</strong> <code>/api/latest</code> → Lấy giá trị mới nhất</p>
    <p><strong>GET</strong> <code>/api/history</code> → Lấy 20 dòng</p>
  </div>

  <script>
    const socket = io();
    const tempEl = document.getElementById('temp');
    const humEl = document.getElementById('hum');
    const logEl = document.getElementById('log');
    let history = [];

    socket.on('sensor', (data) => {
      tempEl.textContent = data.temp + '°C';
      humEl.textContent = data.hum + '%';
      const line = \`\${data.time.split('T')[1].split('.')[0]} | \${data.temp}°C | \${data.hum}%\`;
      history.unshift(line);
      if (history.length > 20) history.pop();
      logEl.innerHTML = history.map(l => '<div>' + l + '</div>').join('');
    });
  </script>
</body>
</html>
  `);
});
// === PHỤC VỤ FILE HTML DASHBOARD ===
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'dashboard.html'));
});
// PHỤC VỤ DASHBOARD HTML
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'dashboard.html'));
});

// Trang chủ
app.get('/', (req, res) => {
  res.redirect('/dashboard');
});
// === KHỞI ĐỘNG SERVER ===
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`API đang chạy tại: http://localhost:${PORT}`);
  console.log(`Dashboard: http://localhost:${PORT}`);
});