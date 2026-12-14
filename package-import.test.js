'use strict';
// S34.10: a disease-profile package is imported into disease-modules/ after the same checks as the loader; an unreviewed non-demo package is refused. PROTOTYPE. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { exportProfile, packageChecksum } = require('./package-export');
const { importPackage, inspect, ImportError } = require('./package-import');
const R = require('./disease-rules');
const DM = require('./disease-module');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cohort-imp-'));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const rd = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const BODY = k => `fhir/cohort/modules/${k}.json`, RULES = k => `fhir/cohort/modules/rules/${k}.rules.json`;
const listing = d => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).sort() : []);

// A package folder for `key` with changes, made CONSISTENT again (pins, file checksums, package checksum), so that only the planted fault is wrong.
function make(key, { body: mb, pack: mp, manifest: mm, noRepin } = {}) {
  const { dir } = exportProfile(key, { out: tmp() });
  const bf = path.join(dir, BODY(key)), pf = path.join(dir, RULES(key)), mf = path.join(dir, 'package.json');
  const body = rd(bf), m = rd(mf);
  if (fs.existsSync(pf)) {
    const pack = rd(pf); if (mp) mp(pack);
    fs.writeFileSync(pf, JSON.stringify(pack, null, 2) + '\n');
    if (!noRepin) body.rules.checksum = R.checksum(fs.readFileSync(pf));
  }
  if (mb) mb(body);
  fs.writeFileSync(bf, JSON.stringify(body, null, 2) + '\n');
  if (mm) mm(m);
  for (const f of m.files) { const b = fs.readFileSync(path.join(dir, f.path)); f.sha256 = sha(b); f.size = b.length; }
  m.checksum = packageChecksum(m.files);
  fs.writeFileSync(mf, JSON.stringify(m, null, 2) + '\n');
  return dir;
}
const reviewed = (key, extra = {}) => make(key, {
  body: b => { b.status = 'reviewed'; }, pack: p => { p.status = 'reviewed'; p.origin = 'human'; },
  manifest: m => { m.status = 'reviewed'; m.origin = 'human'; m.governance = { ...m.governance, reviewer: { name: 'Dr A. Example', role: 'nephrologist' }, reviewedOn: '2026-12-14', scope: 'codes and thresholds', ...extra }; },
});
const refuses = (pkg, words, into = tmp()) => {
  const before = listing(into);
  assert.throws(() => importPackage(pkg, { dir: into }), e => e instanceof ImportError && words.test(e.message), String(words));
  assert.deepStrictEqual(listing(into), before, 'a refused package writes nothing');
};

test('every exported profile imports into an empty folder as the same bytes, and the loader then reads them all', () => {
  const into = tmp(), out = tmp();
  for (const k of ['dm2', 'htn', 'ckd', 'dm2-htn']) {   // the combined one after the profiles it includes
    const r = importPackage(exportProfile(k, { out }).dir, { dir: into });
    assert.strictEqual(r.status, 'demo');
    assert.ok(fs.readFileSync(path.join(into, `${k}.json`)).equals(fs.readFileSync(path.join(__dirname, 'disease-modules', `${k}.json`))), k);
  }
  const loaded = DM.loadProfiles(into);
  for (const k of ['dm2', 'htn', 'ckd', 'dm2-htn']) assert.deepStrictEqual(loaded.get(k), DM.loadProfiles().get(k), `${k} loads as the built-in does`);
});

test('a combined profile needs the profiles it includes, as the package was made against them', () => {
  const pkg = exportProfile('dm2-htn', { out: tmp() }).dir;
  refuses(pkg, /included profile "dm2" is not in disease-modules\/; import it first/);
  const into = tmp(); importPackage(exportProfile('dm2', { out: tmp() }).dir, { dir: into }); importPackage(exportProfile('htn', { out: tmp() }).dir, { dir: into });
  fs.appendFileSync(path.join(into, 'htn.json'), ' ');   // a different htn than the package was made against
  refuses(pkg, /"htn" here is not the one this package was made against/, into);
});

test('a profile that is already there is never replaced', () => {
  const pkg = exportProfile('ckd', { out: tmp() }).dir, into = tmp();
  importPackage(pkg, { dir: into });
  const before = fs.readFileSync(path.join(into, 'ckd.json'));
  refuses(pkg, /already present/, into);
  assert.ok(fs.readFileSync(path.join(into, 'ckd.json')).equals(before));
  refuses(pkg, /already present/, path.join(__dirname, 'disease-modules'));   // the real folder: ckd is built in
});

test('--check style inspection says what is wrong and writes nothing', () => {
  const into = tmp();
  assert.deepStrictEqual(inspect(exportProfile('htn', { out: tmp() }).dir, into).problems, []);
  assert.ok(inspect(make('htn', { manifest: m => { m.dataEgress = 'external'; } }), into).problems.length);
  assert.deepStrictEqual(listing(into), []);
});

test('an unreviewed non-demo package is refused, in words', () => {
  refuses(make('ckd', { manifest: m => { m.status = 'reviewed'; }, body: b => { b.status = 'reviewed'; }, pack: p => { p.status = 'reviewed'; } }), /governance\.reviewer: a reviewed package must name who reviewed it/);
  refuses(reviewed('ckd', { reviewer: 'Dr A' }), /plain text is not enough/);
  refuses(reviewed('ckd', { reviewer: { name: 'Dr A' } }), /reviewer/);
  refuses(reviewed('ckd', { reviewedOn: 'yesterday' }), /review date/);
  refuses(reviewed('ckd', { scope: '' }), /what was reviewed/);
  refuses(make('ckd', { manifest: m => { m.status = 'reviewed'; m.governance = { ...m.governance, reviewer: { name: 'Dr A', role: 'nephrologist' }, reviewedOn: '2026-12-14', scope: 'all' }; }, body: b => { b.status = 'reviewed'; }, pack: p => { p.status = 'reviewed'; } }),
    /ai-draft stays draft until governance is planned/);   // origin ai-draft never counts as reviewed while governance is unclear
});

test('a reviewed package with a named reviewer imports as reviewed; draft and profile status must agree', () => {
  const r = importPackage(reviewed('ckd'), { dir: tmp() });
  assert.strictEqual(r.status, 'reviewed');
  refuses(make('ckd', { body: b => { b.status = 'reviewed'; }, pack: p => { p.status = 'reviewed'; } }), /ai-draft stays "demo"/);   // profile says reviewed but its pack is an unreviewed ai-draft
  refuses(make('ckd', { body: b => { b.status = 'reviewed'; }, pack: p => { p.status = 'reviewed'; p.origin = 'human'; } }), /package says draft but the profile says "reviewed"/);
  assert.deepStrictEqual(inspect(make('ckd'), tmp()).problems, []);   // a plain draft package is fine
});

test('planted faults: tampered, extra, missing or escaping files, and a bad manifest', () => {
  const t = (mut, words) => { const d = exportProfile('ckd', { out: tmp() }).dir; mut(d); refuses(d, words); };
  t(d => fs.appendFileSync(path.join(d, BODY('ckd')), ' '), /ckd\.json: (size|checksum) differs/);
  t(d => fs.appendFileSync(path.join(d, RULES('ckd')), ' '), /ckd\.rules\.json: (size|checksum) differs/);
  t(d => fs.rmSync(path.join(d, RULES('ckd'))), /ckd\.rules\.json: the file is missing/);
  t(d => fs.writeFileSync(path.join(d, 'extra.json'), '{}'), /extra\.json: in the folder but not in the manifest/);
  t(d => fs.rmSync(path.join(d, 'package.json')), /package\.json: missing/);
  refuses(make('ckd', { manifest: m => { m.runtime = { requires: ['rule-eval'] }; } }), /needs no capability/);
  refuses(make('ckd', { manifest: m => { m.dataEgress = 'external'; } }), /must be "none"/);
  refuses(make('ckd', { manifest: m => { m.compatibleApps = [{ app: 'case' }]; } }), /not made for the cohort app/);
  const esc = exportProfile('ckd', { out: tmp() }).dir, mf = path.join(esc, 'package.json'), mm = rd(mf);   // a path that leaves the package folder, planted straight in the manifest
  mm.files[0].path = '../../evil.json'; mm.checksum = packageChecksum(mm.files); fs.writeFileSync(mf, JSON.stringify(mm));
  refuses(esc, /plain relative path/);
  refuses(make('ckd', { manifest: m => { m.files = m.files.slice(0, 1); } }), /in the folder but not in the manifest/);
  refuses(make('ckd', { manifest: m => { m.id = 'ckd2'; } }), /ckd2\.json: missing from the manifest or not JSON/);
});

test('the same checks as the loader: a pack that does not match its pin, an unknown threshold name, an out of range number', () => {
  refuses(make('ckd', { pack: p => { p.thresholds.hyperK.value = 5.6; }, noRepin: true }), /checksum differs from the one pinned/);
  refuses(make('ckd', { pack: p => { delete p.thresholds.hyperK; } }), /threshold must name an entry in thresholds/);
  refuses(make('ckd', { pack: p => { p.thresholds.hyperK.value = 500; } }), /outside the plausible range/);
  refuses(make('ckd', { pack: p => { p.thresholds.albuminuriaA2.demo = false; } }), /demo must be true/);
  refuses(make('ckd', { body: b => { b.schema = 'vibe-rounds-disease-module/1'; } }), /a package holds a version 2 profile body/);
});

test('both files or neither: if the pack cannot be written, the body is not written either', () => {
  const pkg = exportProfile('ckd', { out: tmp() }).dir, into = tmp();
  fs.writeFileSync(path.join(into, 'rules'), 'a file where the rules folder should be');
  assert.throws(() => importPackage(pkg, { dir: into }), /nothing was imported/);
  assert.deepStrictEqual(listing(into), ['rules']);
});
