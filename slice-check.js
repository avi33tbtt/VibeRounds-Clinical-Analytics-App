'use strict';
// Which disease modules suit a patient (S3.09a, program/CONNECTOME_SLICES.md in the EMR repo). Pure: no database, no network, no clock, nothing stored or logged.
//   checkModules(bundle, { demo }) -> { format, demo, status, modules, withoutSlice, matchedElements }
// One FHIR Bundle in (one patient). Out: which installed disease modules (disease-modules/*.json) have the data they work on (fit complete or partial, with
// what is matched and missing). One patient only shows which modules APPLY; cohort results need many patients. The matcher and the slices are byte copies
// from VCC (connectome/PROVENANCE.json); this file only reads the installed modules and puts the answer together. Draft relations are hidden unless demo is true.
// An installed module with no slice (today: ckd, no CKD element in the encyclopedia yet) is listed in `withoutSlice` and never matches.
// Self-test: node --test slice-check.test.js

const fs = require('fs');
const path = require('path');
const { extractBundle } = require('./connectome/fhir/extract');
const { mergeSlices, validateSlice } = require('./connectome/connectome/slice');
const { matchSpecs } = require('./connectome/connectome/matcher');

const FORMAT = 'cohort-module-check/1';
const readDir = dir => fs.readdirSync(path.join(__dirname, dir)).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort().map(f => JSON.parse(fs.readFileSync(path.join(__dirname, dir, f), 'utf8')));

let cache = null;
function installed() {
  if (cache) return cache;
  const modules = new Map([...require('./disease-module').loadProfiles().values()].map(m => [m.key, { key: m.key, title: m.title }]));
  const all = readDir('connectome/slices');
  const slices = all.filter(s => { const m = /^cohort\.module\.(.+)$/.exec(s.package.id); return !m || modules.has(m[1]); });
  for (const s of slices) { const v = validateSlice(s); if (!v.ok) throw new Error(`slice ${s.id}: ${v.errors[0]}`); }
  const merged = mergeSlices(slices);
  if (merged.conflicts.length) throw new Error(`slice conflict: ${merged.conflicts[0].kind} ${merged.conflicts[0].key}`);
  const withSlice = new Set(slices.map(s => /^cohort\.module\.(.+)$/.exec(s.package.id)).filter(Boolean).map(m => m[1]));
  return (cache = { modules, merged, withoutSlice: [...modules.keys()].filter(k => !withSlice.has(k)).sort() });
}

function checkModules(bundle, opts = {}) {
  const demo = opts.demo === true;
  const { modules, merged, withoutSlice } = installed();
  const sp = matchSpecs(merged, extractBundle(bundle).items, { demo });
  return {
    format: FORMAT, demo, status: sp.status,
    modules: sp.specs.map(x => { const key = x.spec.replace(/^cohort\.module\./, ''); const m = modules.get(key); return { key, title: m.title, fit: x.fit, matched: x.matched, missing: x.missing, draft: x.draft }; }),
    withoutSlice, matchedElements: sp.matchedElements
  };
}

module.exports = { FORMAT, checkModules };
