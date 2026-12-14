'use strict';
// S34.08a: a version 2 body plus its rule pack loads to the same profile as the version 1 file. PROTOTYPE. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('./disease-rules');
const DM = require('./disease-module');

const SRC = path.join(__dirname, 'disease-modules');
const read = k => R.readBuiltin(k, SRC);   // joined, so this keeps working after the built-in files are split (S34.08d2)
const copy = o => JSON.parse(JSON.stringify(o));

// Splits a version 1 profile into { body, pack } (test helper; the real files are split in S34.08b).
function split(p) {
  const body = copy(p), id = `${p.key}.rules`;
  body.schema = R.BODY_SCHEMA;
  if (p.includes) return { body };
  const pack = { schema: R.PACK_SCHEMA, id, version: p.version, status: p.status, thresholds: body.thresholds, windows: {},
    publisher: 'vibe-rounds', origin: 'ai-draft', runtime: { requires: [] }, compatibleApps: [{ app: 'cohort' }], dataEgress: 'none' };
  delete body.thresholds;
  (body.monitoring || []).forEach((m, i) => { pack.windows[`w${i}`] = m.windowDays; m.window = `w${i}`; delete m.windowDays; });
  if (body.control) { pack.bandLabels = body.control.bands; delete body.control.bands; }
  return { body, pack };
}
const bytesOf = pack => Buffer.from(JSON.stringify(pack));
const pinned = (body, pack) => ({ ...body, rules: { id: pack.id, version: pack.version, checksum: R.checksum(bytesOf(pack)) } });

test('every built-in module, split, loads to the same profile', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-'));
  fs.mkdirSync(path.join(dir, 'rules'));
  const keys = fs.readdirSync(SRC).filter(f => f.endsWith('.json') && !f.startsWith('_')).map(f => f.slice(0, -5));
  for (const k of keys) {
    const { body, pack } = split(read(k));
    if (pack) fs.writeFileSync(path.join(dir, 'rules', `${k}.rules.json`), bytesOf(pack));
    fs.writeFileSync(path.join(dir, `${k}.json`), JSON.stringify(pack ? pinned(body, pack) : body));
  }
  assert.deepStrictEqual(DM.loadProfiles(dir), DM.loadProfiles(SRC));
  fs.rmSync(path.join(dir, 'rules', 'dm2.rules.json'));
  assert.throws(() => DM.loadProfiles(dir), /dm2\.json: rule pack "dm2\.rules" is missing/);
  fs.rmSync(dir, { recursive: true });
});

test('a wrong or incomplete pack is refused in words; no number is filled in', () => {
  const { body, pack } = split(read('dm2'));
  const refused = (b, p, re, bytes) => assert.throws(() => R.joinRules(b, bytes || bytesOf(p)), re);
  const changed = fn => { const p = copy(pack); fn(p); return [pinned(body, p), p]; };
  refused(pinned(body, pack), pack, /checksum differs/, bytesOf({ ...pack, version: '9' }));
  refused(...changed(p => { delete p.windows.w0; }), /names a window it does not hold/);
  refused(...changed(p => { p.windows.extra = 30; }), /not used/);
  refused(...changed(p => { delete p.bandLabels; }), /bandLabels is missing/);
  refused(...changed(p => { p.notes = 'x'; }), /unknown field "notes"/);
  refused(...changed(p => { p.status = 'reviewed'; }), /same as the profile status/);
  refused({ ...pinned(body, pack), thresholds: {} }, pack, /not allowed in a version 2 profile body/);
  const [b, p] = changed(q => { delete q.thresholds.hba1cGoal; });
  assert.match(DM.validateProfile(R.joinRules(b, bytesOf(p))).errors.join(), /goalThreshold must name an entry/);
});

// ---- S34.08d2: readBuiltin gives the joined profile, split or not ----
test('readBuiltin: a version 1 file comes back as read; a split file comes back as the same joined profile; a missing pack is refused in words', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  fs.mkdirSync(path.join(dir, 'rules'));
  const keys = fs.readdirSync(SRC).filter(f => f.endsWith('.json') && !f.startsWith('_')).map(f => f.slice(0, -5));
  for (const k of keys) {
    const whole = JSON.parse(fs.readFileSync(path.join(SRC, `${k}.json`), 'utf8'));
    if (whole.schema !== R.BODY_SCHEMA) assert.deepStrictEqual(R.readBuiltin(k, SRC), whole, `${k}: version 1 as read`);
    const { body, pack } = split(R.readBuiltin(k, SRC));
    if (pack) fs.writeFileSync(path.join(dir, 'rules', `${k}.rules.json`), bytesOf(pack));
    fs.writeFileSync(path.join(dir, `${k}.json`), JSON.stringify(pack ? pinned(body, pack) : body));
    assert.deepStrictEqual(R.readBuiltin(k, dir), R.readBuiltin(k, SRC), `${k}: split gives the same joined profile`);
  }
  fs.rmSync(path.join(dir, 'rules', 'dm2.rules.json'));
  assert.throws(() => R.readBuiltin('dm2', dir), /rule pack "dm2.rules" is missing/);
});
