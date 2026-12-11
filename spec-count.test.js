'use strict';
// S7.09c4a: how many patients of a group each analytics spec can feed (ready, partial, missing). PROTOTYPE. Synthetic data only. Not for clinical use.
// Run: node --test spec-count.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { countSpecs, checkItems, checkSpecs, COUNT_FORMAT } = require('./spec-check');
const { extractBundle } = require('./connectome/fhir/extract');
const { loadSpecs } = require('./market-copy/scripts/analytics-spec-reader');

const real = loadSpecs(path.join(__dirname, 'market-copy')).find(s => s.id === 'dm.hba1c-recency');
const D = { demo: true };
const HBA1C = { type: 'Observation', value: 8.1, concepts: ['loinc|4548-4'] }, DM2 = { type: 'Condition', concepts: ['snomed|44054006'] };
const bundleItems = n => extractBundle(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'emr-bundles', `${n}.json`), 'utf8'))).items;
const c = r => r.specs.map(s => [s.id, s.counts.ready, s.counts.partial, s.counts.missing, s.counts.refused]);

test('items give the same answer as the Bundle (checkItems = checkSpecs)', () => {
  const b = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'emr-bundles', 'pt-dm2htn-c.json'), 'utf8'));
  assert.deepStrictEqual(checkItems(bundleItems('pt-dm2htn-c'), D), checkSpecs(b, D));
});

test('counts ready, partial and missing over patients', () => {
  const r = countSpecs([[HBA1C, DM2], [HBA1C, DM2], [HBA1C], [DM2], []], D);
  assert.deepStrictEqual([r.format, r.status, r.patients], [COUNT_FORMAT, 'counted', 5]);
  assert.deepStrictEqual(c(r), [['dm.hba1c-recency', 2, 1, 2, 0]]);
  assert.deepStrictEqual([r.specs[0].draft, r.specs[0].measure.label], [true, 'Days since the last HbA1c']);
});

test('the four S1.05 Bundles as one group: DM2 charts ready, HTN-only and fever missing; without demo nothing draft is used', () => {
  const group = ['pt-dm2-a', 'pt-dm2htn-c', 'pt-htn-b', 'pt-fever-d'].map(bundleItems);
  assert.deepStrictEqual(c(countSpecs(group, D)), [['dm.hba1c-recency', 2, 0, 2, 0]]);
  const n = countSpecs(group);
  assert.deepStrictEqual([n.demo, c(n)], [false, [['dm.hba1c-recency', 0, 0, 4, 0]]]);
});

test('a refused spec counts every patient as refused; another app\'s spec is left out; no specs; no patients', () => {
  const broken = { ...JSON.parse(JSON.stringify(real)), id: 'x.broken' }; delete broken.measure;
  const caseOnly = { ...JSON.parse(JSON.stringify(real)), id: 'x.case-only', apps: ['case'] };
  const r = countSpecs([[HBA1C, DM2], []], { demo: true, specs: [broken, caseOnly, real] });
  assert.deepStrictEqual(c(r), [['dm.hba1c-recency', 1, 0, 1, 0], ['x.broken', 0, 0, 0, 2]]);
  assert.strictEqual(r.specs[1].reason, 'invalid'); assert.ok(r.specs[1].problems.length);
  assert.strictEqual(countSpecs([[HBA1C]], { demo: true, specs: [] }).status, 'no-specs');
  const e = countSpecs([], D);
  assert.deepStrictEqual([e.patients, e.status, c(e)], [0, 'counted', [['dm.hba1c-recency', 0, 0, 0, 0]]]);
});

test('a result without a value is not counted for a quantity measure; the answer holds counts only and the input is unchanged', () => {
  const latest = { ...JSON.parse(JSON.stringify(real)), id: 'dm.hba1c-latest', measure: { kind: 'latest-value', input: 'hba1c', label: 'Latest HbA1c' } };
  const noValue = { type: 'Observation', value: null, concepts: ['loinc|4548-4'] };
  const pts = [[HBA1C, DM2], [noValue, DM2]], before = JSON.stringify(pts);
  assert.deepStrictEqual(c(countSpecs(pts, { demo: true, specs: [latest] })), [['dm.hba1c-latest', 1, 0, 1, 0]]);
  assert.strictEqual(JSON.stringify(pts), before);
  const text = JSON.stringify(countSpecs(pts, D));
  assert.ok(!text.includes('8.1') && !text.includes('4548-4'));
});
