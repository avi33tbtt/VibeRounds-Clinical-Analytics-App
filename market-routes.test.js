'use strict';
// S3.11b: /api/market/* with the real sign-in and audit code of this app (in-memory stores, a small Marketplace in a temp folder; no network, no database).
// Admin only; nothing installs on its own; a tampered file is refused and the installed list does not change; audit has the action only.
// Run: node --test market-routes.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { auth: authSetup, audit: auditSetup } = require('./security');

const quiet = { log() {}, warn() {}, error() {} };
const PW = 'a very long password';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const FILES = { 'fhir/cohort/modules/htn.json': { key: 'htn', title: 'Hypertension', status: 'demo', version: '0.1.0' },
  'fhir/cohort/modules/dm2.json': { key: 'dm2', title: 'Type 2 diabetes', status: 'reviewed', version: '0.2.0' } };

function makeMarketplace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-src-')), files = [];
  for (const [p, c] of Object.entries(FILES)) {
    const b = Buffer.from(JSON.stringify(c, null, 2)); fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), b);
    files.push({ path: p, role: 'disease-module', sha256: sha(b), bytes: b.length });
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ format: 'ccis-market/1', entries: [] }));
  fs.writeFileSync(path.join(dir, 'fhir', 'manifest.json'), JSON.stringify({ format: 'vibe-market-fhir/1', files }));
  return dir;
}
function memStore() {
  const users = [], sessions = new Map();
  return { async init() {}, async purgeExpired() {}, async countUsers() { return users.length; },
    async findByEmail(e) { return users.find(u => u.email === e) || null; },
    async createUser({ email, hash, role }) { users.push({ id: users.length + 1, email, password_hash: hash, role, is_active: true }); return users.length; },
    async setPassword(id, hash) { users.find(u => u.id === id).password_hash = hash; }, async touchLogin() {},
    async createSession({ tokenHash, userId }) { sessions.set(tokenHash, userId); },
    async findSession(th) { const id = sessions.get(th); const u = users.find(x => x.id === id); return u && u.is_active ? { id: u.id, email: u.email, role: u.role } : null; },
    async deleteSession(th) { sessions.delete(th); }, async deleteUserSessions() {} };
}
async function serve(t) {
  const src = makeMarketplace(), data = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-data-')), audit = [], store = memStore();
  const env = { ADMIN_EMAIL: 'admin@example.org', ADMIN_PASSWORD: PW, MARKET_DATA_DIR: data, MARKETPLACE_DIR: src };
  const app = express();
  const aud = auditSetup(app, () => null, { env, logger: quiet, store: { async init() {}, async append(r) { audit.push(r); } } });
  const auth = authSetup(app, () => null, { store, env, logger: quiet, audit: aud });
  app.use(express.json());
  require('./market-routes').register(app, { env });
  await auth.ready();
  await store.createUser({ email: 'rev@example.org', hash: await authSetup.pure.hashPassword(PW), role: 'reviewer' });
  const srv = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => new Promise(r => srv.close(r)));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const login = async email => { const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) }); return r.headers.get('set-cookie').split(';')[0]; };
  const cookies = { admin: await login('admin@example.org'), rev: await login('rev@example.org') };
  const call = async (method, p, cookie, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }); let j = null; try { j = await r.json(); } catch (e) { /* none */ } return { status: r.status, json: j }; };
  const installedFile = path.join(data, 'installed.json');
  return { src, data, audit, cookies, call, installedFile, flush: () => aud.flush() };
}
const ROUTES = [['GET', '/api/market/items'], ['POST', '/api/market/sync'], ['POST', '/api/market/install'], ['POST', '/api/market/on'], ['POST', '/api/market/off'], ['POST', '/api/market/remove']];
const DM2 = { kind: 'module', id: 'dm2' };

test('not signed in: 401; signed in but not admin: 403; nothing is written', async t => {
  const s = await serve(t);
  for (const [m, p] of ROUTES) {
    assert.strictEqual((await s.call(m, p, null, DM2)).status, 401, `${m} ${p} anonymous`);
    assert.strictEqual((await s.call(m, p, s.cookies.rev, DM2)).status, 403, `${m} ${p} reviewer`);
  }
  assert.ok(!fs.existsSync(s.installedFile) && !fs.existsSync(path.join(s.data, 'cache')), 'no list, no snapshot');
});

test('nothing installs by itself: before a sync there is no copy; after a sync the items are offered, none installed', async t => {
  const s = await serve(t);
  let r = await s.call('GET', '/api/market/items', s.cookies.admin);
  assert.strictEqual(r.status, 409); assert.strictEqual(r.json.code, 'MARKET_NOT_SYNCED'); assert.deepStrictEqual(r.json.installed, []);
  r = await s.call('POST', '/api/market/sync', s.cookies.admin);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.json.status, 'first');
  assert.deepStrictEqual(r.json.offered.map(o => `${o.kind}:${o.id}:${o.installed}:${o.draft}`), ['module:dm2:false:false', 'module:htn:false:true']);
  assert.deepStrictEqual(r.json.installed, []);
  r = await s.call('GET', '/api/market/items', s.cookies.admin);
  assert.strictEqual(r.status, 200); assert.ok(r.json.offered.every(o => o.installed === false));
  assert.ok(!fs.existsSync(s.installedFile), 'the list was never written');
});

test('install, off, on, remove: who and when recorded; audit holds the action only', async t => {
  const s = await serve(t);
  await s.call('POST', '/api/market/sync', s.cookies.admin);
  let r = await s.call('POST', '/api/market/install', s.cookies.admin, DM2);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.json.installed.length, 1);
  const i = r.json.installed[0]; assert.strictEqual(i.by, 'admin@example.org'); assert.match(i.at, /Z$/); assert.strictEqual(i.on, true); assert.strictEqual(i.version, '0.2.0'); assert.strictEqual(i.draft, false);
  assert.strictEqual(r.json.offered.find(o => o.id === 'dm2').installed, true);
  r = await s.call('POST', '/api/market/off', s.cookies.admin, DM2); assert.strictEqual(r.json.installed[0].on, false);
  r = await s.call('POST', '/api/market/on', s.cookies.admin, DM2); assert.strictEqual(r.json.installed[0].on, true);
  r = await s.call('POST', '/api/market/remove', s.cookies.admin, DM2); assert.deepStrictEqual(r.json.installed, []);
  const saved = JSON.parse(fs.readFileSync(s.installedFile, 'utf8'));
  assert.deepStrictEqual(saved.history.map(h => h.action), ['install', 'off', 'on', 'remove']);
  assert.ok(saved.history.every(h => h.by === 'admin@example.org'));
  await s.flush();
  const acts = s.audit.map(a => a.action).filter(a => /^market\./.test(a));
  assert.deepStrictEqual(acts, ['market.sync', 'market.install', 'market.off', 'market.on', 'market.remove']);
  assert.ok(!JSON.stringify(s.audit.filter(a => /^market\./.test(a))).includes('dm2'), 'the item named in the body is not in the audit');
});

test('refusals in fixed words: bad item, not offered, not installed', async t => {
  const s = await serve(t);
  await s.call('POST', '/api/market/sync', s.cookies.admin);
  let r = await s.call('POST', '/api/market/install', s.cookies.admin, { kind: 'profile', id: 'dm2' }); assert.strictEqual(r.status, 400); assert.strictEqual(r.json.code, 'BAD_ITEM');
  r = await s.call('POST', '/api/market/install', s.cookies.admin, { kind: 'module', id: '../x' }); assert.strictEqual(r.status, 400);
  r = await s.call('POST', '/api/market/install', s.cookies.admin, { kind: 'module', id: 'nope' }); assert.strictEqual(r.status, 404); assert.strictEqual(r.json.code, 'NOT_OFFERED');
  r = await s.call('POST', '/api/market/off', s.cookies.admin, DM2); assert.strictEqual(r.status, 404); assert.strictEqual(r.json.code, 'NOT_INSTALLED');
  assert.ok(!fs.existsSync(s.installedFile));
});

test('a tampered file is refused and the installed list does not change', async t => {
  const s = await serve(t);
  await s.call('POST', '/api/market/sync', s.cookies.admin);
  await s.call('POST', '/api/market/install', s.cookies.admin, DM2);
  const before = fs.readFileSync(s.installedFile, 'utf8');
  // 1. the synced copy is altered on disk: listing and installing both stop, the installed list stays as it was
  const snap = fs.readdirSync(path.join(s.data, 'cache', 'marketplace'))[0];
  fs.appendFileSync(path.join(s.data, 'cache', 'marketplace', snap, 'fhir/cohort/modules/htn.json'), ' ');
  let r = await s.call('GET', '/api/market/items', s.cookies.admin);
  assert.strictEqual(r.status, 409); assert.strictEqual(r.json.code, 'MARKET_UNVERIFIED'); assert.strictEqual(r.json.installed.length, 1);
  assert.ok(!('offered' in r.json), 'nothing from the tampered copy is offered');
  r = await s.call('POST', '/api/market/install', s.cookies.admin, { kind: 'module', id: 'htn' });
  assert.strictEqual(r.status, 409); assert.strictEqual(r.json.code, 'MARKET_UNVERIFIED');
  assert.strictEqual(fs.readFileSync(s.installedFile, 'utf8'), before, 'installed list unchanged');
  const kept = fs.existsSync(path.join(s.data, 'copies', 'module')) ? fs.readdirSync(path.join(s.data, 'copies', 'module')) : [];
  assert.deepStrictEqual(kept.map(f => f.split('.')[0]), ['dm2'], 'no copy kept for the refused item (only the one installed before)');
});

test('a tampered source is refused at sync; the earlier snapshot stays', async t => {
  const s = await serve(t);
  await s.call('POST', '/api/market/sync', s.cookies.admin);
  const snaps = () => fs.readdirSync(path.join(s.data, 'cache', 'marketplace'));
  const was = snaps();
  fs.appendFileSync(path.join(s.src, 'fhir/cohort/modules/dm2.json'), ' ');
  const r = await s.call('POST', '/api/market/sync', s.cookies.admin);
  assert.strictEqual(r.status, 409); assert.strictEqual(r.json.code, 'MARKET_UNVERIFIED');
  assert.deepStrictEqual(snaps(), was); assert.ok(!fs.existsSync(s.installedFile));
});

test('an unreachable Marketplace is said in words and changes nothing', async t => {
  const s = await serve(t);
  fs.rmSync(s.src, { recursive: true });
  const r = await s.call('POST', '/api/market/sync', s.cookies.admin);
  assert.strictEqual(r.status, 502); assert.strictEqual(r.json.code, 'MARKET_UNREACHABLE'); assert.ok(!fs.existsSync(s.installedFile));
});

test('the real server.js mounts the routes: anonymous 401 with sign-in on; with sign-in off (development) a fresh install says not synced', async t => {
  const net = require('node:net'), { spawn } = require('node:child_process');
  const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
  async function start(env) {
    const port = await freePort(), base = `http://127.0.0.1:${port}`, data = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-real-'));
    const srv = spawn(process.execPath, ['server.js'], { cwd: __dirname, stdio: 'ignore', env: { ...process.env, DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none', DATABASE_READONLY_URL: '', PORT: String(port), IMPORT_PASSWORD: 'x', MARKET_DATA_DIR: data, ...env } });
    t.after(() => srv.kill('SIGKILL'));
    for (let i = 0; ; i++) { try { await fetch(base + '/login'); break; } catch (e) { if (i > 150) throw e; await new Promise(r => setTimeout(r, 100)); } }
    return { base, data };
  }
  const on = await start({ AUTH_DISABLED: 'false' });
  for (const [m, p] of [['GET', '/api/market/items'], ['POST', '/api/market/install']]) {
    const r = await fetch(on.base + p, { method: m, headers: { 'content-type': 'application/json' }, body: m === 'GET' ? undefined : '{}' });
    assert.strictEqual(r.status, 401, `${m} ${p}`); assert.strictEqual((await r.json()).code, 'AUTH_REQUIRED');
  }
  const off = await start({ AUTH_DISABLED: 'true' });
  const r = await fetch(off.base + '/api/market/items'), j = await r.json();
  assert.strictEqual(r.status, 409); assert.strictEqual(j.code, 'MARKET_NOT_SYNCED'); assert.deepStrictEqual(j.installed.map(i => `${i.id}:${i.by}:${i.on}`), ['ckd', 'dm2', 'dm2-htn', 'htn'].map(id => `${id}:built-in:true`));   // S13.06b2: the built-ins are installed items from the first start
  assert.ok(fs.existsSync(path.join(off.data, 'installed.json')));   // written by the first start (the seed); nothing else changed it
});
