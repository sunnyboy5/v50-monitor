const { deviceBase, deviceBaseFrom, tokenHash, authHeaders, sha256Hex, fetchJson, hasSession } = require('./_lib');

const TIMEOUT = 6000;
const GO = '/api/goform/goform_get_cmd_process';
const GO_SET = '/api/goform/goform_set_cmd_process';

// 官方后台 Cookie 缓存（按目标地址 + 口令区分）
const cookieCache = new Map();

function cacheKey(base, token) {
  return base + '|' + sha256Hex(String(token));
}

async function loginOfficial(base, token) {
  const pwdRes = await fetchJson(base + '/api/get_official_web_password', authHeaders('/api/get_official_web_password', 'GET', token), 6000);
  const pwd = pwdRes.ok && pwdRes.data ? pwdRes.data.pwd : '';
  if (!pwd) return '';

  const ldRes = await fetchJson(base + GO + '?isTest=false&cmd=LD&_=' + Date.now(), authHeaders(GO, 'GET', token), 6000);
  const LD = ldRes.ok && ldRes.data ? ldRes.data.LD : '';
  if (!LD) return '';

  const body = new URLSearchParams({
    goformId: 'LOGIN',
    isTest: 'false',
    password: sha256Hex(sha256Hex(String(pwd)) + LD),
    user: 'admin'
  }).toString();

  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 8000);
  try {
    const res = await fetch(base + GO_SET, {
      method: 'POST',
      headers: Object.assign({}, authHeaders(GO_SET, 'POST', token), {
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8'
      }),
      body: body,
      redirect: 'manual',
      signal: ctrl.signal,
      cache: 'no-store'
    });
    const ck = res.headers.get('kano-cookie') || '';
    return ck.split(';')[0].trim();
  } catch (e) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function getOfficialCookie(base, token) {
  const key = cacheKey(base, token);
  const hit = cookieCache.get(key);
  if (hit && Date.now() < hit.exp) return hit.ck;

  let ck = '';
  const saved = await fetchJson(base + '/api/get_cookie', authHeaders('/api/get_cookie', 'GET', token), 6000);
  if (saved.ok && saved.data && saved.data.cookie) {
    ck = String(saved.data.cookie).trim();
  }

  if (ck) {
    const check = await fetchJson(
      base + GO + '?isTest=false&cmd=loginfo&_=' + Date.now(),
      Object.assign({}, authHeaders(GO, 'GET', token), { 'kano-cookie': ck }),
      6000
    );
    if (!(check.ok && check.data && check.data.loginfo === 'ok')) ck = '';
  }

  if (!ck) ck = await loginOfficial(base, token);

  if (cookieCache.size > 20) cookieCache.clear();
  cookieCache.set(key, { ck: ck, exp: Date.now() + (ck ? 10 * 60 * 1000 : 60 * 1000) });
  return ck;
}

async function fetchOfficial(base, token) {
  try {
    const ck = await getOfficialCookie(base, token);
    if (!ck) return null;

    const CMD = [
      'lan_ipaddr', 'wifi_access_sta_num', 'realtime_rx_thrpt', 'realtime_tx_thrpt',
      'network_provider', 'network_type', 'Z5g_rsrp', 'nr_rsrq', 'Nr_snr', 'Nr_pci', 'Nr_cell_id',
      'lte_rsrp', 'lte_rsrq', 'Lte_snr', 'Lte_pci', 'Lte_cell_id', 'band',
      'station_list', 'lan_station_list', 'monthly_rx_bytes', 'monthly_tx_bytes'
    ].join(',');

    const res = await fetchJson(
      base + GO + '?isTest=false&multi_data=1&cmd=' + CMD + '&_=' + Date.now(),
      Object.assign({}, authHeaders(GO, 'GET', token), { 'kano-cookie': ck }),
      6000
    );

    if (!res.ok || !res.data || res.data.loginfo === 'no' || res.data.result === 'failure' ||
        !['lan_ipaddr', 'wifi_access_sta_num', 'realtime_rx_thrpt', 'station_list'].some(k => k in res.data)) {
      cookieCache.delete(cacheKey(base, token));
      return null;
    }

    const d = res.data;
    const num = function (v) {
      return v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null;
    };
    const parseList = function (v) {
      if (Array.isArray(v)) return v;
      if (typeof v === 'string' && v.trim().indexOf('[') === 0) {
        try { return JSON.parse(v); } catch (e) { return []; }
      }
      return [];
    };
    const mapClients = function (list, wired) {
      return list.map(function (c) {
        return {
          name: c.hostname || '',
          ip: c.ip_addr || '',
          mac: c.mac_addr || '',
          wired: wired
        };
      });
    };
    const nrRsrp = num(d.Z5g_rsrp);
    const is5g = nrRsrp != null && nrRsrp < 0 && nrRsrp > -200;

    return {
      lanIp: d.lan_ipaddr || null,
      staNum: num(d.wifi_access_sta_num),
      rx: num(d.realtime_rx_thrpt),
      tx: num(d.realtime_tx_thrpt),
      monthlyBytes: num(d.monthly_rx_bytes) != null && num(d.monthly_tx_bytes) != null
        ? num(d.monthly_rx_bytes) + num(d.monthly_tx_bytes) : null,
      cell: {
        provider: d.network_provider || '',
        type: d.network_type === '20' || d.network_type === '5G' ? '5G'
          : d.network_type === '13' || d.network_type === '4G' ? '4G'
          : (d.network_type || ''),
        rsrp: num(is5g ? d.Z5g_rsrp : d.lte_rsrp),
        rsrq: num(is5g ? d.nr_rsrq : d.lte_rsrq),
        sinr: num(is5g ? d.Nr_snr : d.Lte_snr),
        pci: is5g ? d.Nr_pci : d.Lte_pci,
        cellId: is5g ? d.Nr_cell_id : d.Lte_cell_id,
        band: d.band || ''
      },
      clients: mapClients(parseList(d.station_list), false)
        .concat(mapClients(parseList(d.lan_station_list), true))
    };
  } catch (e) {
    return null;
  }
}

// 按设备隔离；预算超时后原查询可完成并更新缓存，下一轮复用同一进行中的查询。
const officialCache = new Map();
async function officialWithBudget(base, token) {
  const key = cacheKey(base, token);
  if (!officialCache.has(key)) {
    if (officialCache.size >= 20) officialCache.delete(officialCache.keys().next().value);
    officialCache.set(key, { data: null, at: 0, pending: null });
  }
  const entry = officialCache.get(key);
  if (!entry.pending) {
    entry.pending = fetchOfficial(base, token).then(data => {
      if (data) { entry.data = data; entry.at = Date.now(); }
      return data;
    }).finally(() => { entry.pending = null; });
  }
  let timer;
  const fresh = await Promise.race([
    entry.pending,
    new Promise(resolve => { timer = setTimeout(() => resolve(null), 4500); })
  ]);
  clearTimeout(timer);
  const valid = entry.data && Date.now() - entry.at < 120000;
  return { data: valid ? entry.data : null, updatedAt: valid ? entry.at : null, stale: !fresh };
}

function isLocal(req) {
  try {
    const h = new URL('http://' + (req.headers.host || '')).hostname.toLowerCase();
    return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(h);
  } catch { return false; }
}

function allowOverride(req) {
  return isLocal(req) || process.env.ALLOW_DEVICE_OVERRIDE === '1';
}

// 版本、口令开关、SELinux 很少变化，30 秒内复用，减少设备请求
let staticCache = { key: '', at: 0, data: null };

async function fetchStatic(base, token) {
  const key = cacheKey(base, token);
  if (staticCache.key === key && staticCache.data && Date.now() - staticCache.at < 30000) {
    return staticCache.data;
  }
  const [ver, need, se] = await Promise.all([
    fetchJson(base + '/api/version_info', {}, TIMEOUT),
    fetchJson(base + '/api/need_token', {}, TIMEOUT),
    fetchJson(base + '/api/SELinux', {}, TIMEOUT)
  ]);
  const data = { ver: ver, need: need, se: se };
  staticCache = { key: key, at: Date.now(), data: data };
  return data;
}

// 配额配置每分钟读取一次；失败也短期缓存，避免反复打不支持的接口。
const limitCache = new Map();
async function fetchDataLimit(base, token) {
  const key = cacheKey(base, token);
  const hit = limitCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.pending || hit.data;
  if (limitCache.size >= 20) limitCache.delete(limitCache.keys().next().value);
  const entry = { at: Date.now(), data: null, pending: null };
  limitCache.set(key, entry);
  entry.pending = fetchJson(base + '/api/get_data_limit', authHeaders('/api/get_data_limit', 'GET', token), TIMEOUT)
    .then(res => {
      if (!res.ok || !res.data || !('data_flow_limit_enabled' in res.data)) return null;
      const d = res.data;
      const maxBytes = Number(d.data_flow_max_limit);
      return {
        enabled: d.data_flow_limit_enabled === '1' || d.data_flow_limit_enabled === true,
        maxBytes: Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : null,
        period: d.data_flow_check_daily_or_monthly === 'daily' ? 'daily' : 'monthly',
        reference: ['android', 'ufi'].includes(d.data_check_reference) ? 'android' : 'default'
      };
    }).then(data => { entry.data = data; return data; }).finally(() => { entry.pending = null; });
  return entry.pending;
}

module.exports = async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).json({ error: '只支持 GET' });
    return;
  }

  if (!hasSession(req)) {
    res.status(401).json({ error: '未登录' });
    return;
  }

  const allow = allowOverride(req);
  const u = new URL(req.url, 'http://local');
  const ovHost = (u.searchParams.get('host') || '').trim();
  const useOverride = allow && !!ovHost;

  const base = useOverride
    ? deviceBaseFrom({ DEVICE_HOST: ovHost, DEVICE_PORT: u.searchParams.get('port') || '', DEVICE_SCHEME: '' })
    : deviceBase();
  const token = useOverride ? sha256Hex(u.searchParams.get('pwd') || '') : tokenHash();

  if (!base || !token) {
    res.status(500).json({ error: '未配置设备地址或口令', allowOverride: allow });
    return;
  }

  const started = Date.now();
  const officialPromise = officialWithBudget(base, token);

  const results = await Promise.all([
    fetchStatic(base, token),
    fetchJson(base + '/api/baseDeviceInfo', authHeaders('/api/baseDeviceInfo', 'GET', token), TIMEOUT),
    fetchJson(base + '/api/AT?command=AT%2BCSQ&slot=0', authHeaders('/api/AT', 'GET', token), TIMEOUT),
    fetchDataLimit(base, token)
  ]);

  const stat = results[0];
  const ver = stat.ver;
  if (!ver.ok || !ver.data) {
    res.status(502).json({ error: '无法连接设备，请检查地址、端口与内网穿透状态', allowOverride: allow });
    return;
  }

  const need = stat.need;
  const se = stat.se;
  const info = results[1];
  const at = results[2];
  const official = await officialPromise;

  res.setHeader('cache-control', 'no-store');
  res.status(200).json({
    ms: Date.now() - started,
    version: ver.data,
    needToken: !!(need.data && need.data.need_token),
    selinux: se.ok ? se.data : null,
    device: info.ok ? info.data : null,
    deviceStatus: info.status,
    deviceError: info.ok ? null : (info.data && info.data.error) || ('设备返回 HTTP ' + info.status),
    at: at.ok ? at.data : null,
    official: official.data,
    officialUpdatedAt: official.updatedAt,
    officialStale: official.stale,
    dataLimit: results[3],
    sampledAt: Date.now(),
    allowOverride: allow,
    usingOverride: useOverride
  });
};
