'use strict';
// S34.08c: a version 2 module is installed with its rule pack, both or neither; the loader reads the installed pack. PROTOTYPE. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { loadMarketplace } = require('./connectome/marketplace/reader');
const M = require('./market-install');
const R = require('./disease-rules');
const DM = require('./disease-module');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const copy = o => JSON.parse(JSON.stringify(o));
const v1 = R.readBuiltin('dm2');   // joined, so this keeps working after the built-in files are split (S34.08d2)
const who = { by: 'Dr A', at: '2026-12-14T08:00:00Z' };
const MOD = id => ({ kind: 'module', id });

// version 1 profile -> { body (pinned), packBytes } (same split as disease-rules.test.js)
function split(p) {
  const body = copy(p), id = `${p.key}.rules`;
  body.schema = R.BODY_SCHEMA;
  const pack = { schema: R.PACK_SCHEMA, id, version: p.version, status: p.status, thresholds: body.thresholds, windows: {}, dataEgress: 'none' };
  delete body.thresholds;
  (body.monitoring || []).forEach((m, i) => { pack.windows[`w${i}`] = m.windowDays; m.window = `w${i}`; delete m.windowDays; });
  if (body.control) { pack.bandLabels = body.control.bands; delete body.control.bands; }
  const packBytes = Buffer.from(JSON.stringify(pack));
  body.rules = { id, version: p.version, checksum: R.checksum(packBytes) };
  return { body, packBytes };
}

// A small Marketplace: the body, and its pack unless `withPack` is false; `pin` can be broken on purpose.
function make({ withPack = true, breakPin = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-rules-'));
  const { body, packBytes } = split(v1);
  if (breakPin) body.rules.checksum = 'sha256:' + '0'.repeat(64);
  const entries = [['fhir/cohort/modules/dm2.json', 'disease-module', Buffer.from(JSON.stringify(body, null, 2))]];
  if (withPack) entries.push(['fhir/cohort/modules/rules/dm2.rules.json', 'disease-rules', packBytes]);
  const files = entries.map(([p, role, b]) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), b); return { path: p, role, sha256: sha(b), bytes: b.length }; });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ format: 'ccis-market/1', entries: [] }));
  fs.writeFileSync(path.join(dir, 'fhir', 'manifest.json'), JSON.stringify({ format: 'vibe-market-fhir/1', files }));
  return dir;
}
const listCopies = dir => (fs.existsSync(path.join(dir, 'module')) ? fs.readdirSync(path.join(dir, 'module')) : []);

test('install: body and pack are both kept, the item pins the pack, and the active content is the joined profile', async () => {
  const dir = make(), copies = path.join(dir, 'copies'), mp = await loadMarketplace(dir);
  const offered = M.offered(mp);
  assert.ok(offered[0].rules && /^sha256:[0-9a-f]{64}$/.test(offered[0].rules.checksum));
  const s1 = M.installItem(M.emptyInstalled(), mp, MOD('dm2'), who, { copiesDir: copies });
  assert.strictEqual(s1.items[0].rules.checksum, offered[0].rules.checksum);
  assert.strictEqual(listCopies(copies).length, 2);
  const a = M.activeItems(s1, copies);
  assert.deepStrictEqual(a.problems, []);
  assert.deepStrictEqual(a.items[0].content, v1);   // the same profile as the version 1 file
  assert.strictEqual(M.installItem(s1, mp, MOD('dm2'), who, { copiesDir: copies }), s1, 'same pin again records nothing');
});

test('the loader reads the installed pack: the installed module loads like the built-in one', async () => {
  const dir = make(), copies = path.join(dir, 'copies'), mp = await loadMarketplace(dir);
  const s1 = M.installItem(M.emptyInstalled(), mp, MOD('dm2'), who, { copiesDir: copies });
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'none-'));
  const r = DM.loadProfilesChecked(empty, M.activeItems(s1, copies));
  assert.deepStrictEqual(r.errors, []);
  assert.deepStrictEqual(r.profiles.get('dm2'), DM.validateProfile(v1).ok ? v1 : null);
});

test('a version 2 module offered without its pack is refused: nothing recorded, nothing written', async () => {
  const dir = make({ withPack: false }), copies = path.join(dir, 'copies'), mp = await loadMarketplace(dir);
  const s0 = M.emptyInstalled();
  assert.throws(() => M.installItem(s0, mp, MOD('dm2'), who, { copiesDir: copies }), /without its rule pack/);
  assert.deepStrictEqual(listCopies(copies), []);
});

test('a pack that is not the one the body pins is refused in words: nothing written', async () => {
  const dir = make({ breakPin: true }), copies = path.join(dir, 'copies'), mp = await loadMarketplace(dir);
  assert.throws(() => M.installItem(M.emptyInstalled(), mp, MOD('dm2'), who, { copiesDir: copies }), /checksum differs from the one pinned in the profile; nothing installed/);
  assert.deepStrictEqual(listCopies(copies), []);
});

test('if the second copy cannot be written, the first is removed too: both or neither', async () => {
  const dir = make(), copies = path.join(dir, 'copies'), mp = await loadMarketplace(dir);
  const item = M.offered(mp)[0];
  fs.mkdirSync(path.join(copies, 'module', `dm2.${item.checksum.replace('sha256:', '')}.rules.json`), { recursive: true });   // a folder where the pack copy must go
  assert.throws(() => M.installItem(M.emptyInstalled(), mp, MOD('dm2'), who, { copiesDir: copies }));
  assert.deepStrictEqual(listCopies(copies).filter(f => !f.endsWith('.rules.json')), []);
});

test('an on item whose pack copy is missing or altered is a problem and is left out', async () => {
  const dir = make(), copies = path.join(dir, 'copies'), mp = await loadMarketplace(dir);
  const s1 = M.installItem(M.emptyInstalled(), mp, MOD('dm2'), who, { copiesDir: copies });
  const packCopy = path.join(copies, 'module', listCopies(copies).find(f => f.endsWith('.rules.json')));
  fs.appendFileSync(packCopy, ' ');
  let a = M.activeItems(s1, copies);
  assert.deepStrictEqual([a.items.length, a.problems[0].error], [0, 'the installed rule pack no longer matches its checksum; left out']);
  assert.deepStrictEqual(M.readInstalled(s1, copies), []);
  fs.rmSync(packCopy);
  a = M.activeItems(s1, copies);
  assert.strictEqual(a.problems[0].error, 'the installed rule pack is missing; left out');
});

test('a version 1 module installs as before: no pack, no rules on the item', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mkt-v1-')), copies = path.join(dir, 'copies');
  const b = Buffer.from(JSON.stringify(v1, null, 2)); fs.mkdirSync(path.join(dir, 'fhir', 'cohort', 'modules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'fhir', 'cohort', 'modules', 'dm2.json'), b);
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ format: 'ccis-market/1', entries: [] }));
  fs.writeFileSync(path.join(dir, 'fhir', 'manifest.json'), JSON.stringify({ format: 'vibe-market-fhir/1', files: [{ path: 'fhir/cohort/modules/dm2.json', role: 'disease-module', sha256: sha(b), bytes: b.length }] }));
  const mp = await loadMarketplace(dir);
  const s1 = M.installItem(M.emptyInstalled(), mp, MOD('dm2'), who, { copiesDir: copies });
  assert.strictEqual(s1.items[0].rules, undefined);
  assert.deepStrictEqual(M.activeItems(s1, copies).items[0].content, v1);
});

// ---- S34.08d1: seeding the built-ins reads the pack ----
const A = require('./market-active');
const seedWho = { by: 'built-in', at: '2026-12-14T08:00:00Z' };

test('seed: a version 2 built-in is seeded with its pack, and the active content is the same profile as the version 1 file', () => {
  const copies = fs.mkdtempSync(path.join(os.tmpdir(), 'seed2-')), { body, packBytes } = split(v1);
  const s = M.seedDefaults(M.emptyInstalled(), [{ id: 'dm2', bytes: Buffer.from(JSON.stringify(body)), rulesBytes: packBytes }], seedWho, { copiesDir: copies });
  assert.strictEqual(s.items[0].rules.checksum, 'sha256:' + sha(packBytes));
  assert.ok(M.validateInstalled(s).ok);
  assert.deepStrictEqual(M.activeItems(s, copies).items[0].content, v1);
});

test('seed: a version 2 built-in without its pack, a stray pack, or a pack that is not the pinned one is refused; nothing is written', () => {
  const copies = fs.mkdtempSync(path.join(os.tmpdir(), 'seed2-')), { body, packBytes } = split(v1), b = Buffer.from(JSON.stringify(body));
  assert.throws(() => M.seedDefaults(M.emptyInstalled(), [{ id: 'dm2', bytes: b }], seedWho, { copiesDir: copies }), /rule pack is missing/);
  assert.throws(() => M.seedDefaults(M.emptyInstalled(), [{ id: 'dm2', bytes: Buffer.from(JSON.stringify(v1)), rulesBytes: packBytes }], seedWho, { copiesDir: copies }), /not a version 2 module that takes one/);
  assert.throws(() => M.seedDefaults(M.emptyInstalled(), [{ id: 'dm2', bytes: b, rulesBytes: Buffer.concat([packBytes, Buffer.from(' ')]) }], seedWho, { copiesDir: copies }), /checksum differs/);
  assert.deepStrictEqual(listCopies(copies), []);
});

test('ensureDefaults: reads rules/<id>.rules.json beside a version 2 built-in and seeds both; a second call seeds nothing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ens-')), dir = path.join(root, 'disease-modules'), data = path.join(root, 'data');
  const { body, packBytes } = split(v1);
  fs.mkdirSync(path.join(dir, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dm2.json'), JSON.stringify(body)); fs.writeFileSync(path.join(dir, 'rules', 'dm2.rules.json'), packBytes);
  const env = { MARKET_DATA_DIR: data };
  assert.deepStrictEqual(A.ensureDefaults(env, dir), ['dm2']);
  assert.deepStrictEqual(A.ensureDefaults(env, dir), []);
  const a = A.active(env);
  assert.deepStrictEqual(a.problems, []);
  assert.deepStrictEqual(a.items[0].content, v1);
  assert.deepStrictEqual(a.seeded, ['dm2']);
  // the loader leaves the built-in file out and uses the installed pair
  const r = DM.loadProfilesChecked(dir, a);
  assert.deepStrictEqual([r.errors, r.profiles.get('dm2')], [[], v1]);
});

test('S34.09 fix: every built-in (ckd, dm2, htn and the combined dm2-htn, a version 2 body with no pack) is seeded and read back as its joined profile, no problems', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mi-all-'));
  const env = { MARKET_DATA_DIR: dir };
  const A = require('./market-active');
  A.ensureDefaults(env);
  const { items, problems } = A.active(env);
  assert.deepStrictEqual(problems, []);
  for (const key of ['ckd', 'dm2', 'htn', 'dm2-htn']) {
    const it = items.find(i => i.item.id === key);
    assert.ok(it, `${key} is active`);
    assert.strictEqual(it.content.schema, 'vibe-rounds-disease-module/1', `${key} comes back in the version 1 shape`);
    assert.deepStrictEqual(it.content, R.readBuiltin(key), `${key} is the same joined profile as the built-in`);
    assert.ok(DM.validateProfile(it.content).ok, `${key} validates`);
  }
});
