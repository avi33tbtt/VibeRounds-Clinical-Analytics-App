'use strict';
// S25.02 (W73): package format v2, ONE schema. PROTOTYPE. Synthetic data only. Not for clinical use.
// Design: docs/PACKAGE_V2_DESIGN.md in the EMR repo (P1 to P4). Additive only: every `format` string stays as it is (a bump makes
// every old reader refuse the whole Marketplace); the lists may carry `schemaRev: 2`; every new field is optional.
// An entry without the new fields reads exactly as before: publisher `unknown`, origin `human`, level `draft`, unsigned.
//   validateV2Fields(entry)   -> string[]   optional fields on an index, install-list or encyclopedia entry
//   validateSchemaRev(value)  -> string[]   the optional top-level marker
//   validatePackageV2(doc)    -> { ok, errors }   an item of type clinical-rule, agentic-workflow or hybrid, with its blocks
//   validateReviewer(value)   -> string[]   governance.reviewer: old plain text, or { name, role, body? }
//   levelOf(status)           -> 'draft' | 'reviewed' | 'endorsed' | 'deprecated'
// Pure, no dependencies, no network.  node scripts/package-v2-schema.js --selftest
const fs = require('fs');
const path = require('path');
const SCHEMA_REV = 2;
const NEW_TYPES = ['clinical-rule', 'agentic-workflow', 'hybrid'];
const ORIGINS = ['human', 'ai-draft', 'imported'];
// P4: lowest to highest. Default deny above `alert`: no app in this programme grants `task` or above (Q8).
const PERMISSION_CLASSES = ['read', 'evaluate', 'alert', 'task', 'patient-message', 'record-write', 'order'];
const MAX_GRANTED_CLASS = 'alert';
// Q7: one closed list, kept here. An undefined capability is refused by the checker (S28.01).
const CAPABILITIES = ['rule-eval', 'agent-exec'];
const BLOCKS = ['runtime', 'interop', 'humanReview', 'safety', 'testCases'];
const APPS = ['emr', 'case', 'cohort', 'vcf', 'vcc', 'phr', 'cip'];
const PUBLISHER = /^[a-z0-9][a-z0-9-]{1,31}$/;
const ID = /^[A-Za-z][A-Za-z0-9._-]{0,80}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,30}$/;
const CHECKSUM = /^sha256:[0-9a-f]{64}$/;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim() !== '' && v.length <= 200;
const COMPANION_TYPES = ['pathway', 'profile', 'analytic', 'disease-module', 'form', 'relation', 'module-link', 'analytics-spec', 'pack', 'encyclopedia-element', 'relation-set', 'terminology-reference', 'trajectory-definition', 'decision-support-package', 'cql-library', ...NEW_TYPES];

// Governance policy (governance-policy.json at the repo root). clinicalReviewersRequired 0 = UNCLEAR: governance is not planned, so an
// item with origin ai-draft stays draft. It is active only with a number of 1 or more AND a non-empty list of clinician roles.
const POLICY_FORMAT = 'vibe-market-governance/1';
const ZERO_POLICY = Object.freeze({ clinicalReviewersRequired: 0, clinicianRoles: [] });
function validatePolicy(p) {
  const out = [];
  if (!isObj(p)) return ['policy: must be an object'];
  only(p, 'policy', ['format', 'clinicalReviewersRequired', 'clinicianRoles', 'note'], out);
  if (p.format !== POLICY_FORMAT) out.push(`policy.format: must be ${POLICY_FORMAT}`);
  if (!Number.isInteger(p.clinicalReviewersRequired) || p.clinicalReviewersRequired < 0 || p.clinicalReviewersRequired > 20) out.push('policy.clinicalReviewersRequired: must be a whole number from 0 (unclear) to 20');
  if (!Array.isArray(p.clinicianRoles) || p.clinicianRoles.some(r => !isText(r)) || new Set(p.clinicianRoles.map(r => String(r).toLowerCase())).size !== p.clinicianRoles.length) out.push('policy.clinicianRoles: must be a list of distinct non-empty texts');
  if (out.length === 0 && p.clinicalReviewersRequired >= 1 && p.clinicianRoles.length === 0) out.push('policy: a number of reviewers of 1 or more needs the roles that count as clinician');
  if ('note' in p && typeof p.note !== 'string') out.push('policy.note: must be text');
  return out;
}
const policyActive = p => !!p && validatePolicy({ format: POLICY_FORMAT, ...p }).length === 0 && p.clinicalReviewersRequired >= 1 && p.clinicianRoles.length > 0;
let cachedPolicy;
function loadPolicy(file = path.join(__dirname, '..', 'governance-policy.json')) {
  if (file === undefined || cachedPolicy === undefined || file !== cachedPolicy.file) {
    let p = ZERO_POLICY;
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (validatePolicy(j).length === 0) p = j; } catch { /* missing or unreadable: unclear, i.e. 0 */ }
    cachedPolicy = { file, p };
  }
  return cachedPolicy.p;
}
// How many distinct named reviewers hold a role the policy calls clinician. reviewer and coReviewers are { name, role }.
function clinicianCount(governance, policy) {
  const roles = new Set((policy.clinicianRoles || []).map(r => String(r).toLowerCase()));
  const all = [governance && governance.reviewer, ...((governance && Array.isArray(governance.coReviewers)) ? governance.coReviewers : [])];
  return new Set(all.filter(r => isObj(r) && isText(r.name) && isText(r.role) && roles.has(r.role.toLowerCase())).map(r => r.name.trim().toLowerCase())).size;
}

const only = (o, at, allowed, out) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) out.push(`${at}.${k}: is not a field of this schema`); };

function validateSchemaRev(v) {
  return v === undefined || v === SCHEMA_REV ? [] : [`schemaRev: must be ${SCHEMA_REV} when present`];
}

function validateReviewer(r, at = 'reviewer') {
  if (typeof r === 'string') return isText(r) ? [] : [`${at}: must be non-empty text`];   // today's files
  if (!isObj(r)) return [`${at}: must be text or an object { name, role }`];
  const out = [];
  only(r, at, ['name', 'role', 'body'], out);
  if (!isText(r.name)) out.push(`${at}.name: is required, non-empty text`);
  if (!isText(r.role)) out.push(`${at}.role: is required, non-empty text`);
  if ('body' in r && !isText(r.body)) out.push(`${at}.body: must be non-empty text`);
  return out;
}

function validateCoReviewers(list, at = 'coReviewers') {
  if (!Array.isArray(list) || list.length === 0) return [`${at}: must be a non-empty list of { name, role }`];
  return list.flatMap((r, i) => (isObj(r) ? validateReviewer(r, `${at}[${i}]`) : [`${at}[${i}]: must be an object { name, role }`]));
}

function validateEndorsedBy(list, at = 'endorsedBy') {
  if (!Array.isArray(list) || list.length === 0) return [`${at}: must be a non-empty list of { name, body }`];
  const out = [];
  list.forEach((x, i) => {
    if (!isObj(x)) { out.push(`${at}[${i}]: must be an object`); return; }
    only(x, `${at}[${i}]`, ['name', 'body'], out);
    if (!isText(x.name)) out.push(`${at}[${i}].name: is required`);
    if (!isText(x.body)) out.push(`${at}[${i}].body: is required`);
  });
  return out;
}

function validateCompanions(list, at = 'companions') {
  if (!Array.isArray(list)) return [`${at}: must be a list`];
  const out = [];
  list.forEach((c, i) => {
    const a = `${at}[${i}]`;
    if (!isObj(c)) { out.push(`${a}: must be an object`); return; }
    only(c, a, ['type', 'id', 'version', 'publisher', 'checksum'], out);
    if (!COMPANION_TYPES.includes(c.type)) out.push(`${a}.type: must be a known type`);
    if (typeof c.id !== 'string' || !ID.test(c.id)) out.push(`${a}.id: must be a plain id`);
    if (typeof c.version !== 'string' || !VERSION.test(c.version)) out.push(`${a}.version: must be a plain version text`);
    if ('publisher' in c && !(typeof c.publisher === 'string' && PUBLISHER.test(c.publisher))) out.push(`${a}.publisher: must be a plain publisher id`);
    if ('checksum' in c && !(typeof c.checksum === 'string' && CHECKSUM.test(c.checksum))) out.push(`${a}.checksum: must be sha256: and 64 lowercase hex characters`);
  });
  return out;
}

function validateTechnicalCheck(t, at = 'technicalCheck') {
  if (!isObj(t)) return [`${at}: must be an object { tool, version, result, at }`];
  const out = [];
  only(t, at, ['tool', 'version', 'result', 'at'], out);
  for (const k of ['tool', 'version', 'at']) if (!isText(t[k])) out.push(`${at}.${k}: is required, non-empty text`);
  if (!['passed', 'failed'].includes(t.result)) out.push(`${at}.result: must be passed or failed`);
  return out;   // never read as a clinical level (S28.00): nothing else looks at it for review
}

function validateRuntime(r, at = 'runtime') {
  if (!isObj(r)) return [`${at}: must be an object { requires: [capability] }`];
  const out = [];
  only(r, at, ['requires'], out);
  if (!Array.isArray(r.requires) || new Set(r.requires).size !== r.requires.length) out.push(`${at}.requires: must be a list of distinct capabilities`);
  else for (const c of r.requires) if (!CAPABILITIES.includes(c)) out.push(`${at}.requires: capability ${JSON.stringify(c)} is not defined (known: ${CAPABILITIES.join(', ')})`);
  return out;
}

function validateCompatibleApps(list, at = 'compatibleApps') {
  if (!Array.isArray(list)) return [`${at}: must be a list`];
  const out = [];
  list.forEach((x, i) => {
    if (!isObj(x)) { out.push(`${at}[${i}]: must be an object`); return; }
    only(x, `${at}[${i}]`, ['app', 'min'], out);
    if (!APPS.includes(x.app)) out.push(`${at}[${i}].app: must be one of ${APPS.join(', ')}`);
    if ('min' in x && !(typeof x.min === 'string' && VERSION.test(x.min))) out.push(`${at}[${i}].min: must be a plain version text`);
  });
  return out;
}

// The optional fields every entry (index, install-list, encyclopedia) may carry. Absent = today's meaning.
function validateV2Fields(e, { policy = loadPolicy() } = {}) {
  const out = [];
  if (!isObj(e)) return ['entry: must be an object'];
  if (e.publisher !== undefined && !(typeof e.publisher === 'string' && PUBLISHER.test(e.publisher))) out.push('publisher: must be lower-case letters, digits and - (2 to 32 characters); it is a field, never part of the id');
  if (e.origin !== undefined && !ORIGINS.includes(e.origin)) out.push(`origin: must be one of ${ORIGINS.join(', ')}`);
  if ('companions' in e) out.push(...validateCompanions(e.companions));
  if ('technicalCheck' in e) out.push(...validateTechnicalCheck(e.technicalCheck));
  if ('runtime' in e) out.push(...validateRuntime(e.runtime));
  if ('compatibleApps' in e) out.push(...validateCompatibleApps(e.compatibleApps));
  // D-25d: an AI draft goes above draft only when named clinicians review it under a governance policy. Policy 0 = unclear: it stays draft.
  // Here only the policy is known; that the review record has enough clinicians is checked on the file (check-governance.js).
  if (e.origin === 'ai-draft' && ['reviewed', 'published', 'endorsed'].includes(e.status) && !policyActive(policy)) out.push('origin: an ai-draft stays draft until governance is planned (governance-policy.json says 0 = unclear) and a named clinician has reviewed it (D-25d)');
  return out;
}

const levelOf = s => (s === 'endorsed' ? 'endorsed' : s === 'reviewed' || s === 'published' ? 'reviewed' : s === 'deprecated' ? 'deprecated' : 'draft');
const classAtMost = (cls, max = MAX_GRANTED_CLASS) => PERMISSION_CLASSES.indexOf(cls) !== -1 && PERMISSION_CLASSES.indexOf(cls) <= PERMISSION_CLASSES.indexOf(max);

function validateBlocks(doc, errors) {
  const bad = (at, m) => errors.push(`${at}: ${m}`);
  for (const k of Object.keys(doc)) if (BLOCKS.includes(k) && !NEW_TYPES.includes(doc.type)) bad(k, `only on ${NEW_TYPES.join(', ')}`);
  if (!isObj(doc.runtime)) bad('runtime', 'is required'); else errors.push(...validateRuntime(doc.runtime));
  if (!isObj(doc.safety)) bad('safety', 'is required');
  else {
    only(doc.safety, 'safety', ['permissionClass', 'notes'], errors);
    if (!PERMISSION_CLASSES.includes(doc.safety.permissionClass)) bad('safety.permissionClass', `must be one of ${PERMISSION_CLASSES.join(', ')}`);
    if ('notes' in doc.safety && !isText(doc.safety.notes)) bad('safety.notes', 'must be non-empty text');
  }
  if (!Array.isArray(doc.testCases)) bad('testCases', 'must be a list (synthetic cases; passing them is a technical fact only)');
  else doc.testCases.forEach((t, i) => { if (!isObj(t) || !isText(t.name)) bad(`testCases[${i}]`, 'must be an object with a name'); });
  if ('interop' in doc) {
    if (!isObj(doc.interop)) bad('interop', 'must be an object');
    else { only(doc.interop, 'interop', ['fhirResources', 'terminology', 'notes'], errors);
      for (const k of ['fhirResources', 'terminology']) if (k in doc.interop && (!Array.isArray(doc.interop[k]) || doc.interop[k].some(x => !isText(x)))) bad(`interop.${k}`, 'must be a list of non-empty texts'); }
  }
  if ('humanReview' in doc) {
    const h = doc.humanReview;
    if (!isObj(h)) bad('humanReview', 'must be an object');
    else { only(h, 'humanReview', ['required', 'reviewer', 'reviewedOn', 'scope'], errors);
      if (typeof h.required !== 'boolean') bad('humanReview.required', 'is required, true or false');
      if ('reviewer' in h) errors.push(...validateReviewer(h.reviewer, 'humanReview.reviewer'));
      if ('reviewedOn' in h && !(typeof h.reviewedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.reviewedOn))) bad('humanReview.reviewedOn', 'must be a date YYYY-MM-DD');
      if ('scope' in h && !isText(h.scope)) bad('humanReview.scope', 'must be non-empty text'); }
  }
}

// An item of one of the three new types. Shape only; reviewing and signing are other checks.
function validatePackageV2(doc) {
  const errors = [];
  if (!isObj(doc)) return { ok: false, errors: ['item: must be an object'] };
  if (!NEW_TYPES.includes(doc.type)) errors.push(`type: must be one of ${NEW_TYPES.join(', ')}`);
  if (typeof doc.id !== 'string' || !ID.test(doc.id)) errors.push('id: must be a plain id');
  if (typeof doc.version !== 'string' || !VERSION.test(doc.version)) errors.push('version: must be a plain version text');
  if (!['draft', 'reviewed', 'published', 'endorsed', 'deprecated'].includes(doc.status)) errors.push('status: unknown status');
  if (!isObj(doc.governance)) errors.push('governance: is required');
  errors.push(...validateV2Fields(doc));
  validateBlocks(doc, errors);
  return { ok: errors.length === 0, errors };
}

const example = () => ({ id: 'ckd.egfr-alert', type: 'clinical-rule', version: '0.1.0', status: 'draft', origin: 'ai-draft', publisher: 'vibe-rounds',
  governance: { provenance: 'written by Claude', license: 'CC0' }, runtime: { requires: ['rule-eval'] }, safety: { permissionClass: 'alert' },
  testCases: [{ name: 'egfr 25 raises the alert' }] });

function selftest() {
  const assert = require('node:assert');
  assert.deepStrictEqual(validatePackageV2(example()), { ok: true, errors: [] });
  const errs = f => { const x = example(); f(x); const r = validatePackageV2(x); assert.strictEqual(r.ok, false); return r.errors.join(' | '); };
  assert.match(errs(x => { x.type = 'form'; }), /type/);
  assert.match(errs(x => { x.runtime.requires = ['teleport']; }), /not defined/);
  assert.match(errs(x => { x.safety.permissionClass = 'root'; }), /permissionClass/);
  assert.match(errs(x => { delete x.testCases; }), /testCases/);
  assert.match(errs(x => { x.status = 'reviewed'; }), /ai-draft/);
  assert.match(errs(x => { x.publisher = 'a/b'; }), /publisher/);
  assert.deepStrictEqual(validateV2Fields({}), []);                         // an old entry reads as before
  assert.deepStrictEqual(validateSchemaRev(undefined), []);
  assert.deepStrictEqual(validateSchemaRev(2), []);
  assert.strictEqual(validateSchemaRev(3).length, 1);
  assert.deepStrictEqual(validateReviewer('Dr A'), []);                     // today's plain text still passes
  assert.deepStrictEqual(validateReviewer({ name: 'Dr A', role: 'nephrologist' }), []);
  assert.strictEqual(validateReviewer({ name: 'Dr A' }).length, 1);
  assert.strictEqual(levelOf('published'), 'reviewed');
  assert.ok(classAtMost('alert') && !classAtMost('task') && !classAtMost('order'));
  console.log('scripts/package-v2-schema.js selftest: ok');
}
if (require.main === module && process.argv[2] === '--selftest') selftest();
module.exports = { POLICY_FORMAT, ZERO_POLICY, validatePolicy, policyActive, loadPolicy, clinicianCount, SCHEMA_REV, NEW_TYPES, ORIGINS, PERMISSION_CLASSES, MAX_GRANTED_CLASS, CAPABILITIES, BLOCKS, validateSchemaRev, validateV2Fields, validatePackageV2, validateReviewer, validateEndorsedBy, validateCoReviewers, validateCompanions, levelOf, classAtMost };
