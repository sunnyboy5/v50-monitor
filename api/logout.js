const { sessionCookie, isHttps } = require('./_lib');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: '只支持 POST' });
    return;
  }
  res.setHeader('set-cookie', sessionCookie('', 0, isHttps(req)));
  res.status(200).json({ ok: true });
};
