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
const v1 = JSON.parse(fs.readFileSync(path.join(__dirname, 'disease-modules', 'dm2.json'), 'utf8'));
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
