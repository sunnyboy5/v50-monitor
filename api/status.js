const { deviceBase, deviceBaseFrom, tokenHash, authHeaders, sha256Hex, fetchJson, hasSession } = require('./_lib');

const TIMEOUT = 6000;
const GO = '/api/goform/goform_get_cmd_process';
const GO_SET = '/api/goform/goform_set_cmd_process';

// 官方后台 Cookie 缓存（按目标地址 + 口令区分）
const cookieCache = new Map();

function cacheKey(base, token) {
  return base + '|' + String(token).slice(0, 12);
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
  if (hit && hit.ck && Date.now() < hit.exp) return hit.ck;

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
      'station_list', 'lan_station_list'
    ].join(',');

    const res = await fetchJson(
      base + GO + '?isTest=false&multi_data=1&cmd=' + CMD + '&_=' + Date.now(),
      Object.assign({}, authHeaders(GO, 'GET', token), { 'kano-cookie': ck }),
      6000
    );

    if (!res.ok || !res.data) {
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
    const is5g = d.Z5g_rsrp != null && d.Z5g_rsrp !== '';

    return {
      lanIp: d.lan_ipaddr || null,
      staNum: num(d.wifi_access_sta_num),
      rx: num(d.realtime_rx_thrpt),
      tx: num(d.realtime_tx_thrpt),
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
        .slice(0, 6)
    };
  } catch (e) {
    return null;
  }
}

// 上次成功的官方数据，用于官方后台变慢时兜底
let lastOfficial = { data: null, at: 0 };

// 官方链路最长占用 4.5 秒，超时先用 2 分钟内的旧数据
async function officialWithBudget(base, token) {
  let timer = null;
  const budget = new Promise(function (resolve) {
    timer = setTimeout(function () { resolve(null); }, 4500);
  });
  const fresh = await Promise.race([fetchOfficial(base, token), budget]);
  clearTimeout(timer);

  if (fresh) {
    lastOfficial = { data: fresh, at: Date.now() };
    return fresh;
  }
  if (lastOfficial.data && Date.now() - lastOfficial.at < 120000) {
    return lastOfficial.data;
  }
  return null;
}

function isLocal(req) {
  const h = String(req.headers.host || '').split(':')[0].toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

function allowOverride(req) {
  return isLocal(req) || process.env.ALLOW_DEVICE_OVERRIDE === '1';
}

// 版本、口令开关、SELinux 很少变化，30 秒内复用，减少设备请求
let staticCache = { key: '', at: 0, data: null };

async function fetchStatic(base, token) {
  const key = base + '|' + String(token).slice(0, 12);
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

module.exports = async function handler(req, res) {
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
    fetchJson(base + '/api/AT?command=AT%2BCSQ&slot=0', authHeaders('/api/AT', 'GET', token), TIMEOUT)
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
    official: official,
    allowOverride: allow,
    usingOverride: useOverride
  });
};
