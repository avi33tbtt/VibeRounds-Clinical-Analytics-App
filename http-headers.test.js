'use strict';
// S8.15g6a: security findings 15 and 16. The last test starts the real server.js without a database.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { spawn } = require('child_process');
const H = require('./http-headers');
const { sslOption } = require('./db-ssl');

test('finding 15: database TLS checks the certificate unless DB_SSL_INSECURE=true', () => {
  assert.strictEqual(sslOption({}, false), false);
  assert.strictEqual(sslOption({}, true).rejectUnauthorized, true);
  assert.strictEqual(sslOption({ DB_SSL_INSECURE: 'TRUE' }, true).rejectUnauthorized, false);
  assert.ok(sslOption({ DB_SSL_CA: '-----BEGIN CERTIFICATE-----\nabc' }, true).ca.includes('abc'));
});

test('finding 16: allowed host names', () => {
  assert.deepStrictEqual(H.allowedHostList({}), ['localhost', '127.0.0.1', '[::1]']);
  assert.strictEqual(H.allowedHostList({ RENDER: '1' }), null);
  assert.ok(H.allowedHostList({ COHORT_ALLOWED_HOSTS: 'A.example, b.example' }).includes('a.example'));
  assert.strictEqual(H.hostOnly('evil.example@localhost'), '');
});

test('finding 16: the real server sends the headers and refuses another Host', async (t) => {
  const port = 3000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { PATH: process.env.PATH, PORT: String(port), DB_PORT: '1' }, stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  const get = (host) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: '/about', headers: { host } }, r => { r.resume(); res(r); }).on('error', rej));
  let ok;
  for (let i = 0; i < 100 && !ok; i++) ok = await get('localhost:' + port).catch(() => new Promise(r => setTimeout(r, 100)));
  assert.ok(ok, 'server started');
  assert.strictEqual(ok.headers['content-security-policy'], H.CSP);
  assert.strictEqual(ok.headers['x-frame-options'], 'DENY');
  assert.strictEqual(ok.headers['x-powered-by'], undefined);
  assert.strictEqual((await get('evil.example')).statusCode, 421);
});
