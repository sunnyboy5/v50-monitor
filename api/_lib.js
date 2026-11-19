const crypto = require('crypto');

const UFI_SECRET = 'minikano_kOyXz0Ciz4V7wR0IeKmJFYFQ20jd';
const COOKIE = 'ufi_session';
const TTL_SECONDS = 30 * 24 * 3600;

// 支持两种写法：
// 1) DEVICE_BASE = https://tunnel.example.com:8443
// 2) DEVICE_HOST = tunnel.example.com（或 IP） + DEVICE_PORT = 8443
function guessScheme(host) {
  if (/^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(host)) return 'http';
  if (/:443$/.test(host)) return 'https';
  return 'https';
}

function deviceBaseFrom(cfg) {
  const full = String(cfg.DEVICE_BASE || '').trim().replace(/\/+$/, '');
  if (full) {
    if (/^https?:\/\//i.test(full)) return full;
    const scheme = String(cfg.DEVICE_SCHEME || '').trim().toLowerCase() || guessScheme(full);
    return scheme + '://' + full;
  }

  const host = String(cfg.DEVICE_HOST || '').trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (!host) return '';

  const port = String(cfg.DEVICE_PORT || '').trim();
  const scheme = String(cfg.DEVICE_SCHEME || '').trim().toLowerCase() || guessScheme(host);
  const hasPort = /:\d+$/.test(host) || /^\[[^\]]+\]:\d+$/.test(host);
  return scheme + '://' + host + (hasPort || !port ? '' : ':' + port);
}

function deviceBase() {
  return deviceBaseFrom(process.env);
}

// 只保存口令的 SHA-256，不保存明文
function tokenHash() {
  const explicit = (process.env.DEVICE_TOKEN_HASH || '').trim().toLowerCase();
  if (explicit) return explicit;
  const pwd = process.env.DEVICE_PASSWORD;
  if (pwd) return crypto.createHash('sha256').update(pwd, 'utf8').digest('hex');
  return '';
}

// 页面访问口令：优先 ACCESS_PASSWORD，未配置时沿用设备口令
function accessHash() {
  const explicit = (process.env.ACCESS_PASSWORD_HASH || '').trim().toLowerCase();
  if (explicit) return explicit;
  const pwd = process.env.ACCESS_PASSWORD;
  if (pwd) return crypto.createHash('sha256').update(String(pwd), 'utf8').digest('hex');
  return tokenHash();
}

function sessionSecret() {
  return accessHash() + '|' + (process.env.SESSION_SECRET || 'ufi-check-session');
}

function b64url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signExp(exp) {
  return b64url(crypto.createHmac('sha256', sessionSecret()).update('v1|' + exp).digest());
}

function createSession() {
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  return exp + '.' + signExp(exp);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(';').forEach(function (part) {
    const idx = part.indexOf('=');
    if (idx < 0) return;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  });
  return out;
}

function hasSession(req) {
  const raw = parseCookies(req.headers.cookie)[COOKIE];
  if (!raw) return false;
  const parts = raw.split('.');
  const exp = Number(parts[0]);
  const sig = parts[1] || '';
  if (!exp || !sig || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = signExp(exp);
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

function verifyPassword(input) {
  const stored = accessHash();
  if (!stored) return false;
  const given = crypto.createHash('sha256').update(String(input), 'utf8').digest('hex');
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(stored));
}

function sessionCookie(value, maxAge, secure) {
  return COOKIE + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + (secure ? '; Secure' : '');
}

function isHttps(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

// 为设备请求生成签名，令牌只在服务端使用
function authHeaders(path, method, token) {
  const t = Date.now();
  const hmac = crypto.createHmac('md5', UFI_SECRET)
    .update('minikano' + (method || 'GET') + path + String(t), 'utf8')
    .digest();
  const s1 = crypto.createHash('sha256').update(hmac.subarray(0, 8)).digest();
  const s2 = crypto.createHash('sha256').update(hmac.subarray(8, 16)).digest();
  const sign = crypto.createHash('sha256').update(Buffer.concat([s1, s2])).digest('hex');
  return {
    authorization: token || tokenHash(),
    'kano-t': String(t),
    'kano-sign': sign
  };
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input), 'utf8').digest('hex');
}

async function fetchJson(url, headers, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 10000);
  try {
    const res = await fetch(url, {
      headers: headers || {},
      redirect: 'manual',
      signal: ctrl.signal,
      cache: 'no-store'
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* 非 JSON */ }
    return { status: res.status, ok: res.ok, data: data, text: text };
  } catch (e) {
    const reason = e && e.name === 'AbortError' ? '请求超时' : (e && e.message) || '网络错误';
    return { status: 0, ok: false, data: null, text: '', error: reason };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  TTL_SECONDS,
  deviceBase,
  deviceBaseFrom,
  tokenHash,
  accessHash,
  createSession,
  hasSession,
  verifyPassword,
  sessionCookie,
  isHttps,
  authHeaders,
  sha256Hex,
  fetchJson
};
