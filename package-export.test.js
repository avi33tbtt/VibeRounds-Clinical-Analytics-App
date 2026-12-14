'use strict';
// S34.09: a disease profile exports as a package in format v2; planted faults are refused in words; the Marketplace accepts the files. PROTOTYPE. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { exportProfile, checkPackage, checkManifest, packageChecksum, PackageError } = require('./package-export');

const KEYS = ['ckd', 'dm2', 'htn', 'dm2-htn'];
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cohort-pkg-'));
const read = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
const copy = d => { const t = tmp(); fs.cpSync(d, t, { recursive: true }); return t; };
const market = [process.env.EMR_MARKET_DIR, path.join(__dirname, '..', 'Vibe-Rounds---Marketplace')].find(d => d && fs.existsSync(path.join(d, 'scripts', 'build-install-list.js')));

test('every built-in profile exports and the folder checks out', () => {
  const out = tmp();
  for (const k of KEYS) {
    const { dir, manifest } = exportProfile(k, { out });
    assert.deepStrictEqual(checkPackage(dir), [], k);
    assert.strictEqual(manifest.status, 'draft');
    assert.strictEqual(manifest.dataEgress, 'none');
    assert.deepStrictEqual(manifest.runtime, { requires: [] });
    assert.deepStrictEqual(manifest.compatibleApps, [{ app: 'cohort' }]);
  }
});

test('the exported files are the built-in bytes, and a split profile carries its rule pack, a combined one links its parts', () => {
  const out = tmp();
  const ckd = exportProfile('ckd', { out });
  assert.deepStrictEqual(ckd.manifest.files.map(f => f.role), ['disease-module', 'disease-rules']);
  assert.ok(fs.readFileSync(path.join(ckd.dir, 'fhir/cohort/modules/rules/ckd.rules.json')).equals(fs.readFileSync(path.join(__dirname, 'disease-modules/rules/ckd.rules.json'))));
  assert.ok(fs.readFileSync(path.join(ckd.dir, 'fhir/cohort/modules/ckd.json')).equals(fs.readFileSync(path.join(__dirname, 'disease-modules/ckd.json'))));
  const both = exportProfile('dm2-htn', { out });
  assert.deepStrictEqual(both.manifest.files.map(f => f.role), ['disease-module']);
  assert.deepStrictEqual(both.manifest.companions.map(c => c.id), ['dm2', 'htn']);
});

test('an exported version is never overwritten, and a refused profile writes nothing', () => {
  const out = tmp();
  exportProfile('htn', { out });
  assert.throws(() => exportProfile('htn', { out }), /already exists/);
  assert.throws(() => exportProfile('nope', { out }), /no such profile/);
  assert.throws(() => exportProfile('../x', { out }), /plain lower-case key/);
  assert.deepStrictEqual(fs.readdirSync(out), ['htn']);
});

function scratchModules(mut) {   // a copy of disease-modules/ with one change, for planted faults
  const d = tmp(); fs.cpSync(path.join(__dirname, 'disease-modules'), d, { recursive: true }); mut(d); return d;
}
test('planted faults are refused in words', () => {
  const out = tmp();
  const refuses = (mut, words, key = 'ckd') => assert.throws(() => exportProfile(key, { out: tmp(), dir: scratchModules(mut) }), e => e instanceof PackageError && words.test(e.message), String(words));
  refuses(d => { const f = path.join(d, 'ckd.json'); const b = read(f); b.status = 'reviewed'; fs.writeFileSync(f, JSON.stringify(b)); }, /only a demo \(draft\) profile/);
  refuses(d => fs.rmSync(path.join(d, 'rules', 'ckd.rules.json')), /rule pack "ckd.rules" is missing/);
  refuses(d => fs.appendFileSync(path.join(d, 'rules', 'ckd.rules.json'), ' '), /checksum differs/);
  refuses(d => { const f = path.join(d, 'ckd.json'); const b = read(f); b.schema = 'vibe-rounds-disease-module/1'; fs.writeFileSync(f, JSON.stringify(b)); }, /only a version 2 profile/);
  refuses(d => { const f = path.join(d, 'dm2-htn.json'); const b = read(f); b.rules = { id: 'x', version: '1', checksum: 'sha256:' + '0'.repeat(64) }; fs.writeFileSync(f, JSON.stringify(b)); }, /no rule pack of its own/, 'dm2-htn');
  refuses(d => fs.rmSync(path.join(d, 'htn.json')), /included profile "htn" cannot be read/, 'dm2-htn');
  assert.deepStrictEqual(fs.readdirSync(out), []);
});

test('a changed package folder is flagged', () => {
  const { dir } = exportProfile('ckd', { out: tmp() });
  const t = (mut, words) => { const d = copy(dir); mut(d); assert.ok(checkPackage(d).some(w => words.test(w)), words + ' got ' + checkPackage(d).join(' | ')); };
  t(d => fs.appendFileSync(path.join(d, 'fhir/cohort/modules/ckd.json'), ' '), /ckd\.json: (size|checksum) differs/);
  t(d => fs.appendFileSync(path.join(d, 'fhir/cohort/modules/rules/ckd.rules.json'), ' '), /ckd\.rules\.json: (size|checksum) differs/);
  t(d => fs.rmSync(path.join(d, 'fhir/cohort/modules/rules/ckd.rules.json')), /ckd\.rules\.json: the file is missing/);
  t(d => fs.writeFileSync(path.join(d, 'extra.json'), '{}'), /extra\.json: in the folder but not in the manifest/);
  t(d => fs.rmSync(path.join(d, 'package.json')), /package\.json: missing/);
  const m = (mut, words) => { const d = copy(dir); const f = path.join(d, 'package.json'); const x = read(f); mut(x); fs.writeFileSync(f, JSON.stringify(x)); assert.ok(checkPackage(d).some(w => words.test(w)), words + ' got ' + checkPackage(d).join(' | ')); };
  m(x => { x.status = 'reviewed'; }, /status: an exported profile is a draft/);
  m(x => { delete x.dataEgress; }, /dataEgress/);
  m(x => { x.dataEgress = 'external'; }, /must be "none"/);
  m(x => { x.runtime = { requires: ['rule-eval'] }; }, /needs no capability/);
  m(x => { x.runtime = { requires: ['teleport'] }; }, /not defined/);
  m(x => { x.publisher = 'Not Valid!'; }, /publisher/);
  m(x => { x.origin = 'robot'; }, /origin/);
  m(x => { x.compatibleApps = [{ app: 'nowhere' }]; }, /compatibleApps/);
  m(x => { x.governance.reviewer = 'someone'; }, /a draft carries no review record/);
  m(x => { delete x.governance.license; }, /license/);
  m(x => { x.files[0].path = '../escape.json'; }, /plain relative path/);
  m(x => { x.files.push({ ...x.files[0] }); }, /listed twice/);
  m(x => { x.extra = 1; }, /unknown field "extra"/);
  m(x => { x.checksum = 'sha256:' + '1'.repeat(64); }, /checksum: does not match/);
});

test('the package checksum changes when any listed file changes', () => {
  const f = [{ path: 'a', sha256: 'a'.repeat(64) }, { path: 'b', sha256: 'b'.repeat(64) }];
  assert.strictEqual(packageChecksum(f), packageChecksum([...f].reverse()));
  assert.notStrictEqual(packageChecksum(f), packageChecksum([f[0], { path: 'b', sha256: 'c'.repeat(64) }]));
  assert.notStrictEqual(packageChecksum(f), packageChecksum([f[0]]));
  assert.ok(checkManifest(null).length);
});

test('the Marketplace accepts the exported files (skipped without a Marketplace checkout: set EMR_MARKET_DIR)', { skip: !market && 'no Marketplace checkout found (set EMR_MARKET_DIR)' }, () => {
  const out = tmp(), work = tmp(), m = path.join(work, 'market');
  fs.cpSync(market, m, { recursive: true, filter: s => !s.split(path.sep).includes('.git') });
  const mods = path.join(m, 'fhir', 'cohort', 'modules');
  for (const k of KEYS) { fs.rmSync(path.join(mods, `${k}.json`), { force: true }); fs.rmSync(path.join(mods, 'rules', `${k}.rules.json`), { force: true }); }   // these four now come from the export (hf and copd stay as authored)
  for (const k of KEYS) fs.cpSync(path.join(exportProfile(k, { out }).dir, 'fhir', 'cohort', 'modules'), mods, { recursive: true });
  const RULES = require(path.join(m, 'scripts', 'cohort-rules-file.js'));
  for (const k of ['ckd', 'dm2', 'htn']) assert.deepStrictEqual(RULES.check(k, read(mods, `${k}.json`), fs.readFileSync(path.join(m, RULES.destRel(k)))), [], k);
  assert.deepStrictEqual(RULES.check('dm2-htn', read(mods, 'dm2-htn.json'), undefined), []);
  for (const args of [['build-install-list.js', '--check'], ['coding-coverage.js'], ['build-rules-pack.js', '--check']]) {
    const r = spawnSync(process.execPath, [path.join(m, 'scripts', ...args.slice(0, 1)), ...args.slice(1)], { cwd: m, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `Marketplace ${args.join(' ')} refused the exported files:\n${r.stdout}${r.stderr}`);
  }
  // and a tampered rule pack is caught by the same Marketplace checker
  fs.appendFileSync(path.join(mods, 'rules', 'ckd.rules.json'), ' ');
  assert.ok(RULES.check('ckd', read(mods, 'ckd.json'), fs.readFileSync(path.join(mods, 'rules', 'ckd.rules.json'))).length > 0);
});
