const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const originalFetch = global.fetch;
const calls = [];
let mode = 'normal';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
global.fetch = async input => {
  const url = new URL(input);
  calls.push(url.href);
  if (url.pathname === '/api/version_info') return json({ model: 'V50', app_ver: '4.1.5' });
  if (url.pathname === '/api/need_token') return json({ need_token: true });
  if (url.pathname === '/api/SELinux') return json({ selinux: 'Enforcing' });
  if (url.pathname === '/api/baseDeviceInfo') return json({ boot_time: 1000, monthly_data: 1024 });
  if (url.pathname === '/api/AT') return json({ result: '+CSQ: 99,99 OK' });
  if (url.pathname === '/api/get_cookie') return json({ cookie: 'test-cookie' });
  if (url.pathname === '/api/get_data_limit') return json({ data_flow_limit_enabled: '0', data_flow_max_limit: 536870912000, data_flow_check_daily_or_monthly: 'monthly', data_check_reference: 'android' });
  if (url.searchParams.get('cmd') === 'loginfo') return json({ loginfo: 'ok' });
  if (url.pathname.includes('goform_get_cmd_process')) {
    if (mode === 'failure') return json({}, 500);
    if (mode === 'slow') await delay(4700);
    const data = { lan_ipaddr: url.hostname, wifi_access_sta_num: '8', realtime_rx_thrpt: '1024', realtime_tx_thrpt: '256',
      monthly_rx_bytes: '1000', monthly_tx_bytes: '200', network_type: '13', Z5g_rsrp: '0', lte_rsrp: '-92',
      station_list: Array.from({length: 8}, (_, i) => ({ hostname: 'device-' + i, ip_addr: '192.168.0.' + (i + 2), mac_addr: String(i) })) };
    if (url.hostname === 'nr.test') {
      const commands = url.searchParams.get('cmd').split(',');
      if (commands.includes('network_information')) Object.assign(data, {
        network_type: '5G', Nr_bands: '78', Nr_fcn: 627264, Nr_pci: 3,
        Nr_cell_id: 123456789, Nr_snr: 21, nr_rsrp: -78, nr_rsrq: -5 });
      // This is how the V50 firmware handles unsupported individual commands.
      for (const field of ['Nr_bands','Nr_fcn','Nr_pci','Nr_cell_id','Nr_snr','nr_rsrq']) {
        if (commands.includes(field)) data[field] = '';
      }
    }
    return json(data);
  }
  return json({}, 404);
};
process.env.ACCESS_PASSWORD = 'test-access';
process.env.SESSION_SECRET = 'test-only';
process.env.ALLOW_DEVICE_OVERRIDE = '1';
const lib = require('../api/_lib.js');
const handler = require('../api/status.js');

async function status(host, authed = true) {
  const req = { method: 'GET', url: '/api/status?host=' + host + '&pwd=test-password', headers: { host: 'monitor.test', cookie: authed ? 'ufi_session=' + lib.createSession() : '' } };
  const result = { headers: {} };
  const res = { setHeader(k, v) { result.headers[k] = v; }, status(n) { result.status = n; return this; }, json(data) { result.data = data; } };
  await handler(req, res);
  return result;
}

after(() => { global.fetch = originalFetch; });

test('unauthenticated requests cannot query devices', async () => {
  const before = calls.length;
  const res = await status('first.test', false);
  assert.equal(res.status, 401);
  assert.equal(calls.length, before);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('preserves all clients, normalizes quota booleans, ignores invalid 5G signal', async () => {
  const res = await status('first.test');
  assert.equal(res.status, 200);
  assert.equal(res.data.official.clients.length, 8);
  assert.equal(res.data.official.cell.rsrp, -92);
  assert.equal(res.data.official.monthlyBytes, 1200);
  assert.equal(res.data.dataLimit.enabled, false);
  assert.equal(res.data.dataLimit.reference, 'android');
  assert.equal(res.data.device.boot_time, 1000);
  assert.equal(res.data.officialStale, false);
  assert.ok(res.data.officialUpdatedAt > 0);
});

test('quota configuration is cached while device telemetry stays live', async () => {
  const beforeLimits = calls.filter(s => s.includes('/api/get_data_limit')).length;
  const beforeInfo = calls.filter(s => s.includes('/api/baseDeviceInfo')).length;
  await status('first.test');
  assert.equal(calls.filter(s => s.includes('/api/get_data_limit')).length, beforeLimits);
  assert.equal(calls.filter(s => s.includes('/api/baseDeviceInfo')).length, beforeInfo + 1);
});

test('queries the signal group without overwriting it with unsupported individual fields', async () => {
  const res = await status('nr.test');
  assert.equal(res.data.official.cell.band, 'n78');
  assert.equal(res.data.official.cell.sinr, 21);
  assert.equal(res.data.official.cell.rsrq, -5);
  assert.equal(res.data.official.cell.pci, 3);
  assert.equal(res.data.official.cell.arfcn, 627264);
});

test('fallback is marked stale and never crosses device boundaries', async () => {
  mode = 'failure';
  const same = await status('first.test');
  assert.equal(same.data.official.lanIp, 'first.test');
  assert.equal(same.data.officialStale, true);
  const other = await status('second.test');
  assert.equal(other.data.official, null);
  assert.equal(other.data.officialUpdatedAt, null);
  assert.equal(other.data.officialStale, true);
  mode = 'normal';
});

test('over-budget official work finishes in background and is reused without duplicate requests', async () => {
  mode = 'slow';
  const result = await status('slow.test');
  assert.equal(result.data.official, null);
  assert.equal(result.data.officialStale, true);
  const second = await status('slow.test');
  assert.equal(second.data.official.lanIp, 'slow.test');
  assert.equal(second.data.officialStale, false);
  const requests = calls.filter(s => s.includes('slow.test/api/goform') && s.includes('multi_data'));
  assert.equal(requests.length, 1);
  mode = 'normal';
});
