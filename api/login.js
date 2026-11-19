const { accessHash, verifyPassword, createSession, sessionCookie, isHttps, TTL_SECONDS } = require('./_lib');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: '只支持 POST' });
    return;
  }
  if (!accessHash()) {
    res.status(500).json({ error: '未配置访问口令' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  const password = body && typeof body.password === 'string' ? body.password : '';

  if (!password || !verifyPassword(password)) {
    await new Promise(function (r) { setTimeout(r, 350); });
    res.status(401).json({ error: '口令不正确' });
    return;
  }

  res.setHeader('set-cookie', sessionCookie(createSession(), TTL_SECONDS, isHttps(req)));
  res.status(200).json({ ok: true });
};
