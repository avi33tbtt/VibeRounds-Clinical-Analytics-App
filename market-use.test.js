'use strict';
// S3.11c2b: installed Marketplace modules that are ON are used from the next server start. Off, removed and altered copies are not.
// The last test starts the real server.js (no database). Run: node --test market-use.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), crypto = require('crypto');
const { spawn } = require('child_process');
const dm = require('./disease-module');
const M = require('./market-install');
const { active, paths } = require('./market-active');

const who = { by: 'admin@example.org', at: '2026-12-10T00:00:00Z' };
const builtin = k => JSON.parse(fs.readFileSync(path.join(__dirname, 'disease-modules', `${k}.json`), 'utf8'));
const extra = () => ({ ...builtin('htn'), key: 'htn-extra', title: 'Hypertension (market)' });

// Installs the given profiles into a fresh data folder, through the real install code.
function setup(profiles) {
  const env = { MARKET_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-use-')) }, p = paths(env);
  const files = new Map(profiles.map(c => [`fhir/cohort/modules/${c.key}.json`, Buffer.from(JSON.stringify(c))]));
  const mp = { verification: { ok: true }, readFile: f => files.get(f), readJson: f => JSON.parse(files.get(f)),
    fhirFiles: () => [...files].map(([f, b]) => ({ path: f, role: 'disease-module', sha256: crypto.createHash('sha256').update(b).digest('hex'), bytes: b.length })) };
  let state = M.emptyInstalled();
  for (const c of profiles) state = M.installItem(state, mp, { kind: 'module', id: c.key }, who, { copiesDir: p.copies });
  const save = s => { state = s; M.saveInstalled(p.file, s); };
  save(state);
  return { env, p, save, get state() { return state; }, load: () => dm.loadProfilesChecked(undefined, active(env)) };
}

test('on is used; off and removed are not', () => {
  const s = setup([extra()]), it = { kind: 'module', id: 'htn-extra' };
  assert.ok(s.load().profiles.has('htn-extra'));
  s.save(M.setOn(s.state, it, false, who)); assert.ok(!s.load().profiles.has('htn-extra'));
  s.save(M.setOn(s.state, it, true, who)); assert.ok(s.load().profiles.has('htn-extra'));
  s.save(M.removeItem(s.state, it, who)); assert.ok(!s.load().profiles.has('htn-extra'));
});

test('a built-in key is replaced only while on', () => {
  const s = setup([{ ...builtin('htn'), title: 'HTN from the market' }]);
  const r = s.load();
  assert.strictEqual(r.profiles.get('htn').title, 'HTN from the market');
  assert.strictEqual(r.profiles.get('dm2-htn').resolved[1].title, 'HTN from the market');
  s.save(M.setOn(s.state, { kind: 'module', id: 'htn' }, false, who));
  assert.strictEqual(s.load().profiles.get('htn').title, builtin('htn').title);
});

test('altered copy, invalid profile, bad includes, damaged list: left out and said; built-ins stay', () => {
  let s = setup([extra()]);
  const dir = path.join(s.p.copies, 'module'); fs.appendFileSync(path.join(dir, fs.readdirSync(dir)[0]), ' ');
  let r = s.load(); assert.ok(!r.profiles.has('htn-extra')); assert.match(r.errors[0].error, /checksum/);
  const combined = { ...builtin('dm2-htn'), key: 'x-combo', includes: ['dm2', 'nope'] };
  s = setup([{ ...extra(), schema: 'wrong' }, combined]);
  r = s.load(); assert.ok(!r.profiles.has('htn-extra') && !r.profiles.has('x-combo'));
  assert.deepStrictEqual(r.errors.map(e => e.id).sort(), ['htn-extra', 'x-combo']);
  // a replacement that would break a built-in combined module is dropped, the built-in stays
  s = setup([{ ...builtin('htn'), title: 'broken', drugClasses: [], safety: [] }]);
  r = s.load(); assert.strictEqual(r.profiles.get('htn').title, builtin('htn').title); assert.ok(r.profiles.has('dm2-htn')); assert.strictEqual(r.errors[0].id, 'htn');
  fs.writeFileSync(s.p.file, 'not json');
  r = s.load(); assert.ok(r.profiles.has('dm2')); assert.match(r.errors[0].error, /damaged/);
});

test('real server: read at start (catalog and case-file check); a change applies after a restart', async t => {
  const s = setup([extra()]);
  const freePort = () => new Promise(r => { const x = net.createServer(); x.listen(0, () => { const { port } = x.address(); x.close(() => r(port)); }); });
  async function start() {
    const port = await freePort(), base = `http://127.0.0.1:${port}`;
    const srv = spawn(process.execPath, ['server.js'], { cwd: __dirname, stdio: 'ignore', env: { ...process.env, ...s.env, DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none', DATABASE_READONLY_URL: '', PORT: String(port), IMPORT_PASSWORD: 'x', AUTH_DISABLED: 'true' } });
    t.after(() => srv.kill('SIGKILL'));
    for (let i = 0; ; i++) { try { await fetch(base + '/login'); break; } catch (e) { if (i > 150) throw e; await new Promise(r => setTimeout(r, 100)); } }
    const catalog = async () => (await fetch(base + '/api/analytics/catalog')).text();
    const check = async () => (await fetch(base + '/api/case-file/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: fs.readFileSync(path.join(__dirname, 'fixtures/emr-bundles/pt-htn-b.json'), 'utf8') })).json();
    return { catalog, check, stop: () => srv.kill('SIGKILL') };
  }
  let a = await start();
  assert.match(await a.catalog(), /htn_extra_/);
  assert.ok((await a.check()).result.withoutSlice.includes('htn-extra'));
  s.save(M.setOn(s.state, { kind: 'module', id: 'htn-extra' }, false, who));
  assert.match(await a.catalog(), /htn_extra_/, 'unchanged until restart');
  a.stop(); a = await start();
  assert.doesNotMatch(await a.catalog(), /htn_extra_/);
  assert.ok(!(await a.check()).result.withoutSlice.includes('htn-extra'));
});
