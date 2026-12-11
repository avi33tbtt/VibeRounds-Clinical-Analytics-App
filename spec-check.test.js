'use strict';
// S7.09c2: which analytics specs a case file can feed in the Cohort app. PROTOTYPE. Synthetic data only. Not for clinical use.
const test = require('node:test');
const assert = require('node:assert');
const { checkSpecs, FORMAT } = require('./spec-check');
const { loadSpecs } = require('./market-copy/scripts/analytics-spec-reader');

const LOINC = 'http://loinc.org', SNOMED = 'http://snomed.info/sct';
const cc = (s, c) => ({ coding: [{ system: s, code: c }] });
const bundle = (...res) => ({ resourceType: 'Bundle', entry: [{ resource: { resourceType: 'Patient', id: 'p1', name: [{ family: 'Synthetic Person' }] } }, ...res.map(resource => ({ resource: { subject: { reference: 'Patient/p1' }, ...resource } }))] });
const hba1c = (value = 8.1) => ({ resourceType: 'Observation', id: 'o1', status: 'final', code: cc(LOINC, '4548-4'), effectiveDateTime: '2026-11-01', ...(value === null ? {} : { valueQuantity: { value, unit: '%' } }) });
const dm2 = { resourceType: 'Condition', id: 'c1', code: cc(SNOMED, '44054006'), onsetDateTime: '2020-01-01' };
const real = loadSpecs(require('path').join(__dirname, 'market-copy')).find(s => s.id === 'dm.hba1c-recency');
const state = (b, o) => checkSpecs(b, o).specs.map(s => [s.id, s.state]);

test('HbA1c with diabetes is ready, HbA1c alone partial, diabetes alone or nothing missing', () => {
  assert.deepStrictEqual(state(bundle(hba1c(), dm2), { demo: true }), [['dm.hba1c-recency', 'ready']]);
  assert.deepStrictEqual(state(bundle(hba1c()), { demo: true }), [['dm.hba1c-recency', 'partial']]);
  assert.deepStrictEqual(state(bundle(dm2), { demo: true }), [['dm.hba1c-recency', 'missing']]);
  assert.deepStrictEqual(state(bundle(), { demo: true }), [['dm.hba1c-recency', 'missing']]);
});

test('the answer names the measure, each input and its state, labels draft, and counts', () => {
  const r = checkSpecs(bundle(hba1c()), { demo: true });
  assert.strictEqual(r.format, FORMAT);
  const s = r.specs[0];
  assert.deepStrictEqual([s.name, s.draft, s.measure], ['Days since the last HbA1c (draft)', true, { kind: 'days-since-last', label: 'Days since the last HbA1c' }]);
  assert.deepStrictEqual(s.inputs.map(i => [i.id, i.role, i.element, i.state, i.via]), [['hba1c', 'measure', 'dm.hba1c', 'available', 'anchor'], ['diabetes', 'group-by', 'dm.type-2-diabetes', 'missing', undefined]]);
  assert.deepStrictEqual([r.status, r.counts], ['checked', { ready: 0, partial: 1, missing: 0, refused: 0 }]);
});

test('without demo nothing draft is used, so today everything is missing', () => {
  assert.deepStrictEqual(state(bundle(hba1c(), dm2)), [['dm.hba1c-recency', 'missing']]);
  assert.strictEqual(checkSpecs(bundle(hba1c(), dm2)).demo, false);
});

test('a quantity measure needs a value: a result without one is not counted; days-since-last counts the record', () => {
  const latest = { ...JSON.parse(JSON.stringify(real)), id: 'dm.hba1c-latest', measure: { kind: 'latest-value', input: 'hba1c', label: 'Latest HbA1c' } };
  assert.deepStrictEqual(state(bundle(hba1c(null), dm2), { demo: true, specs: [latest] }), [['dm.hba1c-latest', 'missing']]);
  assert.deepStrictEqual(state(bundle(hba1c(7.2), dm2), { demo: true, specs: [latest] }), [['dm.hba1c-latest', 'ready']]);
  assert.deepStrictEqual(state(bundle(hba1c(null), dm2), { demo: true }), [['dm.hba1c-recency', 'ready']]);
});

test('a spec for another app is left out, a broken one is refused with its reason, order is ready first', () => {
  const caseOnly = { ...JSON.parse(JSON.stringify(real)), id: 'x.case-only', apps: ['case'] };
  const broken = { ...JSON.parse(JSON.stringify(real)), id: 'x.broken' }; delete broken.measure;
  const missingFirst = { ...JSON.parse(JSON.stringify(real)), id: 'a.first', dependencies: [{ kind: 'element', id: 'dm.hba1c', version: '0.1.0' }, { kind: 'element', id: 'dm.type-2-diabetes', version: '0.1.0' }] };
  const r = checkSpecs(bundle(hba1c(), dm2), { demo: true, specs: [broken, caseOnly, missingFirst, real] });
  assert.deepStrictEqual(r.specs.map(s => [s.id, s.state]), [['a.first', 'ready'], ['dm.hba1c-recency', 'ready'], ['x.broken', 'refused']]);
  assert.strictEqual(r.specs[2].reason, 'invalid'); assert.ok(r.specs[2].problems.length);
  assert.deepStrictEqual(checkSpecs(bundle(), { demo: true, specs: [] }).status, 'no-specs');
});

test('one patient only; a bad Bundle is refused with a code; nothing from the file is copied into the answer', () => {
  assert.throws(() => checkSpecs({ resourceType: 'Patient' }), e => e.code === 'not-a-bundle');
  const two = bundle(hba1c()); two.entry.push({ resource: { resourceType: 'Patient', id: 'p2' } });
  assert.throws(() => checkSpecs(two), e => e.code === 'many-patients');
  const text = JSON.stringify(checkSpecs(bundle(hba1c(), dm2), { demo: true }));
  assert.ok(!text.includes('Synthetic Person') && !text.includes('p1') && !text.includes('2026-11-01') && !text.includes('8.1'));
});

test('the four S1.05 EMR Bundles: DM2 charts are ready, HTN-only and fever are missing', () => {
  const fs = require('fs'), p = require('path');
  const b = n => JSON.parse(fs.readFileSync(p.join(__dirname, 'fixtures', 'emr-bundles', `${n}.json`), 'utf8'));
  const got = n => checkSpecs(b(n), { demo: true }).specs.map(s => `${s.id}:${s.state}`).join();
  assert.deepStrictEqual(['pt-dm2-a', 'pt-dm2htn-c', 'pt-htn-b', 'pt-fever-d'].map(got),
    ['dm.hba1c-recency:ready', 'dm.hba1c-recency:ready', 'dm.hba1c-recency:missing', 'dm.hba1c-recency:missing']);
});
