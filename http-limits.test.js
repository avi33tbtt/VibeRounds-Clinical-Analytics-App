// S8.15g5 (findings 12, 13, 17): body limits, listen address, no CORS. Needs no database.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const net = require('node:net');
const os = require('node:os');
const { spawn } = require('node:child_process');
const L = require('./http-limits');

test('listenHost: this machine unless HOST is set or Render', () => {
  assert.strictEqual(L.listenHost({}), '127.0.0.1');
  assert.strictEqual(L.listenHost({ RENDER: 'true' }), '0.0.0.0');
  assert.strictEqual(L.listenHost({ RENDER: 'true', HOST: '10.1.1.1' }), '10.1.1.1');
  assert.strictEqual(L.listenHost({ HOST: '  ' }), '127.0.0.1');
});

async function withApp(env, fn) {
  const app = express();
  app.use(L.jsonParser(env));
  app.use((req, res) => res.json({ ok: true, bytes: JSON.stringify(req.body || {}).length }));
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.type || err.message }));
  const srv = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const post = async (method, path, kb) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(kb * 1024) }) }); return { status: r.status, json: await r.json() }; };
  try { await fn(post); } finally { await new Promise(r => srv.close(r)); }
}

test('finding 12: small limit for ordinary routes; large only on imports and saved sessions', async () => {
  await withApp({ JSON_MAX_BYTES: '10kb', IMPORT_MAX_BYTES: '200kb' }, async (post) => {
    for (const [m, p] of [['POST', '/api/cohorts'], ['PUT', '/api/cohorts/1'], ['POST', '/api/lab-ranges/import'], ['POST', '/api/analytics/custom/run'], ['GET', '/api/import-fhir'], ['PUT', '/api/import-fhir'], ['POST', '/api/sessions-evil'], ['POST', '/api/snomed/expand']])
      if (m !== 'GET') assert.strictEqual((await post(m, p, 50)).status, 413, `${m} ${p}`);
    for (const [m, p] of [['POST', '/api/import-fhir'], ['POST', '/api/snomed/hierarchy/load'], ['POST', '/api/codedict/load']]) {
      assert.strictEqual((await post(m, p, 50)).status, 200, `${m} ${p} takes an import-sized body`);
      assert.strictEqual((await post(m, p, 300)).status, 413, `${m} ${p} still has a limit`);
    }
    for (const [m, p] of [['POST', '/api/sessions'], ['PUT', '/api/sessions/7']]) assert.strictEqual((await post(m, p, 50)).status, 200, `${m} ${p}`);
  });
});

test('finding 12: defaults are 6 MB for ordinary routes (a 5 MB body passes, 7 MB does not)', async () => {
  await withApp({}, async (post) => {
    assert.strictEqual((await post('POST', '/api/cohorts', 5 * 1024)).status, 200);
    assert.strictEqual((await post('POST', '/api/cohorts', 7 * 1024)).status, 413);
  });
});

test('P13: the Pattern Builder English box has a small limit; the other builder routes a middle one; neighbours are unaffected', async () => {
  await withApp({}, async (post) => {
    assert.strictEqual((await post('POST', '/api/pbuilder/ask', 5)).status, 200, 'a question fits');
    assert.strictEqual((await post('POST', '/api/pbuilder/ask', 20)).status, 413, 'ask: 16 KB');
    for (const p of ['/api/pbuilder/run', '/api/pbuilder/compile', '/api/pbuilder/compare', '/api/pbuilder/queries', '/api/pbuilder/queries/import']) {
      assert.strictEqual((await post('POST', p, 500)).status, 200, p + ' takes a query model or a query file');
      assert.strictEqual((await post('POST', p, 1200)).status, 413, p + ' still has a limit (1 MB)');
    }
    assert.strictEqual((await post('POST', '/api/pbuilder-other/ask', 500)).status, 200, 'only the real routes are narrowed');
    assert.strictEqual((await post('POST', '/api/cohorts', 500)).status, 200);
  });
  await withApp({ PBUILDER_ASK_MAX_BYTES: '2kb', PBUILDER_MAX_BYTES: '4kb' }, async (post) => {
    assert.strictEqual((await post('POST', '/api/pbuilder/ask', 1)).status, 200); assert.strictEqual((await post('POST', '/api/pbuilder/ask', 3)).status, 413);
    assert.strictEqual((await post('POST', '/api/pbuilder/run', 3)).status, 200); assert.strictEqual((await post('POST', '/api/pbuilder/run', 5)).status, 413);
  });
});

// The real server.js, with no reachable database: it starts anyway ("database initialization can be retried"), which is enough to look at headers and the address.
test('server.js: listens on this machine only and sends no CORS headers', async () => {
  const port = await new Promise(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const env = { ...process.env, PORT: String(port), DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none', DATABASE_READONLY_URL: '', AUTH_DISABLED: 'true', NODE_ENV: 'development', IMPORT_PASSWORD: 'pw' };
  delete env.HOST; delete env.RENDER;
  const child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env, stdio: 'ignore' });
  try {
    let up = false;
    for (let i = 0; i < 150 && !up; i++) { try { await fetch(`http://127.0.0.1:${port}/login`); up = true; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    assert.ok(up, 'server did not start');
    const res = await fetch(`http://127.0.0.1:${port}/login`, { headers: { Origin: 'http://evil.example' } });
    assert.strictEqual(res.headers.get('access-control-allow-origin'), null);
    const pre = await fetch(`http://127.0.0.1:${port}/api/cohorts`, { method: 'OPTIONS', headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.strictEqual(pre.headers.get('access-control-allow-origin'), null);
    assert.strictEqual(pre.headers.get('access-control-allow-methods'), null);
    const other = Object.values(os.networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal);
    if (other) {
      const refused = await new Promise(r => { const c = net.connect(port, other.address); c.once('connect', () => { c.destroy(); r(false); }); c.once('error', () => r(true)); });
      assert.ok(refused, `must not accept connections on ${other.address}`);
    }
  } finally { child.kill('SIGKILL'); }
});
