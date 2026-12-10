'use strict';
// S3.11a: verified read, install record, tampered file refused. A small Marketplace is built in a temp folder; no network, no database.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { loadMarketplace } = require('./connectome/marketplace/reader');
const M = require('./market-install');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const FILES = { 'fhir/cohort/modules/htn.json': { key: 'htn', title: 'Hypertension', status: 'demo', version: '0.1.0' },
  'fhir/cohort/modules/dm2.json': { key: 'dm2', title: 'Type 2 diabetes', status: 'reviewed', version: '0.2.0' },
  'fhir/case/profiles/dm2.json': { key: 'dm2', title: 'A Case profile (not for Cohort)', status: 'draft' },
  'fhir/case/pathways/dm2-comprehensive.json': { key: 'dm2-comprehensive', title: 'A Case pathway (not for Cohort)', status: 'starter', steps: [] } };
function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-co-'));
  const files = [];
  for (const [p, c] of Object.entries(FILES)) {
    const b = Buffer.from(JSON.stringify(c, null, 2)); fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), b);
    files.push({ path: p, role: p.includes('/pathways/') ? 'template' : p.includes('/profiles/') ? 'profile' : 'disease-module', sha256: sha(b), bytes: b.length });
  }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ format: 'ccis-market/1', entries: [] }));
  fs.writeFileSync(path.join(dir, 'fhir', 'manifest.json'), JSON.stringify({ format: 'vibe-market-fhir/1', files }));
  return dir;
}
const who = { by: 'Dr A', at: '2026-12-10T08:00:00Z' };
const MOD = id => ({ kind: 'module', id });

test('offered: only the Cohort disease modules, with status, draft label and checksum; no slice', async () => {
  const mp = await loadMarketplace(make()), o = M.offered(mp);
  assert.deepStrictEqual(o.map(x => `${x.kind}:${x.id}:${x.status}:${x.draft}:${x.version}`), ['module:dm2:reviewed:false:0.2.0', 'module:htn:demo:true:0.1.0']);
  assert.ok(o.every(x => x.sliceId === null && /^sha256:[0-9a-f]{64}$/.test(x.checksum)));
  assert.throws(() => M.offered({ verification: { ok: false } }), /unverified/);
});

test('install: who and when, a copy of the pinned file, the same pin again records nothing', async () => {
  const dir = make(), copies = path.join(dir, 'copies'), mp = await loadMarketplace(dir);
  const s0 = M.emptyInstalled(), frozen = JSON.stringify(s0);
  const s1 = M.installItem(s0, mp, MOD('htn'), who, { copiesDir: copies });
  assert.strictEqual(JSON.stringify(s0), frozen, 'input unchanged');
  assert.deepStrictEqual([s1.items.length, s1.items[0].by, s1.items[0].at, s1.items[0].on, s1.items[0].draft, s1.items[0].version, s1.history[0].action], [1, 'Dr A', who.at, true, true, '0.1.0', 'install']);
  assert.deepStrictEqual(M.readInstalled(s1, copies).map(x => x.content.key), ['htn']);
  assert.strictEqual(M.installItem(s1, mp, MOD('htn'), who, { copiesDir: copies }), s1);
  const s2 = M.setOn(s1, MOD('htn'), false, who);
  assert.deepStrictEqual([s2.items[0].on, s2.history.map(h => h.action)], [false, ['install', 'off']]);
  assert.deepStrictEqual(M.removeItem(s2, MOD('htn'), who).items, []);
  assert.throws(() => M.setOn(s0, MOD('x'), true, who), /not installed/);
  assert.throws(() => M.installItem(s0, mp, MOD('x'), who), /does not offer/);
  assert.throws(() => M.installItem(s0, mp, MOD('htn'), { at: who.at }), /name who/);
  assert.throws(() => M.installItem(s0, mp, { kind: 'profile', id: 'dm2' }, who), /does not offer/, 'a Case profile is not for Cohort');
  assert.throws(() => M.installItem(s0, mp, { kind: 'pathway', id: 'dm2-comprehensive' }, who), /does not offer/, 'a Case pathway is not for Cohort');
});

test('a tampered Marketplace file is refused and the installed list does not change', async () => {
  const dir = make(), copies = path.join(dir, 'copies'), file = path.join(dir, 'data', 'installed.json');
  const mp = await loadMarketplace(dir);
  const s1 = M.installItem(M.emptyInstalled(), mp, MOD('dm2'), who, { copiesDir: copies });
  M.saveInstalled(file, s1); const before = fs.readFileSync(file, 'utf8');
  fs.appendFileSync(path.join(dir, 'fhir/cohort/modules/htn.json'), ' ');   // someone edits a published file
  await assert.rejects(loadMarketplace(dir), /verification failed.*sha-mismatch/, 'the whole read stops');
  // a reader that was fooled would still be caught at install time: the bytes are re-hashed
  const fooled = { ...mp, readFile: p => (p.endsWith('/modules/htn.json') ? Buffer.from('{"key":"htn","status":"reviewed"}') : mp.readFile(p)) };
  assert.throws(() => M.installItem(s1, fooled, MOD('htn'), who, { copiesDir: copies }), /checksum differs/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(copies, 'module', 'htn.' + sha(Buffer.from('{"key":"htn","status":"reviewed"}')) + '.json')), 'no copy of the refused file');
  assert.deepStrictEqual(M.loadInstalled(file).items.map(x => x.id), ['dm2']);
});

test('the file: missing is empty, round trip, a stale writer refused, damaged refused, an altered copy not used, only on items active', async () => {
  const dir = make(), copies = path.join(dir, 'copies'), file = path.join(dir, 'data', 'installed.json'), mp = await loadMarketplace(dir);
  assert.deepStrictEqual(M.loadInstalled(file), M.emptyInstalled());
  const s1 = M.installItem(M.emptyInstalled(), mp, MOD('htn'), who, { copiesDir: copies });
  M.saveInstalled(file, s1); assert.deepStrictEqual(M.loadInstalled(file), s1);
  assert.deepStrictEqual(M.activeItems(s1, copies).items.map(x => x.item.id), ['htn']);
  assert.deepStrictEqual(M.activeItems(M.setOn(s1, MOD('htn'), false, who), copies).items, [], 'off: not active');
  assert.throws(() => M.saveInstalled(file, M.emptyInstalled()), /changed since/);
  const f = path.join(copies, 'module', fs.readdirSync(path.join(copies, 'module'))[0]); fs.writeFileSync(f, '{"key":"htn","status":"reviewed"}');
  assert.deepStrictEqual(M.readInstalled(s1, copies), [], 'an altered copy is not used');
  const a = M.activeItems(s1, copies); assert.deepStrictEqual([a.items, a.problems.length, /checksum/.test(a.problems[0].error)], [[], 1, true]);
  fs.writeFileSync(file, '{'); assert.throws(() => M.loadInstalled(file), /damaged/);
  fs.writeFileSync(file, JSON.stringify({ ...s1, items: [{ ...s1.items[0], sliceId: 'x' }] })); assert.throws(() => M.loadInstalled(file), /sliceId/);
  fs.writeFileSync(file, JSON.stringify({ ...s1, items: [{ ...s1.items[0], kind: 'pathway' }] })); assert.throws(() => M.loadInstalled(file), /kind or id/, 'a Case kind is not valid here');
});
