'use strict';
// Encyclopedia chunk 4.4: analytics specs, what the case and cohort apps may compute on elements. Pure, no dependencies.
//   validateAnalyticsSpec(object) -> { ok, errors }                                  shape of the file alone
//   checkSpecAgainstElements(spec, elements, { packageExists }) -> [problem]          each input against its element
// A spec says WHAT is measured, on which elements, for which apps; it holds no formulas and no code. The computation lives in an analytics
// package (`ccis-market/1`) or in the app; `relatedPackage` may point at one (it is only checked to exist, not to compute the same thing).
//   measure.kind        needs of the measure element
//   latest-value        quantity element
//   trend               quantity element
//   proportion-in-range quantity element and `range` {low, high}: the share of results inside the range
//   days-since-last     any element with a code of its own
//   count               any element with a code of its own
//   completeness        any element with a code of its own (how often it is recorded when expected)
// Inputs have a role: exactly one `measure`, any number of `group-by` (a condition, present or not, or a coded or yes-no element). A composite cannot be an input.
// Run:  node scripts/analytics-spec-schema.js <file.json> [...]
// PROTOTYPE. Synthetic data only. Not for clinical use.
const fs = require('fs');

const FORMAT = 'vibe-encyclopedia-analytics-spec/1';
const TYPE = 'analytics-spec';
const STATUSES = ['draft', 'reviewed', 'published', 'deprecated'];
const APPS = ['case', 'cohort'];
const KINDS = ['latest-value', 'trend', 'proportion-in-range', 'days-since-last', 'count', 'completeness'];
const QUANTITY_KINDS = ['latest-value', 'trend', 'proportion-in-range'];
const ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;
const INPUT_ID = /^[a-z][a-z0-9-]{0,40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim() !== '' && v.length <= 1000;

function validateAnalyticsSpec(s) {
  const errors = [];
  const bad = (at, m) => { errors.push(`${at}: ${m}`); };
  const fields = (o, at, required, optional = []) => {
    if (!isObj(o)) { bad(at, 'must be an object'); return false; }
    for (const k of required) if (!(k in o)) bad(`${at}.${k}`, 'is required');
    for (const k of Object.keys(o)) if (!required.includes(k) && !optional.includes(k)) bad(`${at}.${k}`, 'is not a field of this schema');
    return true;
  };
  const text = (v, at) => { if (!isText(v)) bad(at, 'must be non-empty text'); };
  if (!fields(s, 'spec', ['format', 'type', 'id', 'version', 'name', 'status', 'apps', 'dependencies', 'inputs', 'measure', 'governance'], ['description', 'relatedPackage'])) return { ok: false, errors };
  if (s.format !== FORMAT) bad('spec.format', `must be "${FORMAT}"`);
  if (s.type !== TYPE) bad('spec.type', `must be "${TYPE}"`);
  if (typeof s.id !== 'string' || !ID.test(s.id)) bad('spec.id', 'must match the id pattern in docs/CONVENTIONS.md section 2');
  if (typeof s.version !== 'string' || !VERSION.test(s.version)) bad('spec.version', 'must be MAJOR.MINOR.PATCH');
  if (!STATUSES.includes(s.status)) bad('spec.status', `must be one of: ${STATUSES.join(', ')}`);
  text(s.name, 'spec.name');
  if (s.description !== undefined) text(s.description, 'spec.description');
  if (!Array.isArray(s.apps) || s.apps.length === 0 || !s.apps.every(a => APPS.includes(a)) || new Set(s.apps).size !== s.apps.length) bad('spec.apps', `must be a non-empty list from: ${APPS.join(', ')}`);
  if (s.relatedPackage !== undefined && fields(s.relatedPackage, 'spec.relatedPackage', ['id', 'version'])) {
    if (typeof s.relatedPackage.id !== 'string' || !ID.test(s.relatedPackage.id)) bad('spec.relatedPackage.id', 'must be an analytics package id');
    if (typeof s.relatedPackage.version !== 'string' || !VERSION.test(s.relatedPackage.version)) bad('spec.relatedPackage.version', 'must be an exact MAJOR.MINOR.PATCH');
  }

  const deps = new Map();
  if (!Array.isArray(s.dependencies) || s.dependencies.length === 0) bad('spec.dependencies', 'must list at least one element');
  else s.dependencies.forEach((d, i) => {
    const at = `spec.dependencies[${i}]`;
    if (!fields(d, at, ['kind', 'id', 'version'])) return;
    if (d.kind !== 'element') bad(`${at}.kind`, 'must be "element"');
    if (typeof d.id !== 'string' || !ID.test(d.id)) bad(`${at}.id`, 'must be an element id');
    if (typeof d.version !== 'string' || !VERSION.test(d.version)) bad(`${at}.version`, 'must be an exact MAJOR.MINOR.PATCH');
    if (deps.has(d.id)) bad(at, `element ${d.id} is listed twice`);
    deps.set(d.id, d.version);
  });

  const inputs = new Map(), usedEl = new Set();
  if (!Array.isArray(s.inputs) || s.inputs.length === 0) bad('spec.inputs', 'must list at least one input');
  else {
    s.inputs.forEach((x, i) => {
      const at = `spec.inputs[${i}]`;
      if (!fields(x, at, ['id', 'elementId', 'role'])) return;
      if (typeof x.id !== 'string' || !INPUT_ID.test(x.id)) bad(`${at}.id`, 'must be lower-case letters, digits and hyphens');
      else if (inputs.has(x.id)) bad(`${at}.id`, `input id ${x.id} is used twice`);
      else inputs.set(x.id, x);
      if (typeof x.elementId !== 'string' || !deps.has(x.elementId)) bad(`${at}.elementId`, 'must be an element listed in spec.dependencies');
      else if (usedEl.has(x.elementId)) bad(`${at}.elementId`, `element ${x.elementId} is an input twice`);
      else usedEl.add(x.elementId);
      if (!['measure', 'group-by'].includes(x.role)) bad(`${at}.role`, 'must be measure or group-by');
    });
    const n = s.inputs.filter(x => x && x.role === 'measure').length;
    if (n !== 1) bad('spec.inputs', `must have exactly one input with role measure (found ${n})`);
  }
  for (const id of deps.keys()) if (!usedEl.has(id)) bad('spec.dependencies', `element ${id} is listed but no input uses it`);

  if (fields(s.measure, 'spec.measure', ['kind', 'input', 'label'], ['range'])) {
    if (!KINDS.includes(s.measure.kind)) bad('spec.measure.kind', `must be one of: ${KINDS.join(', ')}`);
    const inp = inputs.get(s.measure.input);
    if (!inp) bad('spec.measure.input', 'must be the id of an input');
    else if (inp.role !== 'measure') bad('spec.measure.input', 'must be the input with role measure');
    text(s.measure.label, 'spec.measure.label');
    if (s.measure.kind === 'proportion-in-range') {
      const r = s.measure.range;
      if (!fields(r, 'spec.measure.range', ['low', 'high']) ) { /* reported */ }
      else if (typeof r.low !== 'number' || typeof r.high !== 'number' || !(r.low < r.high)) bad('spec.measure.range', 'low and high must be numbers with low below high');
    } else if (s.measure.range !== undefined) bad('spec.measure.range', 'only proportion-in-range has a range');
  }

  if (fields(s.governance, 'spec.governance', ['provenance', 'license'], ['reviewStatus', 'reviewer'])) {
    text(s.governance.provenance, 'spec.governance.provenance'); text(s.governance.license, 'spec.governance.license');
    const rs = s.governance.reviewStatus === undefined ? 'draft' : s.governance.reviewStatus;
    if (!['draft', 'reviewed'].includes(rs)) bad('spec.governance.reviewStatus', 'must be draft or reviewed');
    if (rs === 'reviewed') text(s.governance.reviewer, 'spec.governance.reviewer');
    else if (s.governance.reviewer !== undefined) bad('spec.governance.reviewer', 'only a reviewed spec has a reviewer');
    if (s.status === 'reviewed' && rs !== 'reviewed') bad('spec.status', 'a reviewed status needs governance.reviewStatus "reviewed"');
  }
  return { ok: errors.length === 0, errors };
}

function checkSpecAgainstElements(s, elements, opts = {}) {
  const problems = [];
  const by = new Map((elements || []).map(e => [`${e.id}@${e.version}`, e]));
  const dep = new Map((s.dependencies || []).map(d => [d.id, d.version]));
  for (const x of s.inputs || []) {
    const at = `${s.id} input ${x.id}`;
    const e = by.get(`${x.elementId}@${dep.get(x.elementId)}`);
    if (!e) { problems.push(`${at}: element ${x.elementId} ${dep.get(x.elementId)} not found`); continue; }
    if (e.kind === 'composite') { problems.push(`${at}: element ${e.id} is a composite with no code of its own, so it cannot be an input`); continue; }
    const vt = e.value && e.value.valueType;
    if (x.role === 'group-by' && e.kind !== 'condition' && !['coded', 'boolean'].includes(vt)) problems.push(`${at}: a group-by element must be a condition (present or not), coded or yes-no; ${e.id} (${e.kind}) has ${vt || 'no value'}`);
    if (x.role === 'measure' && s.measure && x.id === s.measure.input && QUANTITY_KINDS.includes(s.measure.kind) && vt !== 'quantity') problems.push(`${at}: ${s.measure.kind} needs a quantity element; ${e.id} has ${vt || 'no value'}`);
  }
  if (s.relatedPackage && opts.packageExists && !opts.packageExists(s.relatedPackage.id, s.relatedPackage.version)) problems.push(`${s.id}: related package ${s.relatedPackage.id} ${s.relatedPackage.version} not found in artefacts/`);
  return problems;
}

module.exports = { validateAnalyticsSpec, checkSpecAgainstElements, FORMAT, TYPE };

if (require.main === module) {
  let failed = 0;
  for (const file of process.argv.slice(2)) {
    const r = validateAnalyticsSpec(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (!r.ok) { failed++; for (const e of r.errors) console.error(`${file}: ${e}`); } else console.log(`${file}: ok`);
  }
  process.exit(failed ? 1 : 0);
}
