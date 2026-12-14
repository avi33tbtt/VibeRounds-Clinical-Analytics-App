'use strict';
// S34.09 (Z2): export one built-in disease profile as a package in format v2. PROTOTYPE. Synthetic data only. Not for clinical use.
// Data only: nothing is run, nothing is published. The owner copies the folder into the Marketplace and runs its checks.
//   exportProfile(key, { out, dir })  -> { dir, manifest }   writes <out>/<key>/<version>/ (never overwrites a released version)
//   checkPackage(packageDir)          -> [words]            empty = good; checks a folder as written by exportProfile
// Folder layout (the same paths the Marketplace keeps its Cohort modules under, so the files can be copied across as they are):
//   package.json                              the manifest (below)
//   fhir/cohort/modules/<key>.json            the profile body (byte for byte the built-in file)
//   fhir/cohort/modules/rules/<key>.rules.json  the rule pack (not for a combined profile: it uses the packs of the included ones)
// Manifest: the v2 fields (publisher, origin, runtime, compatibleApps, companions) checked by the Marketplace's own schema (market-copy/scripts/package-v2-schema.js),
// plus dataEgress, status, governance (provenance, license), the file list with sha256 and size, and one package checksum over that list.
// Drafts only: this app's `demo` is the Marketplace's `draft`; anything else is refused, because review happens in the Marketplace (docs/PACKAGE_MAPPING.md section 4).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateV2Fields, validateReviewer } = require('./market-copy/scripts/package-v2-schema');
const { joinRules, BODY_SCHEMA, checksum } = require('./disease-rules');
const { validateProfile } = require('./disease-module');

const FORMAT = 'vibe-cohort-package/1';
const DIR = path.join(__dirname, 'disease-modules');
const BODY_REL = key => `fhir/cohort/modules/${key}.json`;
const RULES_REL = key => `fhir/cohort/modules/rules/${key}.rules.json`;
const KEY = /^[a-z][a-z0-9-]{0,40}$/;
const MANIFEST_FIELDS = ['format', 'id', 'type', 'version', 'status', 'origin', 'publisher', 'runtime', 'compatibleApps', 'dataEgress', 'companions', 'governance', 'files', 'checksum'];
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

class PackageError extends Error {
  constructor(problems) { super('package refused: ' + problems.join('; ')); this.name = 'PackageError'; this.problems = problems; }
}

// One checksum over the file list: a changed, added or removed file changes it.
const packageChecksum = files => 'sha256:' + sha(files.slice().sort((a, b) => (a.path < b.path ? -1 : 1)).map(f => `${f.path}\0${f.sha256}\n`).join(''));

// Read a built-in profile body (and pack bytes) and say what is wrong, in words. Never fills in a number.
function readParts(key, dir) {
  if (typeof key !== 'string' || !KEY.test(key)) throw new PackageError([`profile key ${JSON.stringify(key)}: must be a plain lower-case key`]);
  const bodyFile = path.join(dir, `${key}.json`);
  if (!fs.existsSync(bodyFile)) throw new PackageError([`no such profile: ${key}`]);
  const bodyBytes = fs.readFileSync(bodyFile);
  let body; try { body = JSON.parse(bodyBytes.toString('utf8')); } catch { throw new PackageError([`${key}: the profile file is not JSON`]); }
  if (!isObj(body) || body.schema !== BODY_SCHEMA) throw new PackageError([`${key}: only a version 2 profile (${BODY_SCHEMA}) can be exported; this one is not split into body and rule pack`]);
  if (body.key !== key) throw new PackageError([`${key}: the profile's own key is "${body.key}"`]);
  const rulesFile = path.join(dir, 'rules', `${key}.rules.json`);
  const rulesBytes = fs.existsSync(rulesFile) ? fs.readFileSync(rulesFile) : undefined;
  return { body, bodyBytes, rulesBytes };
}

function exportProfile(key, { out = path.join(__dirname, 'export', 'v2'), dir = DIR } = {}) {
  const { body, bodyBytes, rulesBytes } = readParts(key, dir);
  const problems = [];
  if (body.status !== 'demo') problems.push(`${key}: only a demo (draft) profile is exported; review happens in the Marketplace`);
  let joined;   // the same join and checks the loader makes; a profile that would be refused is not exported
  try {
    joined = joinRules(body, body.includes === undefined ? rulesBytes : undefined);
    const v = validateProfile(joined);
    if (!v.ok) problems.push(...v.errors.map(e => `${key}: ${e}`));
  } catch (e) { problems.push(`${key}: ${e.message}`); }
  if (body.includes !== undefined && rulesBytes !== undefined) problems.push(`${key}: a combined profile has no rule pack of its own`);

  const files = [{ path: BODY_REL(key), role: 'disease-module', sha256: sha(bodyBytes), size: bodyBytes.length }];
  const companions = [];
  let pack;
  if (body.includes === undefined) {
    if (rulesBytes) { files.push({ path: RULES_REL(key), role: 'disease-rules', sha256: sha(rulesBytes), size: rulesBytes.length }); try { pack = JSON.parse(rulesBytes.toString('utf8')); } catch { /* joinRules said so */ } }
  } else {   // a link only (nothing installs another item without asking): the included profiles, pinned by the checksum of their body file
    for (const inc of body.includes) {
      try {
        const b = fs.readFileSync(path.join(dir, `${inc}.json`));
        companions.push({ type: 'disease-module', id: inc, version: JSON.parse(b.toString('utf8')).version, publisher: 'vibe-rounds', checksum: 'sha256:' + sha(b) });
      } catch { problems.push(`${key}: the included profile "${inc}" cannot be read`); }
    }
  }
  const manifest = {
    format: FORMAT, id: key, type: 'disease-module', version: body.version, status: 'draft',
    origin: pack && pack.origin ? pack.origin : 'ai-draft', publisher: pack && pack.publisher ? pack.publisher : 'vibe-rounds',
    runtime: pack && pack.runtime ? pack.runtime : { requires: [] }, compatibleApps: pack && pack.compatibleApps ? pack.compatibleApps : [{ app: 'cohort' }],
    dataEgress: pack && pack.dataEgress ? pack.dataEgress : 'none',
    ...(companions.length ? { companions } : {}),
    governance: { provenance: 'written as a draft for this prototype (synthetic data only); no clinician has reviewed it', license: 'prototype, see LICENSE' },
    files,
  };
  manifest.checksum = packageChecksum(files);
  problems.push(...checkManifest(manifest));
  if (problems.length) throw new PackageError(problems);

  const target = path.join(out, key, body.version);
  if (fs.existsSync(target)) throw new PackageError([`${target} already exists; a released version never changes`]);
  fs.mkdirSync(path.join(target, path.dirname(BODY_REL(key))), { recursive: true });
  fs.writeFileSync(path.join(target, BODY_REL(key)), bodyBytes, { flag: 'wx' });
  if (rulesBytes && body.includes === undefined) { fs.mkdirSync(path.join(target, path.dirname(RULES_REL(key))), { recursive: true }); fs.writeFileSync(path.join(target, RULES_REL(key)), rulesBytes, { flag: 'wx' }); }
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return { dir: target, manifest };
}

// The manifest alone: shape, the Marketplace's v2 field rules, drafts only, dataEgress, and the package checksum.
// allowReviewed (import only): a package may be draft or reviewed; reviewed needs a named reviewer, a date and a scope. An export is always a draft.
function checkManifest(m, { allowReviewed = false } = {}) {
  if (!isObj(m)) return ['package.json: must be an object'];
  const out = [];
  for (const k of Object.keys(m)) if (!MANIFEST_FIELDS.includes(k)) out.push(`package.json: unknown field "${k}"`);
  if (m.format !== FORMAT) out.push(`format: must be "${FORMAT}"`);
  if (m.type !== 'disease-module') out.push('type: must be "disease-module"');
  if (typeof m.id !== 'string' || !KEY.test(m.id)) out.push('id: must be a plain lower-case key');
  if (typeof m.version !== 'string' || !m.version) out.push('version: is required');
  if (allowReviewed ? !['draft', 'reviewed'].includes(m.status) : m.status !== 'draft') out.push(allowReviewed ? 'status: must be draft or reviewed' : 'status: an exported profile is a draft; review happens in the Marketplace');
  if (!['none', 'external'].includes(m.dataEgress)) out.push('dataEgress: must be "none" or "external" (it is required)');
  else if (m.dataEgress !== 'none') out.push('dataEgress: a Cohort profile runs inside read-only queries and sends nothing out; it must be "none"');
  for (const f of ['publisher', 'origin', 'runtime', 'compatibleApps']) if (m[f] === undefined) out.push(`${f}: is required`);
  out.push(...validateV2Fields({ publisher: m.publisher, origin: m.origin, status: m.status, runtime: m.runtime, compatibleApps: m.compatibleApps, ...(m.companions ? { companions: m.companions } : {}) }));
  if (isObj(m.runtime) && Array.isArray(m.runtime.requires) && m.runtime.requires.length) out.push('runtime: a Cohort profile needs no capability (requires must be empty)');
  const g = m.governance;
  if (!isObj(g) || typeof g.provenance !== 'string' || !g.provenance.trim()) out.push('governance.provenance: is required (who or what wrote it)');
  if (isObj(g) && m.status === 'reviewed') {   // S34.10: a non-demo package needs its reviewed-by record, in words
    if (g.reviewer === undefined || g.reviewer === '') out.push('governance.reviewer: a reviewed package must name who reviewed it (name and role)');
    else if (typeof g.reviewer === 'string') out.push('governance.reviewer: must be { name, role } (plain text is not enough for a reviewed profile)');
    else out.push(...validateReviewer(g.reviewer, 'governance.reviewer'));
    if (!(typeof g.reviewedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(g.reviewedOn))) out.push('governance.reviewedOn: a reviewed package needs the review date (YYYY-MM-DD)');
    if (!(typeof g.scope === 'string' && g.scope.trim())) out.push('governance.scope: a reviewed package must say what was reviewed');
  } else if (isObj(g)) for (const k of ['reviewer', 'coReviewers', 'reviewedOn', 'scope', 'endorsedBy']) if (g[k] !== undefined) out.push(`governance.${k}: a draft carries no review record`);
  if (isObj(g) && !(typeof g.license === 'string' && g.license.trim())) out.push('governance.license: is required');
  if (!Array.isArray(m.files) || m.files.length === 0) return [...out, 'files: must be a non-empty list'];
  const seen = new Set();
  m.files.forEach((f, i) => {
    if (!isObj(f) || typeof f.path !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(f.path) || f.path.split('/').includes('..') || f.path.startsWith('/')) { out.push(`files[${i}]: needs a plain relative path`); return; }
    if (seen.has(f.path)) out.push(`files[${i}]: "${f.path}" is listed twice`);
    seen.add(f.path);
    if (!['disease-module', 'disease-rules'].includes(f.role)) out.push(`files[${i}]: role must be disease-module or disease-rules`);
    if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) out.push(`files[${i}]: sha256 must be 64 lowercase hex characters`);
    if (!Number.isInteger(f.size) || f.size < 0) out.push(`files[${i}]: size must be a whole number`);
  });
  if (!out.length && m.checksum !== packageChecksum(m.files)) out.push('checksum: does not match the file list');
  return out;
}

// A folder as written by exportProfile: the manifest, every file by its checksum and size, no file that is not listed, and the pair joins and validates as the loader would.
function checkPackage(packageDir, opts = {}) {
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')); } catch { return ['package.json: missing or not JSON']; }
  const out = checkManifest(m, opts);
  if (out.length) return out;
  const bytes = new Map();
  for (const f of m.files) {
    const p = path.join(packageDir, f.path);
    if (!fs.existsSync(p)) { out.push(`${f.path}: the file is missing`); continue; }
    const b = fs.readFileSync(p); bytes.set(f.path, b);
    if (b.length !== f.size) out.push(`${f.path}: size differs from the manifest`);
    if (sha(b) !== f.sha256) out.push(`${f.path}: checksum differs from the manifest`);
  }
  const walk = (d, rel = '') => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`]));
  for (const f of walk(packageDir)) if (f !== 'package.json' && !m.files.some(x => x.path === f)) out.push(`${f}: in the folder but not in the manifest`);
  if (out.length) return out;
  let body; try { body = JSON.parse(bytes.get(BODY_REL(m.id)).toString('utf8')); } catch { return [`${BODY_REL(m.id)}: missing from the manifest or not JSON`]; }
  const rules = bytes.get(RULES_REL(m.id));
  if (body.includes === undefined && rules === undefined) return [`${m.id}: rule pack "${(body.rules || {}).id}" is missing from the package`];
  if (body.includes !== undefined && rules !== undefined) return [`${m.id}: a combined profile has no rule pack of its own`];
  if (body.version !== m.version || body.key !== m.id) out.push('the profile body and the manifest disagree on id or version');
  try {
    if (body.includes !== undefined && !(m.companions || []).length) throw new Error('a combined profile must link the profiles it includes (companions)');
    const v = validateProfile(joinRules(body, rules));
    if (!v.ok) out.push(...v.errors.map(e => `${m.id}: ${e}`));
  } catch (e) { out.push(`${m.id}: ${e.message}`); }
  return out;
}

module.exports = { FORMAT, PackageError, exportProfile, checkPackage, checkManifest, packageChecksum, BODY_REL, RULES_REL };

if (require.main === module) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--out');
  const out = at >= 0 && args[at + 1] ? path.resolve(args.splice(at, 2)[1]) : undefined;
  if (args[0] === '--check' && args.length === 2) {
    const why = checkPackage(path.resolve(args[1]));
    if (why.length) { console.error(why.join('\n')); process.exit(1); }
    console.log('package ok');
  } else if (args.length === 1 && !args[0].startsWith('--')) {
    try { const r = exportProfile(args[0], out ? { out } : {}); console.log(`exported ${r.dir}\nNot published.`); }
    catch (e) { console.error(e.message); process.exit(1); }
  } else { console.error('usage: node package-export.js <key> [--out DIR]   |   node package-export.js --check <package folder>'); process.exit(2); }
}
