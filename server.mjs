import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('./', import.meta.url));
const ENV_FILE = path.join(ROOT, '.env.local');
const PORT = Number(process.env.PORT || 5400);
const HOST = process.env.HOST || '0.0.0.0';

// 本地开发时会读取 .env.local；容器里由 compose 注入环境变量
if (fs.existsSync(ENV_FILE)) {
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    if (!line || line.trim().startsWith('#')) continue;
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!process.env[m[1]]) process.env[m[1]] = v;
  }
}

if (!process.env.DEVICE_HOST && !process.env.DEVICE_BASE) {
  console.warn('未配置 DEVICE_HOST：启动后可在网页的“测试连接”里直接填写');
}
if (!process.env.DEVICE_PASSWORD && !process.env.DEVICE_TOKEN_HASH) {
  console.warn('提醒：DEVICE_PASSWORD 还没填，可在网页的“测试连接”里输入');
}

const status = require('./api/status.js');
const login = require('./api/login.js');
const session = require('./api/session.js');
const logout = require('./api/logout.js');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');

  const API = {
    '/api/status': status,
    '/api/login': login,
    '/api/session': session,
    '/api/logout': logout
  };

  if (API[u.pathname]) {
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (o) => { res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); return res; };

    if (req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        try { req.body = JSON.parse(raw); } catch (e) { req.body = raw; }
        API[u.pathname](req, res);
      });
      return;
    }
    return API[u.pathname](req, res);
  }

  const rel = u.pathname === '/' ? '/index.html' : decodeURIComponent(u.pathname);
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) {
    res.statusCode = 403;
    res.end('403');
    return;
  }

  fs.readFile(abs, (err, buf) => {
    if (err) {
      res.statusCode = 404;
      res.end('404');
      return;
    }
    res.setHeader('content-type', TYPES[path.extname(abs)] || 'application/octet-stream');
    res.setHeader('cache-control', 'no-store');
    res.end(buf);
  });
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error('端口 ' + PORT + ' 被占用，换一个 PORT 再试');
  else console.error(e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const addr = process.env.DEVICE_BASE
    || (process.env.DEVICE_HOST
      ? (process.env.DEVICE_SCHEME || '自动') + '://' + process.env.DEVICE_HOST + (process.env.DEVICE_PORT ? ':' + process.env.DEVICE_PORT : '')
      : '（在页面“测试连接”里填写）');
  console.log('服务已启动: http://' + HOST + ':' + PORT);
  console.log('设备地址: ' + addr);
});
