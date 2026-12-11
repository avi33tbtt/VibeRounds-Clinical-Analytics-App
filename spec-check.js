'use strict';
// Which analytics specs can this case file (one patient) feed in the Cohort app? (S7.09c2; Marketplace encyclopedia chunk 7.3). Pure: no database, no network, no clock, nothing stored or logged from the file.
//   checkSpecs(bundle, { demo, specs }) -> { format, demo, status, specs: [{ id, version, name, status, draft, measure, state, inputs, reason?, problems? }], counts }
// One FHIR Bundle in (one patient; extractBundle throws an error with a `code` for anything else, as in slice-check.js). For each spec for the Cohort app:
//   state "ready"    the measure and every group-by input are in the file
//         "partial"  the measure is there, a group-by input is not (an analytic may run without that grouping, and must say so)
//         "missing"  the measure is not in the file: nothing is computed, never filled in
//         "refused"  the spec itself is not usable (reason invalid or bad-elements, with `problems`)
// A quantity measure (latest-value, trend, proportion-in-range) needs a result WITH a value: an Observation with no value is not counted (a missing result is never zero).
// Draft elements and crosswalks count only when `demo` is true, and are then labelled draft; with demo false nothing draft is used (today everything is draft).
// `specs` default to the specs in market-copy/ (S7.09c1). the Cohort app cannot yet install specs from the Marketplace (no row yet), so those are the ones it knows; a caller may pass others.
// The reader, the resolvers and the elements are byte copies from the Marketplace (market-copy/PROVENANCE.json); this file only puts the answers together.
// Self-test: node --test spec-check.test.js
const path = require('path');
const { extractBundle } = require('./connectome/fhir/extract');
const { readSpec, checkAvailable, loadSpecs } = require('./market-copy/scripts/analytics-spec-reader');
const { load } = require('./market-copy/scripts/graph-queries');

const FORMAT = 'cohort-spec-check/1';
const NEEDS_VALUE = ['latest-value', 'trend', 'proportion-in-range'];
const COPY = path.join(__dirname, 'market-copy');
const order = { ready: 0, partial: 1, missing: 2, refused: 3 };

let cache = null;
const known = () => cache || (cache = { elements: load().elements, specs: loadSpecs(COPY) });

function codesOf(items, needsValue) {
  const out = [];
  for (const it of items) {
    if (needsValue && it.type === 'Observation' && (it.value === null || it.value === undefined)) continue;
    for (const c of it.concepts || []) { const i = c.lastIndexOf('|'); out.push({ system: c.slice(0, i), code: c.slice(i + 1) }); }
  }
  return out;
}

function checkSpecs(bundle, opts = {}) {
  const demo = opts.demo === true;
  const { elements, specs: shipped } = known();
  const items = extractBundle(bundle).items;
  const list = [];
  for (const spec of opts.specs || shipped) {
    const r = readSpec(spec, elements, { app: 'cohort' });
    if (!r.ok && r.reason === 'not-for-app') continue;
    const head = { id: r.id, version: r.version, name: (spec && spec.name) || r.id, status: r.status, draft: r.draft };
    if (!r.ok) { list.push({ ...head, measure: null, state: 'refused', inputs: [], reason: r.reason, problems: r.problems }); continue; }
    const av = checkAvailable(r.plan, codesOf(items, NEEDS_VALUE.includes(r.plan.measure.kind)), { elements, reviewedOnly: !demo });
    list.push({ ...head, measure: { kind: r.plan.measure.kind, label: r.plan.measure.label }, state: av.status,
      inputs: av.inputs.map(i => ({ ...i, element: r.plan.inputs.find(p => p.id === i.id).element, name: r.plan.inputs.find(p => p.id === i.id).name })) });
  }
  list.sort((a, b) => order[a.state] - order[b.state] || (a.id < b.id ? -1 : 1));
  const counts = { ready: 0, partial: 0, missing: 0, refused: 0 };
  for (const s of list) counts[s.state]++;
  return { format: FORMAT, demo, status: list.length ? 'checked' : 'no-specs', specs: list, counts };
}

module.exports = { FORMAT, checkSpecs };
