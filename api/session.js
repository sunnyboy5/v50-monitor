const { accessHash, hasSession } = require('./_lib');

module.exports = async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).json({ error: '只支持 GET' });
    return;
  }
  if (!accessHash()) {
    res.status(500).json({ error: '未配置访问口令' });
    return;
  }
  if (!hasSession(req)) {
    res.status(401).json({ ok: false });
    return;
  }
  res.setHeader('cache-control', 'no-store');
  res.status(200).json({ ok: true });
};
