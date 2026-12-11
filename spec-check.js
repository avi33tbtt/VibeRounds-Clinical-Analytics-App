'use strict';
// Which analytics specs can this case file (one patient) feed in the Cohort app? (S7.09c2; Marketplace encyclopedia chunk 7.3). Pure: no database, no network, no clock, nothing stored or logged from the file.
//   countSpecs(patients, { demo, specs }) counts the states over many patients (S7.09c4a); checkItems(items, opts) is one patient from items.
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

// One patient's items ({ type, value, concepts: ['system|code'] }, as extractBundle gives them) -> the same answer as checkSpecs. No Bundle needed (S7.09c4a).
function checkItems(items, opts = {}) {
  const demo = opts.demo === true;
  const { elements, specs: shipped } = known();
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

function checkSpecs(bundle, opts = {}) { return checkItems(extractBundle(bundle).items, opts); }

// Many patients (S7.09c4a): `patients` is a list of item lists, one per patient. Counts per spec how many patients are ready, partial, missing; refused is a
// property of the spec, so it counts every patient. Nothing about a patient is kept: only counts come out. Same rules as checkItems for each patient.
//   countSpecs(patients, { demo, specs }) -> { format, demo, status, patients, specs: [{ id, version, name, status, draft, measure, counts: { ready, partial, missing, refused }, reason?, problems? }] }
const COUNT_FORMAT = 'cohort-spec-count/1';
function countSpecs(patients, opts = {}) {
  const demo = opts.demo === true, by = new Map();
  for (const items of patients) {
    for (const s of checkItems(items, opts).specs) {
      const e = by.get(s.id) || { id: s.id, version: s.version, name: s.name, status: s.status, draft: s.draft, measure: s.measure, counts: { ready: 0, partial: 0, missing: 0, refused: 0 },
        ...(s.state === 'refused' ? { reason: s.reason, problems: s.problems } : {}) };
      e.counts[s.state]++; by.set(s.id, e);
    }
  }
  if (!patients.length) for (const s of checkItems([], opts).specs) by.set(s.id, { id: s.id, version: s.version, name: s.name, status: s.status, draft: s.draft, measure: s.measure, counts: { ready: 0, partial: 0, missing: 0, refused: 0 } });
  const specs = [...by.values()].sort((a, b) => b.counts.ready - a.counts.ready || b.counts.partial - a.counts.partial || (a.id < b.id ? -1 : 1));
  return { format: COUNT_FORMAT, demo, status: specs.length ? 'counted' : 'no-specs', patients: patients.length, specs };
}

module.exports = { FORMAT, COUNT_FORMAT, checkSpecs, checkItems, countSpecs };
