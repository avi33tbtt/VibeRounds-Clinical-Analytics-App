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
