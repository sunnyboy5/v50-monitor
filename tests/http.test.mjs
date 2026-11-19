import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const base = 'http://127.0.0.1:5418';
let child;
before(async () => {
  child = spawn(process.execPath, ['server.mjs'], { cwd: new URL('../', import.meta.url), env: { ...process.env, PORT: '5418', HOST: '127.0.0.1', ACCESS_PASSWORD: 'test-access', SESSION_SECRET: 'test-only', DEVICE_BASE: '', DEVICE_HOST: '', DEVICE_PASSWORD: '', DEVICE_TOKEN_HASH: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(([code]) => { throw new Error('Server exited: ' + code); })]);
});
after(async () => { if (child && child.exitCode === null) { child.kill(); await once(child, 'exit'); } });

test('serves only frontend assets and refuses server source, config, and traversal', async () => {
  for (const path of ['/api/_lib.js', '/api/status.js', '/server.mjs', '/.env', '/.env.local', '/docker-compose.yml', '/README.md', '/api/unknown', '/assets/%2e%2e%2fapi%2f_lib.js', '/assets/%zz']) {
    const res = await fetch(base + path);
    assert.ok([400,404].includes(res.status), path + ' returned ' + res.status);
  }
  const index = await fetch(base);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /text\/html/);
  const asset = await fetch(base + '/assets/v50.webp');
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-type'), 'image/webp');
  assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');
  const head = await fetch(base, {method:'HEAD'});
  assert.equal(head.status, 200);
  assert.equal((await head.text()).length, 0);
});

test('login, session, protected status, and logout preserve access control', async () => {
  assert.equal((await fetch(base + '/api/status')).status, 401);
  assert.equal((await fetch(base + '/api/session')).status, 401);
  assert.equal((await fetch(base + '/api/session', {method:'POST'})).status, 405);
  const login = async password => fetch(base + '/api/login', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password})});
  assert.equal((await login('wrong')).status, 401);
  const authenticated = await login('test-access');
  assert.equal(authenticated.status, 200);
  const cookieHeader = authenticated.headers.get('set-cookie');
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /SameSite=Strict/);
  assert.match(cookieHeader, /Max-Age=2592000(?:;|$)/);
  const cookie = cookieHeader.split(';')[0];
  const expiry = Number(cookie.split('=')[1].split('.')[0]);
  const secondsRemaining = expiry - Math.floor(Date.now() / 1000);
  assert.ok(secondsRemaining >= 2591995 && secondsRemaining <= 2592000);
  assert.equal((await fetch(base + '/api/session',{headers:{cookie}})).status, 200);
  // With a session, missing device configuration is a config error, not an auth error.
  assert.equal((await fetch(base + '/api/status',{headers:{cookie}})).status, 500);
  const logout = await fetch(base + '/api/logout',{method:'POST',headers:{cookie}});
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
});
