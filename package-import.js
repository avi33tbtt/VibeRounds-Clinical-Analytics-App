'use strict';
// S34.10 (Z3): import one disease-profile package (the folder layout of package-export.js, format v2) into disease-modules/. PROTOTYPE. Synthetic data only. Not for clinical use.
//   importPackage(packageDir, { dir })  -> { key, version, status, written: [paths] }    refuses in words; writes both files or neither
//   node package-import.js <package folder> [--dir DIR]         import
//   node package-import.js --check <package folder>             say what would be refused, write nothing
// The same checks as the loader make, before anything is written: the manifest (the Marketplace's v2 schema, dataEgress, runtime, apps), every file by its checksum and size,
// no unlisted file, the body and rule pack joined and run through validateProfile (the range guard included). A package with status `draft` must hold a `demo` profile; a package
// with status `reviewed` must name who reviewed it (governance.reviewer { name, role }, reviewedOn, scope), and an `ai-draft` origin never counts as reviewed while governance is unclear (G1, 0).
// An unreviewed non-demo package is refused. Files are written to paths worked out from the profile key, never from a path in the package. A profile already present is never replaced.
// A new file is used from the next server start (it is then seeded like any file in disease-modules/, see market-active.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { checkPackage, checkManifest, BODY_REL, RULES_REL } = require('./package-export');
const { joinRules, BODY_SCHEMA } = require('./disease-rules');
const { validateProfile } = require('./disease-module');

const DIR = path.join(__dirname, 'disease-modules');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const OPTS = { allowReviewed: true };

class ImportError extends Error {
  constructor(problems) { super('package refused: ' + problems.join('; ')); this.name = 'ImportError'; this.problems = problems; }
}

// Everything that can be said about a package folder without writing. Returns { problems: [words], key, version, status, bodyBytes, rulesBytes }.
function inspect(packageDir, dir = DIR) {
  const problems = checkPackage(packageDir, OPTS);
  if (problems.length) return { problems };
  const m = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const bodyBytes = fs.readFileSync(path.join(packageDir, BODY_REL(m.id)));
  const rulesPath = path.join(packageDir, RULES_REL(m.id));
  const rulesBytes = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath) : undefined;
  const body = JSON.parse(bodyBytes.toString('utf8'));
  const out = [];
  const want = [BODY_REL(m.id), ...(body.includes === undefined ? [RULES_REL(m.id)] : [])].sort();   // the files a profile of this kind is made of, and nothing else
  const have = m.files.map(f => f.path).sort();
  if (JSON.stringify(want) !== JSON.stringify(have)) out.push(`files: a ${body.includes === undefined ? 'profile with a rule pack' : 'combined profile'} is made of exactly ${want.join(' and ')}`);
  if (body.schema !== BODY_SCHEMA) out.push(`schema: a package holds a version 2 profile body (${BODY_SCHEMA}), this one says "${body.schema}"`);
  if (!(m.compatibleApps || []).some(a => a && a.app === 'cohort')) out.push('compatibleApps: this package is not made for the cohort app');
  const expectBody = m.status === 'reviewed' ? 'reviewed' : 'demo';   // this app's `demo` is the Marketplace's `draft`
  if (body.status !== expectBody) out.push(`status: the package says ${m.status} but the profile says "${body.status}" (a ${m.status} package holds a "${expectBody}" profile)`);
  if (body.status !== 'demo' && body.status !== 'reviewed') out.push('status: only demo or reviewed profiles are imported');
  let joined;
  try {
    joined = joinRules(body, body.includes === undefined ? rulesBytes : undefined);
    const v = validateProfile(joined);   // the same check as everything else in this app
    if (!v.ok) out.push(...v.errors.map(e => `${m.id}: ${e}`));
  } catch (e) { out.push(`${m.id}: ${e.message}`); }
  if (body.includes !== undefined) {   // the included profiles must already be here, and be the ones the package was made against
    for (const inc of body.includes) {
      const f = path.join(dir, `${inc}.json`);
      if (!fs.existsSync(f)) { out.push(`${m.id}: the included profile "${inc}" is not in disease-modules/; import it first`); continue; }
      const c = (m.companions || []).find(x => x.id === inc);
      if (!c) out.push(`${m.id}: the manifest does not link the included profile "${inc}"`);
      else if (c.checksum !== 'sha256:' + sha(fs.readFileSync(f))) out.push(`${m.id}: the included profile "${inc}" here is not the one this package was made against (checksum differs)`);
    }
  }
  for (const p of [path.join(dir, `${m.id}.json`), path.join(dir, 'rules', `${m.id}.rules.json`)]) if (fs.existsSync(p)) out.push(`${m.id}: already present (${path.basename(p)}); a profile is never replaced by an import, remove it on purpose first`);
  return { problems: out, key: m.id, version: m.version, status: body.status, bodyBytes, rulesBytes: body.includes === undefined ? rulesBytes : undefined };
}

function importPackage(packageDir, { dir = DIR } = {}) {
  const r = inspect(packageDir, dir);
  if (r.problems.length) throw new ImportError(r.problems);
  const targets = [[path.join(dir, `${r.key}.json`), r.bodyBytes], ...(r.rulesBytes ? [[path.join(dir, 'rules', `${r.key}.rules.json`), r.rulesBytes]] : [])];
  const done = [];
  try {   // both files or neither: write the pack first (the body pins it), the body last
    for (const [file, bytes] of targets.slice().reverse()) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes, { flag: 'wx' });
      done.push(file);
    }
  } catch (e) {
    for (const f of done) { try { fs.rmSync(f, { force: true }); } catch { /* nothing more to do */ } }
    throw new ImportError([`${r.key}: writing failed (${e.code || e.message}); nothing was imported`]);
  }
  return { key: r.key, version: r.version, status: r.status, written: done };
}

module.exports = { ImportError, importPackage, inspect };

if (require.main === module) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--dir');
  const dir = at >= 0 && args[at + 1] ? path.resolve(args.splice(at, 2)[1]) : undefined;
  try {
    if (args[0] === '--check' && args.length === 2) {
      const r = inspect(path.resolve(args[1]), dir);
      if (r.problems.length) { console.error('package refused: ' + r.problems.join('\n')); process.exit(1); }
      console.log(`would import ${r.key} ${r.version} (${r.status}); nothing written`);
    } else if (args.length === 1 && !args[0].startsWith('--')) {
      const r = importPackage(path.resolve(args[0]), dir ? { dir } : {});
      console.log(`imported ${r.key} ${r.version} (${r.status}): ${r.written.map(f => path.basename(f)).join(', ')}\nUsed from the next server start.`);
    } else { console.error('usage: node package-import.js <package folder> [--dir DIR]   |   node package-import.js --check <package folder>'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
