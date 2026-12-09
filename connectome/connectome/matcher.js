'use strict';
// Shared matcher, S6.14 (program/CONNECTOME_SLICES.md in the EMR repo, docs/SLICES.md). Pure, no dependencies, no clock, no network. By code, no LLM.
//   match(merged, items, { demo })  -> { format, demo, status, results, matchedElements }
//     merged  the result of mergeSlices (nodes, relations, concepts, requirements)
//     items   patient items as from src/fhir/extract.js extractBundle().items: { concepts: ["system|code"], date }. Nothing else is read; nothing is kept.
//     demo    false (default): draft relations are ignored, as if they were not there. true: they are used and every result that rests on one says draft: true.
// Result kinds:
//   suggested         an element or pathway the patient's elements point at (signals), whose data is there (a pathway) or which the patient lacks (an element)
//   not-enough-data   something is triggered or held, but data it requires is missing: `missing` says which element and why
//   no-match          overall status when nothing above applies
//   matchSpecs(merged, items, { demo }) -> { format, demo, status, specs, matchedElements }   (S3.08a) which analytics-specs (a profile or template) suit the data:
//     an analytics-spec `requires` elements; it suits when the patient holds all of them (fit complete), partly when some (fit partial, with matched and missing),
//     and is left out when none. status: suits | partly | no-matching-profile. Same draft rule as match().
// Rules: a patient element is one whose code is in `concepts`. `signals` from an element (or a group the element is memberOf) fires when the patient has it.
// signals -> element: suggested when the patient lacks that element. signals -> pathway: the pathway's `requires` are checked;
// all met -> suggested, else not-enough-data. `requires` from an element the patient has: checked too (one reading is enough).
// A package's requires (from a pathway, rule or analytics-spec) use the slice's `requirements` for that element: minReadings, and maxIntervalHours between
// the newest minReadings readings. Recency ("within 90 days") has no place in the relation format yet, so it is not judged here.
// Self-test:  node src/connectome/matcher.js --selftest

const FORMAT = 'vcc-fhir/match/1';
const PACKAGE_KINDS = ['pathway', 'rule', 'analytics-spec'];

function match(merged, items, opts = {}) {
  const demo = opts.demo === true;
  const relations = (merged.relations || []).filter(r => demo || r.reviewStatus !== 'draft');
  const key = e => `${e.kind}:${e.id}`;

  const codeToElement = new Map();
  for (const c of merged.concepts || []) for (const x of c.codes) codeToElement.set(`${x.system}|${x.code}`, c.element);
  const readings = new Map();   // element -> [date or null]
  for (const it of items || []) for (const code of it.concepts || []) {
    const el = codeToElement.get(code);
    if (!el) continue;
    if (!readings.has(el)) readings.set(el, []);
    readings.get(el).push(it.date || null);
  }
  const have = new Set(readings.keys());
  const requirement = new Map((merged.requirements || []).map(q => [q.element, q]));

  // groups the patient is in, through memberOf
  const inGroup = new Set(relations.filter(r => r.relationType === 'memberOf' && r.from.kind === 'element' && have.has(r.from.id)).map(r => `group:${r.to.id}`));
  const holds = e => (e.kind === 'element' && have.has(e.id)) || (e.kind === 'group' && inGroup.has(key(e)));

  // does the patient's data meet a requirement for an element? null when met, else { element, reason, have?, need? }
  const lack = (el, pkg) => {
    const dates = readings.get(el) || [];
    const q = pkg ? requirement.get(el) : null;
    const need = q ? q.minReadings : 1;
    if (!dates.length) return { element: el, reason: 'absent' };
    if (dates.length < need) return { element: el, reason: 'too-few-readings', have: dates.length, need };
    if (q && q.maxIntervalHours) {
      const t = dates.map(d => Date.parse(d)).sort((a, b) => b - a).slice(0, need);
      if (t.some(Number.isNaN)) return { element: el, reason: 'no-date' };
      for (let i = 1; i < t.length; i++) if ((t[i - 1] - t[i]) / 3600000 > q.maxIntervalHours) return { element: el, reason: 'interval-too-long', maxIntervalHours: q.maxIntervalHours };
    }
    return null;
  };

  const out = new Map();
  const put = (kind, target, rel, missing) => {
    const k = `${kind}|${target}`;
    if (!out.has(k)) out.set(k, { kind, target, because: [], relations: [], missing: [], draft: false });
    const r = out.get(k);
    if (!r.relations.includes(rel.id)) { r.relations.push(rel.id); r.because.push(key(rel.from)); }
    if (rel.reviewStatus === 'draft') r.draft = true;
    for (const m of missing || []) if (!r.missing.some(x => x.element === m.element && x.reason === m.reason)) r.missing.push(m);
  };

  for (const r of relations) {
    if (r.relationType === 'signals' && holds(r.from)) {
      if (r.to.kind === 'element') { if (!have.has(r.to.id)) put('suggested', key(r.to), r); }
      else if (r.to.kind === 'pathway') {
        const needs = relations.filter(x => x.relationType === 'requires' && key(x.from) === key(r.to)).map(x => lack(x.to.id, true)).filter(Boolean);
        put(needs.length ? 'not-enough-data' : 'suggested', key(r.to), r, needs);
      }
    } else if (r.relationType === 'requires' && r.from.kind === 'element' && have.has(r.from.id)) {
      const miss = lack(r.to.id, false);
      if (miss) put('not-enough-data', key(r.from), r, [miss]);
    }
  }

  const results = [...out.values()].map(x => ({ ...x, because: [...new Set(x.because)].sort(), relations: x.relations.sort(), missing: x.missing.sort((a, b) => a.element < b.element ? -1 : 1) }))
    .sort((a, b) => a.kind === b.kind ? (a.target < b.target ? -1 : 1) : (a.kind < b.kind ? -1 : 1));
  const status = results.some(x => x.kind === 'suggested') ? 'suggested' : results.length ? 'not-enough-data' : 'no-match';
  return { format: FORMAT, demo, status, results, matchedElements: [...have].sort() };
}

function matchSpecs(merged, items, opts = {}) {
  const demo = opts.demo === true;
  const codeToElement = new Map();
  for (const c of merged.concepts || []) for (const x of c.codes) codeToElement.set(`${x.system}|${x.code}`, c.element);
  const have = new Set();
  for (const it of items || []) for (const code of it.concepts || []) if (codeToElement.has(code)) have.add(codeToElement.get(code));
  const bySpec = new Map();
  for (const r of merged.relations || []) {
    if (r.relationType !== 'requires' || r.from.kind !== 'analytics-spec' || r.to.kind !== 'element') continue;
    if (!demo && r.reviewStatus === 'draft') continue;
    if (!bySpec.has(r.from.id)) bySpec.set(r.from.id, { elements: new Set(), relations: [], draft: false });
    const b = bySpec.get(r.from.id);
    b.elements.add(r.to.id); b.relations.push(r.id);
    if (r.reviewStatus === 'draft') b.draft = true;
  }
  const specs = [];
  for (const [spec, b] of bySpec) {
    const all = [...b.elements].sort();
    const matched = all.filter(e => have.has(e)), missing = all.filter(e => !have.has(e));
    if (!matched.length) continue;
    specs.push({ spec, fit: missing.length ? 'partial' : 'complete', matched, missing, relations: b.relations.sort(), draft: b.draft });
  }
  specs.sort((a, b) => a.fit === b.fit ? (a.spec < b.spec ? -1 : 1) : (a.fit === 'complete' ? -1 : 1));
  const status = specs.some(x => x.fit === 'complete') ? 'suits' : specs.length ? 'partly' : 'no-matching-profile';
  return { format: FORMAT, demo, status, specs, matchedElements: [...have].sort() };
}

module.exports = { FORMAT, match, matchSpecs };

if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('assert');
  const fs = require('fs');
  const path = require('path');
  const { mergeSlices, validateSlice, sliceChecksum } = require('./slice');
  const { extractBundle } = require('../fhir/extract');
  const root = path.join(__dirname, '..', '..');
  const slices = [path.join('docs', 'examples', 'slice-fever.json'), path.join('fixtures', 'slices', 'fever-profile.slice.json'), path.join('fixtures', 'slices', 'dm2-htn.slice.json')]
    .map(f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')));
  for (const s of slices) assert.deepStrictEqual(validateSlice(s).errors, [], s.id);
  const merged = mergeSlices(slices);
  assert.deepStrictEqual(merged.conflicts, []);
  const run = (name, demo) => match(merged, extractBundle(JSON.parse(fs.readFileSync(path.join(root, 'fixtures', `${name}.json`), 'utf8'))).items, { demo });
  const sum = r => r.results.map(x => `${x.kind}:${x.target}`);

  // outside demo mode every draft relation is hidden: nothing is said, for any patient
  for (const n of ['pt-dm2-a', 'pt-dm2-missing-a1c', 'pt-dm2htn-c', 'pt-fever-d', 'pt-htn-b', 'pt-empty']) {
    const r = run(n, false);
    assert.deepStrictEqual([r.status, r.results], ['no-match', []], n);
  }
  // demo mode: draft relations used, and every result rests on one so says draft
  const miss = run('pt-dm2-missing-a1c', true);
  assert.strictEqual(miss.status, 'suggested');
  assert.deepStrictEqual(sum(miss), ['not-enough-data:element:dm.type-2-diabetes', 'suggested:element:core.blood-pressure', 'suggested:element:core.body-mass-index', 'suggested:element:dm.hba1c']);
  assert.deepStrictEqual(miss.results[0].missing, [{ element: 'dm.hba1c', reason: 'absent' }]);
  assert.ok(miss.results.every(x => x.draft === true));
  assert.deepStrictEqual(sum(run('pt-dm2-a', true)), ['suggested:element:core.blood-pressure', 'suggested:element:core.body-mass-index']);
  assert.deepStrictEqual(sum(run('pt-dm2-stale-a1c', true)), sum(run('pt-dm2-a', true)));   // recency is not judged here
  assert.deepStrictEqual(sum(run('pt-htn-b', true)), ['suggested:element:core.body-mass-index', 'suggested:element:dm.hba1c']);
  const both = run('pt-dm2htn-c', true);
  assert.deepStrictEqual(sum(both), ['suggested:element:core.body-mass-index']);
  assert.deepStrictEqual(both.results[0].because, ['element:dm.type-2-diabetes', 'element:htn.hypertension']);
  assert.deepStrictEqual(run('pt-empty', true).status, 'no-match');
  // fever: one temperature reading, the chart needs two six hours apart -> not enough data, and it says what is missing
  const fever = run('pt-fever-d', true);
  assert.deepStrictEqual(sum(fever), ['not-enough-data:pathway:fever.six-hourly-chart']);
  assert.deepStrictEqual(fever.results[0].missing, [{ element: 'core.body-temperature', reason: 'too-few-readings', have: 1, need: 2 }]);
  // two readings 5 h apart -> suggested; 8 h apart -> interval too long; undated -> no-date
  const temp = d => d.map(date => ({ concepts: ['http://loinc.org|8310-5'], date }));
  const fv = { concepts: ['http://snomed.info/sct|386661006'], date: '2026-12-06' };
  const at = ds => match(merged, [fv, ...temp(ds)], { demo: true });
  assert.strictEqual(at(['2026-12-07T08:00:00Z', '2026-12-07T13:00:00Z']).results[0].kind, 'suggested');
  assert.deepStrictEqual(at(['2026-12-07T05:00:00Z', '2026-12-07T13:00:00Z']).results[0].missing[0].reason, 'interval-too-long');
  assert.deepStrictEqual(at([null, '2026-12-07T13:00:00Z']).results[0].missing[0].reason, 'no-date');
  // a reviewed relation is used outside demo mode, and carries no draft label
  const rev = JSON.parse(JSON.stringify(slices[2]));
  Object.assign(rev.relations[0], { reviewStatus: 'reviewed', reviewer: 'Test reviewer', evidence: 'Test evidence' });
  rev.checksum = sliceChecksum(rev);
  assert.deepStrictEqual(validateSlice(rev).errors, []);
  const m2 = mergeSlices([slices[0], slices[1], rev]);
  const r2 = match(m2, extractBundle(JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'pt-dm2-missing-a1c.json'), 'utf8'))).items, { demo: false });
  assert.deepStrictEqual(sum(r2), ['suggested:element:dm.hba1c']);
  assert.strictEqual(r2.results[0].draft, false);
  // the same input gives the same answer, and the input is not changed
  const before = JSON.stringify(merged);
  assert.strictEqual(JSON.stringify(run('pt-dm2htn-c', true)), JSON.stringify(run('pt-dm2htn-c', true)));
  assert.strictEqual(JSON.stringify(merged), before);
  // no patient data in the result: only element ids, relation ids, counts
  assert.ok(!/2026|Patient|obs-/.test(JSON.stringify(run('pt-dm2htn-c', true))));
  // matchSpecs: which analytics profiles suit the data (S3.08a)
  {
    const { matchSpecs } = module.exports;
    const specSlices = ['dm2', 'htn', 'dm2-htn'].map(k => JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'slices', `case-profile-${k}.slice.json`), 'utf8')));
    for (const s of specSlices) assert.deepStrictEqual(validateSlice(s).errors, [], s.id);
    const sm = mergeSlices([...specSlices, slices[2]]);
    assert.deepStrictEqual(sm.conflicts, []);
    const sp = (name, demo) => matchSpecs(sm, extractBundle(JSON.parse(fs.readFileSync(path.join(root, 'fixtures', `${name}.json`), 'utf8'))).items, { demo });
    const line = r => r.specs.map(x => `${x.spec}:${x.fit}`);
    assert.deepStrictEqual(line(sp('pt-dm2-a', true)), ['case.profile.dm2:complete', 'case.profile.dm2-htn:partial']);
    assert.deepStrictEqual(sp('pt-dm2-a', true).specs[1].missing, ['core.blood-pressure', 'htn.hypertension']);
    assert.deepStrictEqual(line(sp('pt-dm2htn-c', true)), ['case.profile.dm2:complete', 'case.profile.dm2-htn:complete', 'case.profile.htn:complete']);
    assert.deepStrictEqual(line(sp('pt-htn-b', true)), ['case.profile.htn:complete', 'case.profile.dm2-htn:partial']);
    const m = sp('pt-dm2-missing-a1c', true);
    assert.deepStrictEqual([m.status, line(m)], ['partly', ['case.profile.dm2:partial', 'case.profile.dm2-htn:partial']]);
    assert.deepStrictEqual(m.specs[0].missing, ['dm.hba1c']);
    assert.ok(m.specs.every(x => x.draft === true));
    // fever and empty: no matching profile; outside demo mode drafts are hidden
    for (const n of ['pt-fever-d', 'pt-empty']) assert.deepStrictEqual([sp(n, true).status, sp(n, true).specs], ['no-matching-profile', []], n);
    for (const n of ['pt-dm2-a', 'pt-dm2htn-c', 'pt-htn-b']) assert.deepStrictEqual([sp(n, false).status, sp(n, false).specs], ['no-matching-profile', []], n);
    assert.strictEqual(JSON.stringify(sp('pt-dm2htn-c', true)), JSON.stringify(sp('pt-dm2htn-c', true)));
    assert.ok(!/2026|Patient|obs-/.test(JSON.stringify(sp('pt-dm2htn-c', true))));
  }
  // Cohort disease modules: the same matcher over cohort.module.* slices (S3.09a)
  {
    const { matchSpecs } = module.exports;
    const mods = ['dm2', 'htn', 'dm2-htn'].map(k => JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'slices', `cohort-module-${k}.slice.json`), 'utf8')));
    for (const s of mods) assert.deepStrictEqual(validateSlice(s).errors, [], s.id);
    const both = mergeSlices([...mods, ...['dm2', 'htn', 'dm2-htn'].map(k => JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'slices', `case-profile-${k}.slice.json`), 'utf8'))), slices[2]]);
    assert.deepStrictEqual(both.conflicts, [], 'module and profile slices share elements without conflict');
    const cm = mergeSlices([...mods, slices[2]]);
    assert.deepStrictEqual(cm.conflicts, []);
    const sp = (name, demo) => matchSpecs(cm, extractBundle(JSON.parse(fs.readFileSync(path.join(root, 'fixtures', `${name}.json`), 'utf8'))).items, { demo });
    const line = r => r.specs.map(x => `${x.spec}:${x.fit}`);
    assert.deepStrictEqual(line(sp('pt-dm2-a', true)), ['cohort.module.dm2:complete', 'cohort.module.dm2-htn:partial']);
    assert.deepStrictEqual(line(sp('pt-dm2htn-c', true)), ['cohort.module.dm2:complete', 'cohort.module.dm2-htn:complete', 'cohort.module.htn:complete']);
    assert.deepStrictEqual(line(sp('pt-htn-b', true)), ['cohort.module.htn:complete', 'cohort.module.dm2-htn:partial']);
    for (const n of ['pt-fever-d', 'pt-empty']) assert.deepStrictEqual([sp(n, true).status, sp(n, true).specs], ['no-matching-profile', []], n);
    for (const n of ['pt-dm2-a', 'pt-dm2htn-c', 'pt-htn-b']) assert.strictEqual(sp(n, false).status, 'no-matching-profile', n);
  }
  console.log('matcher selftest passed');
}
