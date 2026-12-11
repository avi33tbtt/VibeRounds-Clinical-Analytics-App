'use strict';
// S3.09b: POST /api/case-file/check on the REAL server (spawned; no database needed: it starts anyway and this route never uses one).
// With sign-in on, an anonymous request is refused before any body is read. With AUTH_DISABLED (development only) the answers and refusals are checked.
// Run: node --test case-file-routes.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const bundle = n => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'emr-bundles', `${n}.json`), 'utf8'));
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const URL = '/api/case-file/check';

async function start(t, env) {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const srv = spawn(process.execPath, ['server.js'], { cwd: __dirname, stdio: 'ignore',
    env: { ...process.env, DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none', DATABASE_READONLY_URL: '', PORT: String(port), IMPORT_PASSWORD: 'x', ...env } });
  t.after(() => srv.kill('SIGKILL'));
  for (let i = 0; ; i++) { try { await fetch(base + '/login'); break; } catch (e) { if (i > 150) throw e; await new Promise(r => setTimeout(r, 100)); } }
  const post = (body, raw) => fetch(base + URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw !== undefined ? raw : JSON.stringify(body) });
  return { post };
}

test('signed-in gate: an anonymous request is refused (401) before any body is read', async t => {
  const s = await start(t, { AUTH_DISABLED: 'false', SLICES_DEMO: 'true' });
  const r = await s.post(bundle('pt-dm2-a'));
  assert.strictEqual(r.status, 401);
  assert.strictEqual((await r.json()).code, 'AUTH_REQUIRED');
});

test('one Bundle: the modules that suit it come back (draft slices need SLICES_DEMO)', async t => {
  const s = await start(t, { AUTH_DISABLED: 'true', SLICES_DEMO: 'true' });
  const r = await s.post(bundle('pt-dm2htn-c')), j = await r.json();
  assert.strictEqual(r.status, 200); assert.strictEqual(j.success, true);
  assert.deepStrictEqual(j.result.modules.map(m => `${m.key}:${m.fit}`), ['dm2:complete', 'dm2-htn:complete', 'htn:complete']);
  assert.deepStrictEqual(j.result.withoutSlice, ['ckd']);
  const f = await (await s.post(bundle('pt-fever-d'))).json();
  assert.strictEqual(f.result.status, 'no-matching-profile');
});

test('without SLICES_DEMO the draft slices say nothing', async t => {
  const s = await start(t, { AUTH_DISABLED: 'true' });
  const j = await (await s.post(bundle('pt-dm2-a'))).json();
  assert.strictEqual(j.result.status, 'no-matching-profile');
});

test('refusals: not a Bundle, many patients, bad JSON, too large; fixed text, never file content', async t => {
  const s = await start(t, { AUTH_DISABLED: 'true', SLICES_DEMO: 'true' });
  const nb = await s.post({ resourceType: 'Patient', id: 'Zzsecret' });
  assert.deepStrictEqual([nb.status, (await nb.json()).code], [400, 'NOT_A_BUNDLE']);
  const two = bundle('pt-dm2-a'); two.entry.push({ resource: { resourceType: 'Patient', id: 'second' } });
  const mp = await s.post(two), mj = await mp.json();
  assert.deepStrictEqual([mp.status, mj.code], [400, 'MANY_PATIENTS']);
  const bj = await s.post(null, '{not json Zzsecret');
  const bjj = await bj.json();
  assert.deepStrictEqual([bj.status, bjj.code], [400, 'BAD_JSON']);
  assert.ok(!JSON.stringify(bjj).includes('Zzsecret'));
  const big = bundle('pt-dm2-a'); big.padding = 'x'.repeat(2 * 1024 * 1024 + 10);
  const tl = await s.post(big);
  assert.deepStrictEqual([tl.status, (await tl.json()).code], [413, 'TOO_LARGE']);
});

test('S7.09c3: the answer also says which analytics specs the file can feed (draft only with SLICES_DEMO); modules unchanged', async t => {
  const d = await start(t, { AUTH_DISABLED: 'true', SLICES_DEMO: 'true' });
  const j = await (await d.post(bundle('pt-dm2htn-c'))).json();
  assert.strictEqual(j.specs.format, 'cohort-spec-check/1');
  assert.deepStrictEqual(j.specs.specs.map(s => [s.id, s.state, s.draft]), [['dm.hba1c-recency', 'ready', true]]);
  assert.deepStrictEqual(j.result.modules.map(m => m.key), ['dm2', 'dm2-htn', 'htn']);
  const f = await (await d.post(bundle('pt-fever-d'))).json();
  assert.deepStrictEqual(f.specs.specs.map(s => s.state), ['missing']);
  const n = await start(t, { AUTH_DISABLED: 'true' });
  const k = await (await n.post(bundle('pt-dm2htn-c'))).json();
  assert.deepStrictEqual([k.specs.demo, k.specs.specs.map(s => s.state)], [false, ['missing']]);
  assert.strictEqual((await n.post({ resourceType: 'Patient' })).status, 400);
  assert.ok(!/pt-dm2htn-c|Synthetic/.test(JSON.stringify(j.specs)));
});
