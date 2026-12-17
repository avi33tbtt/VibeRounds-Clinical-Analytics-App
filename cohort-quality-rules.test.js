// S34.33c1: Data Quality rules for the patient-level Cohort analytics. PROTOTYPE. Synthetic data only. Not for clinical use.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const CQ = require('./cohort-quality');
const { RULES, registerQualityRules } = require('./cohort-quality-rules');

const ids = Array.from({ length: 12 }, (_, i) => 'p' + i);
const race = { url: 'http://hl7.org/fhir/us/core/StructureDefinition/us-core-race', extension: [{ url: 'ombCategory', valueCoding: { display: 'Asian' } }] };
const rows = ids.map((p, i) => ({ resource_type: 'Patient', patient_id: p, json_content: { resourceType: 'Patient', id: p, gender: 'female', birthDate: '1980-01-01', extension: i < 6 ? [race] : [] } }));
const pool = { connect: async () => ({ release() {}, query: async (sql, params) => {
  if (/SELECT DISTINCT patient_id/.test(sql)) return { rows: ids.map(patient_id => ({ patient_id })) };
  return { rows: params ? rows : [] };
} }) };
const ctx = { with: 'WITH p AS (SELECT 1)', asOf: '2026-01-01' };

test('P1 rules run and count the grouping fields', async () => {
  registerQualityRules();
  for (const id of ['demographics', 'equity_check', 'region_payer', 'multimorbidity', 'high_utilizers', 'risk_stratification']) {
    const q = await CQ.qualityFor(pool, ctx, id, { mode: 'v2', args: {} });
    assert.equal(q.status, 'computed', id);
    assert.equal(q.population.eligible, 12, id);
  }
  const q = await CQ.qualityFor(pool, ctx, 'equity_check', { mode: 'v2', args: { by: 'race' } });
  assert.deepEqual([q.elements[0].present, q.elements[0].missing, q.output.denominator], [6, 6, 6]);
});

test('text mode and filtered groups are not computed', async () => {
  registerQualityRules();
  for (const [id, mode, args] of [['demographics', 'v1', {}], ['multimorbidity', 'v1', {}], ['demographics', 'v2', { code: '44054006' }]]) {
    assert.equal((await CQ.qualityFor(pool, ctx, id, { mode, args })).status, 'not-computed', id);
  }
  const v4 = await CQ.qualityFor(pool, ctx, 'demographics', { mode: 'v4', args: {} });
  assert.equal(v4.population.eligible, 0, 'no dated encounter');
});

test('P2 rules: eligibility is the condition group', async () => {
  const dx = (code, date) => ({ resourceType: 'Condition', code: { coding: [{ code }] }, onsetDateTime: date });
  const who = (id, args, records, mode = 'v4') => RULES[id]({ mode, asOf: '2026-01-01', args }).eligible({ records });
  const ids2 = ['condition_prevalence', 'comorbidity', 'chronic_candidates', 'treatment_patterns', 'treatment_links', 'medication_sequence', 'checkpoint_timing'];
  for (const id of ids2) assert.ok(RULES[id]({ mode: 'v4', asOf: '2026-01-01', args: {} }).elements.length, id);
  assert.equal(who('condition_prevalence', {}, []), 'yes');
  assert.equal(who('treatment_patterns', { dxcodes: 'X1' }, [dx('X1', '2020-01-01')]), 'yes');
  assert.equal(who('treatment_patterns', { dxcodes: 'X1' }, [dx('X2', '2020-01-01')]), 'no');
  assert.equal(who('chronic_candidates', {}, [dx('X1', '2025-06-01')]), 'no', 'under 2 years of follow-up');
  assert.equal(who('checkpoint_timing', { dxcodes: 'X1' }, [dx('X1', '2025-06-01')]), 'yes');
  assert.equal(who('checkpoint_timing', { dxcodes: 'X1' }, [dx('X1', '2025-12-01')]), 'no', 'window not full');
  registerQualityRules();
  const q = await CQ.qualityFor(pool, ctx, 'condition_prevalence', { mode: 'v2', args: {} });
  assert.equal(q.status, 'computed');
});

test('P5 rules: the unit is the record', async () => {
  const p5 = ['medication_utilization', 'procedure_volume', 'allergy_profile', 'polypharmacy', 'coprescription_candidates', 'learned_terms', 'test_ordering', 'lab_cooccurrence', 'encounter_utilization', 'seasonal_pattern', 'inpatient_trajectory', 'pathway_frequencies'];
  const sub = { reference: 'Patient/p0' };
  const recs = [
    { resourceType: 'MedicationStatement', id: 'm1', status: 'active', subject: sub, medicationCodeableConcept: { coding: [{ system: 's', code: '1' }] }, effectiveDateTime: '2020-01-01' },
    { resourceType: 'MedicationRequest', id: 'm2', status: 'active', subject: sub, medicationCodeableConcept: { text: 'unnamed' } },
    { resourceType: 'Encounter', id: 'e1', status: 'finished', subject: sub, class: { code: 'IMP' }, period: { start: '2020-01-01', end: '2020-01-03' } },
    { resourceType: 'Encounter', id: 'e2', status: 'finished', subject: sub, class: { code: 'AMB' }, period: { start: '2020-02-01' } },
  ].map(j => ({ resource_type: j.resourceType, patient_id: 'p0', json_content: j }));
  const two = { connect: async () => ({ release() {}, query: async (sql, params) => (/SELECT DISTINCT patient_id/.test(sql) ? { rows: [{ patient_id: 'p0' }] } : { rows: params ? recs : [] }) }) };
  registerQualityRules();
  for (const id of p5) assert.equal((await CQ.qualityFor(two, ctx, id, { mode: 'v4', args: {}, min: 1 })).status, 'computed', id);
  const run = (id, args = {}) => CQ.qualityFor(two, ctx, id, { mode: 'v4', args, min: 1 });
  const rx = await run('medication_utilization');
  assert.deepEqual([rx.population.unit, rx.population.eligible, rx.output.denominator], ['record', 2, 1]);
  assert.equal((await run('inpatient_trajectory')).population.eligible, 1);
  assert.equal((await run('seasonal_pattern', { cls: 'AMB' })).population.eligible, 1);
  assert.equal((await run('medication_utilization', { code: '1' })).status, 'not-computed');
});

test('P3 lab rules: eligible = patients with the test, usable = a number', async () => {
  const obs = (patient, id, extra) => ({ resource_type: 'Observation', patient_id: patient, json_content: { resourceType: 'Observation', id, status: 'final', subject: { reference: `Patient/${patient}` }, code: { coding: [{ code: 'L1' }] }, effectiveDateTime: '2020-01-01', ...extra } });
  const recs = [obs('p0', 'o0', { valueQuantity: { value: 7 } }), obs('p1', 'o1', { valueString: 'high' }), obs('p0', 'o3', { effectiveDateTime: '2020-02-01', valueString: '6.5' }), obs('p2', 'o2', { code: { coding: [{ code: 'L2' }] }, valueQuantity: { value: 1 } })];
  const three = { connect: async () => ({ release() {}, query: async (sql, params) => (/SELECT DISTINCT patient_id/.test(sql) ? { rows: ['p0', 'p1', 'p2'].map(patient_id => ({ patient_id })) } : { rows: params ? recs : [] }) }) };
  registerQualityRules();
  const run = (id, args = {}, mode = 'v2') => CQ.qualityFor(three, ctx, id, { mode, args, min: 1 });
  const one = await run('lab_vital_summary', { code: 'L1' });
  assert.deepEqual([one.population.eligible, one.elements[0].present, one.elements[0].missing, one.output.denominator], [2, 1, 1, 1]);
  const all = await run('lab_ranges');
  assert.deepEqual([all.population.eligible, all.output.denominator], [3, 2]);
  assert.equal((await run('lab_vital_summary', {}, 'v1')).status, 'not-computed');
});

test('P3 control and derived rules: condition group, window and eGFR inputs', async () => {
  const T = require('./knowledge').terminology;
  const row = (patient, j) => ({ resource_type: j.resourceType, patient_id: patient, json_content: j });
  const dx = (p, key) => row(p, { resourceType: 'Condition', id: `${p}-${key}`, subject: { reference: `Patient/${p}` }, code: { coding: [{ code: T.CONDITIONS[key].code }] } });
  const obs = (p, id, lab, value, date, unit) => row(p, { resourceType: 'Observation', id, status: 'final', subject: { reference: `Patient/${p}` }, code: { coding: [{ code: T.LABS[lab].code }] }, effectiveDateTime: date, valueQuantity: { value, ...(unit ? { unit } : {}) } });
  const pt = (p, birthDate) => row(p, { resourceType: 'Patient', id: p, gender: 'female', birthDate });
  const recs = [pt('p0', '1960-01-01'), pt('p1', '1960-01-01'), pt('p2', '2015-01-01'),
    dx('p0', 'diabetes'), dx('p1', 'diabetes'), dx('p1', 'hypertension'),
    obs('p0', 'a', 'hba1c', 6.5, '2025-06-01'), obs('p1', 'b', 'hba1c', 8, '2020-01-01'), obs('p1', 'c', 'sbp', 130, '2025-06-01'),
    obs('p0', 'd', 'creatinine', 1, '2025-06-01'), obs('p1', 'e', 'creatinine', 90, '2025-06-01', 'umol/L'), obs('p2', 'f', 'creatinine', 1, '2025-06-01')];
  const three = { connect: async () => ({ release() {}, query: async (sql, params) => (/SELECT DISTINCT patient_id/.test(sql) ? { rows: ['p0', 'p1', 'p2'].map(patient_id => ({ patient_id })) } : { rows: params ? recs : [] }) }) };
  registerQualityRules();
  const run = (id, args = {}, mode = 'v4') => CQ.qualityFor(three, ctx, id, { mode, args, min: 1 });
  const nums = q => [q.status, q.population.eligible, q.output.denominator];
  assert.deepEqual(nums(await run('chronic_control')), ['computed', 2, 1], 'old result is outside the window');
  assert.deepEqual(nums(await run('chronic_control', {}, 'v2')), ['computed', 2, 2], 'V2 reads all results');
  assert.deepEqual(nums(await run('guideline_adherence')), ['computed', 2, 1]);
  assert.deepEqual(nums(await run('derived_values')), ['computed', 2, 1], 'child excluded, umol/L not usable');
  assert.equal((await run('derived_values', {}, 'v2')).status, 'computed');
  for (const [id, args] of [['chronic_control', { measure: 'custom' }], ['guideline_adherence', { loinc: '1-1' }]]) assert.equal((await run(id, args)).status, 'not-computed');
});

test('P4 rules: age, sex and condition decide; unknown is unresolved; no record is not an exclusion', async () => {
  const T = require('./knowledge').terminology;
  const row = (patient, j) => ({ resource_type: j.resourceType, patient_id: patient, json_content: j });
  const pt = (p, extra) => row(p, { resourceType: 'Patient', id: p, ...extra });
  const who = ['p0', 'p1', 'p2', 'p3'];
  const recs = [pt('p0', { gender: 'female', birthDate: '1960-05-05' }), pt('p1', { gender: 'male', birthDate: '1960-05-05' }),
    pt('p2', { gender: 'female' }), pt('p3', { gender: 'female', birthDate: '2022-01-01' }),
    row('p0', { resourceType: 'Procedure', id: 'pr', status: 'completed', subject: { reference: 'Patient/p0' }, code: { coding: [{ code: T.PROCEDURES.mammography.code }] }, performedDateTime: '2025-01-01' }),
    row('p0', { resourceType: 'Immunization', id: 'im', status: 'completed', patient: { reference: 'Patient/p0' }, vaccineCode: { coding: [{ code: '140' }] }, occurrenceDateTime: '2025-10-01' })];
  const db = { connect: async () => ({ release() {}, query: async (sql, params) => (/SELECT DISTINCT patient_id/.test(sql) ? { rows: who.map(patient_id => ({ patient_id })) } : { rows: params ? recs : [] }) }) };
  registerQualityRules();
  const run = (id, args = {}) => CQ.qualityFor(db, ctx, id, { mode: 'v4', args, min: 1 });
  const nums = q => [q.status, q.population.eligible, q.population.unresolved, q.output.denominator, q.elements[0].present];
  assert.deepEqual(nums(await run('preventive_screening')), ['computed', 1, 1, 1, 1]);
  assert.deepEqual(nums(await run('preventive_screening', { screen: 'custom', codes: 'zzz', sex: 'male' })), ['computed', 1, 0, 1, 0]);
  assert.deepEqual(nums(await run('vaccination_coverage', { vaccine: 'influenza' })), ['computed', 3, 1, 3, 1]);
  assert.equal((await run('vaccination_coverage', { vaccine: 'tdap' })).population.eligible, 2);
  assert.equal((await run('vaccination_coverage', { vaccine: 'custom' })).status, 'not-computed');
});

test('P6 rules: index rule of the analytic (readmission, adherence)', async () => {
  const row = (patient, j) => ({ resource_type: j.resourceType, patient_id: patient, json_content: j });
  const fill = (p, id, date) => row(p, { resourceType: 'MedicationStatement', id, status: 'active', subject: { reference: `Patient/${p}` }, medicationCodeableConcept: { coding: [{ code: '861007' }] }, ...(date ? { effectiveDateTime: date } : {}) });
  const who = ['p0', 'p1', 'p2', 'p3'];
  const recs = [...who.map(p => row(p, { resourceType: 'Patient', id: p, gender: 'female', birthDate: '1950-01-01' })),
    fill('p0', 'a', '2025-01-01'), fill('p1', 'b', '2025-12-20'), fill('p2', 'c'),
    row('p3', { resourceType: 'Encounter', id: 'e', status: 'finished', subject: { reference: 'Patient/p3' }, class: { code: 'IMP' }, period: { start: '2025-01-01', end: '2025-01-05' } })];
  const db = { connect: async () => ({ release() {}, query: async (sql, params) => (/SELECT DISTINCT patient_id/.test(sql) ? { rows: who.map(patient_id => ({ patient_id })) } : { rows: params ? recs : [] }) }) };
  registerQualityRules();
  const run = (id, args = {}) => CQ.qualityFor(db, ctx, id, { mode: 'v4', args, min: 1 });
  const adh = await run('medication_adherence');
  assert.deepEqual([adh.population.eligible, adh.elements[0].present, adh.elements[0].missing, adh.output.denominator], [2, 1, 1, 1]);
  const re = await run('readmission_drivers');
  assert.deepEqual([re.population.eligible, re.output.denominator], [1, 1]);
  assert.equal((await run('medication_adherence', { drug: 'nope' })).status, 'not-computed');
});

test('P6 rules: studies and survival use the index date and follow-up', async () => {
  const row = (patient, j) => ({ resource_type: j.resourceType, patient_id: patient, json_content: j });
  const dx = (p, date) => row(p, { resourceType: 'Condition', id: `c-${p}`, subject: { reference: `Patient/${p}` }, code: { coding: [{ code: 'X1' }] }, ...(date ? { onsetDateTime: date } : {}) });
  const who = ['p0', 'p1', 'p2', 'p3'];
  const recs = [row('p3', { resourceType: 'Patient', id: 'p3', deceasedDateTime: '2019-01-01' }),
    dx('p0', '2020-01-01'), dx('p1', '2025-10-01'), dx('p2'), dx('p3', '2020-01-01'),
    row('p3', { resourceType: 'MedicationStatement', id: 'm', status: 'active', subject: { reference: 'Patient/p3' }, medicationCodeableConcept: { coding: [{ code: '861007' }] }, effectiveDateTime: '2019-06-01' })];
  const db = { connect: async () => ({ release() {}, query: async (sql, params) => (/SELECT DISTINCT patient_id/.test(sql) ? { rows: who.map(patient_id => ({ patient_id })) } : { rows: params ? recs : [] }) }) };
  registerQualityRules();
  const run = (id, args = {}) => CQ.qualityFor(db, ctx, id, { mode: 'v4', args: { dxcodes: 'X1', ...args }, min: 1 });
  const nums = q => [q.status, q.population.eligible, q.elements[0].missing, q.output.denominator];
  for (const id of ['pico_study', 'peco_study']) assert.deepEqual(nums(await run(id)), ['computed', 2, 1, 1], id);
  assert.deepEqual(nums(await run('kaplan_meier')), ['computed', 3, 1, 2]);
  assert.equal((await run('kaplan_meier', { event: 'readmission' })).population.eligible, 1, 'only the undated one is left to resolve');
});

test('P7 coverage rules: the unit is the record, payer and start date needed', async () => {
  const cov = (id, extra) => ({ resource_type: 'Coverage', patient_id: 'p0', json_content: { resourceType: 'Coverage', id, status: 'active', ...extra } });
  const recs = [cov('a', { payer: 'private', start: '2020-01-01' }), cov('b', { payer: 'public', start: '2019-01-01', end: '2019-12-31' }), cov('c', { start: '2020-01-01' }), cov('d', { payer: 'x', status: 'draft' }),
    { resource_type: 'Encounter', patient_id: 'p0', json_content: { resourceType: 'Encounter', id: 'e', status: 'finished', subject: { reference: 'Patient/p0' }, class: { code: 'IMP' }, period: { start: '2025-01-01', end: '2025-01-04' } } }];
  let sql = '';
  const db = { connect: async () => ({ release() {}, query: async (q, params) => { if (/SELECT DISTINCT patient_id/.test(q)) return { rows: [{ patient_id: 'p0' }] }; if (params) sql = q; return { rows: params ? recs : [] }; } }) };
  registerQualityRules();
  const run = (id, mode = 'v4') => CQ.qualityFor(db, ctx, id, { mode, args: {}, min: 1 });
  const nums = q => [q.status, q.population.eligible, q.output.denominator];
  assert.deepEqual(nums(await run('payer_mix', 'v2')), ['computed', 3, 2]);
  assert.match(sql, /FROM cv WHERE patient_id/);
  assert.deepEqual(nums(await run('payer_mix')), ['computed', 2, 1]);
  assert.deepEqual(nums(await run('utilization_by_payer')), ['computed', 2, 1]);
  assert.deepEqual(nums(await run('coverage_continuity')), ['computed', 3, 2]);
  assert.deepEqual(nums(await run('readmission_by_payer')), ['computed', 4, 3]);
});
