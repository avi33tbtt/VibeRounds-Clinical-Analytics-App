#!/usr/bin/env node
'use strict';
// Encyclopedia chunk 7.3 (S7.09d): the one reader the Case and Cohort apps can reuse for an analytics spec. No LLM, no network, no patient data.
// PROTOTYPE. Synthetic data only. Not for clinical use.
//   readSpec(spec, elements, { app, packageExists }) -> { ok, id, version, status, draft, reason?, problems?, plan? }
//     ok false: reason "invalid" (schema errors in `problems`), "bad-elements" (an input does not fit its element) or "not-for-app" (spec.apps lacks `app`)
//     plan: { inputs: [{ id, role, element, name, kind, valueType, unit, codes: [{ system, code }] }], measure: { kind, label, input, range? } }
//           `codes` are the element's anchor codes: what the app looks for in its own data. The spec holds no formulas; the app computes.
//   checkAvailable(plan, codes, opts) -> { status, inputs: [{ id, role, state, via? }] }
//     `codes` = [{ system, code }] that the app's data holds. Each is resolved to elements with resolve-inbound.js (anchor first, then crosswalk).
//     status "ready"    the measure and every group-by input are available
//            "partial"  the measure is available, a group-by input is not (the app may compute without that grouping, and must say so)
//            "missing"  the measure is not available: nothing is computed. A missing input is shown as missing, never filled in.
//   loadSpecs(root) -> every spec under encyclopedia/analytics-spec/<id>/<version>.json
//   node scripts/analytics-spec-reader.js <spec.json> [--app case|cohort] [--codes loinc|4548-4,snomed|44054006] [--reviewed-only]
const fs = require('fs'), path = require('path');
const { validateAnalyticsSpec, checkSpecAgainstElements } = require('./analytics-spec-schema');
const { resolveCode } = require('./resolve-inbound');

function readSpec(spec, elements, opts = {}) {
  const head = { ok: false, id: (spec && spec.id) || null, version: (spec && spec.version) || null, status: (spec && spec.status) || null, draft: !spec || spec.status === 'draft' };
  const v = validateAnalyticsSpec(spec);
  if (!v.ok) return { ...head, reason: 'invalid', problems: v.errors };
  const problems = checkSpecAgainstElements(spec, elements, { packageExists: opts.packageExists });
  if (problems.length) return { ...head, reason: 'bad-elements', problems };
  if (opts.app && !spec.apps.includes(opts.app)) return { ...head, reason: 'not-for-app', problems: [`${spec.id} is for ${spec.apps.join(', ')}, not ${opts.app}`] };
  const by = new Map(elements.map(e => [`${e.id}@${e.version}`, e])), ver = new Map(spec.dependencies.map(d => [d.id, d.version]));
  const inputs = spec.inputs.map(x => {
    const e = by.get(`${x.elementId}@${ver.get(x.elementId)}`);
    return { id: x.id, role: x.role, element: e.id, name: e.name, kind: e.kind, valueType: (e.value && e.value.valueType) || null, unit: (e.value && e.value.unit) || null,
      codes: ((e.anchor && e.anchor.codes) || []).map(c => ({ system: c.system, code: c.code })) };
  });
  const measure = { kind: spec.measure.kind, label: spec.measure.label, input: spec.measure.input, ...(spec.measure.range ? { range: spec.measure.range } : {}) };
  return { ...head, ok: true, plan: { inputs, measure } };
}

function checkAvailable(plan, codes, opts = {}) {
  const elements = opts.elements || require('./graph-queries').load().elements;
  const held = new Map();   // element id -> how it was found
  for (const c of Array.isArray(codes) ? codes : []) {
    const r = resolveCode(elements, c, { reviewedOnly: opts.reviewedOnly });
    for (const m of r.matches) if (!held.has(m.element) || m.via === 'anchor') held.set(m.element, m.via);
  }
  const inputs = plan.inputs.map(i => held.has(i.element) ? { id: i.id, role: i.role, state: 'available', via: held.get(i.element) } : { id: i.id, role: i.role, state: 'missing' });
  const measure = inputs.find(i => i.role === 'measure');
  const status = measure.state === 'missing' ? 'missing' : inputs.some(i => i.state === 'missing') ? 'partial' : 'ready';
  return { status, inputs };
}

function loadSpecs(root = path.join(__dirname, '..')) {
  const dir = path.join(root, 'encyclopedia', 'analytics-spec');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().flatMap(id => fs.readdirSync(path.join(dir, id)).sort().map(f => JSON.parse(fs.readFileSync(path.join(dir, id, f), 'utf8'))));
}

module.exports = { readSpec, checkAvailable, loadSpecs };

if (require.main === module) {
  const a = process.argv.slice(2), val = k => { const i = a.indexOf(k); return i < 0 ? undefined : a[i + 1]; };
  const file = a.find((x, i) => !x.startsWith('--') && !['--app', '--codes'].includes(a[i - 1]));
  if (!file) { console.error('Usage: node scripts/analytics-spec-reader.js <spec.json> [--app case|cohort] [--codes system|code,...] [--reviewed-only]'); process.exit(2); }
  let spec;
  try { spec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`cannot read ${file}: ${e.message}`); process.exit(2); }
  const { elements } = require('./graph-queries').load();
  const r = readSpec(spec, elements, { app: val('--app') });
  if (r.ok && val('--codes') !== undefined) r.available = checkAvailable(r.plan, val('--codes').split(',').filter(Boolean).map(s => { const i = s.lastIndexOf('|'); return { system: s.slice(0, i), code: s.slice(i + 1) }; }), { elements, reviewedOnly: a.includes('--reviewed-only') });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
