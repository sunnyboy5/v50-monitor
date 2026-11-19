import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('./', import.meta.url));
for (const name of ['.env.local', '.env']) {
  const file = path.join(ROOT, name);
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[m[1]] == null) process.env[m[1]] = value;
  }
}
const PORT = Number(process.env.PORT || 5400);
const HOST = process.env.HOST || '0.0.0.0';
const API = Object.fromEntries(['status', 'login', 'session', 'logout'].map(name => ['/api/' + name, require('./api/' + name + '.js')]));
const TYPES = { '.html': 'text/html; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const reply = (res, code, text) => { res.statusCode = code; res.end(text); };

const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('cache-control', 'no-store');
  try {
    const u = new URL(req.url, 'http://local');
    if (API[u.pathname]) {
      res.status = code => { res.statusCode = code; return res; };
      res.json = value => { res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(value)); return res; };
      if (req.method === 'POST') {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 16384) { reply(res, 413, 'Request too large'); return; }
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks).toString('utf8');
        try { req.body = JSON.parse(body); } catch { req.body = body; }
      }
      await API[u.pathname](req, res);
      return;
    }
    // 仅暴露前端文件；未知 API 不回落到磁盘，服务端源码和配置永不静态托管。
    let pathname;
    try { pathname = decodeURIComponent(u.pathname); } catch { reply(res, 400, 'Bad request'); return; }
    const homepage = pathname === '/' || pathname === '/index.html';
    const asset = /^\/assets\/[a-zA-Z0-9_./-]+$/.test(pathname) && !pathname.split('/').some(part => part.startsWith('.'));
    if (!homepage && !asset) { reply(res, 404, 'Not found'); return; }
    if (!['GET', 'HEAD'].includes(req.method)) { reply(res, 405, 'Method not allowed'); return; }
    const abs = path.resolve(ROOT, '.' + (homepage ? '/index.html' : pathname));
    if (asset && !abs.startsWith(path.join(ROOT, 'assets') + path.sep)) { reply(res, 404, 'Not found'); return; }
    const ext = path.extname(abs);
    if (!TYPES[ext]) { reply(res, 404, 'Not found'); return; }
    const actual = await fs.promises.realpath(abs).catch(() => '');
    if (!actual || (asset && !actual.startsWith(path.join(ROOT, 'assets') + path.sep))) { reply(res, 404, 'Not found'); return; }
    const data = await fs.promises.readFile(actual).catch(() => null);
    if (!data) { reply(res, 404, 'Not found'); return; }
    res.setHeader('content-type', TYPES[ext]);
    res.setHeader('content-length', data.length);
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    console.error('请求失败:', error.message);
    if (!res.headersSent) reply(res, 500, 'Internal server error');
    else res.end();
  }
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(PORT, HOST, () => console.log('V50 monitor: http://' + HOST + ':' + PORT));
