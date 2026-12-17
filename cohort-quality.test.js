// S34.33b: the quality object of a Cohort catalog run. PROTOTYPE. Synthetic data only. Not for clinical use.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const CQ = require('./cohort-quality');

const ids = Array.from({ length: 12 }, (_, i) => 'p' + i);
const log = [];
const pool = { connect: async () => ({ release: () => log.push('release'), query: async (sql, params) => {
  log.push(sql.slice(0, 15));
  if (/SELECT DISTINCT patient_id/.test(sql)) return { rows: ids.map(patient_id => ({ patient_id })) };
  if (!params) return { rows: [] };
  return { rows: ids.slice(0, 11).map(p => ({ resource_type: 'Condition', patient_id: p, json_content: { resourceType: 'Condition', id: 'c' + p, subject: { reference: 'Patient/' + p }, code: { coding: [{ system: 's', code: '1' }] } } })) };
} }) };
const ctx = { with: 'WITH p AS (SELECT 1)', asOf: '2026-01-01' };
const rule = () => ({ types: ['Condition'], eligible: () => 'yes', elements: [{ key: 'dx', label: 'Condition', resource: 'Condition', needs: ['code'], required: true }] });

test('no rule, a rule that says no, and a failure are not-computed', async () => {
  CQ.clearQualityRules();
  assert.equal((await CQ.qualityFor(pool, ctx, 'x')).status, 'not-computed');
  CQ.setQualityRule('x', () => ({ notComputed: 'text mode' }));
  assert.equal((await CQ.qualityFor(pool, ctx, 'x')).reason, 'text mode');
  CQ.setQualityRule('x', () => { throw new Error('boom'); });
  assert.equal((await CQ.qualityFor(pool, ctx, 'x')).status, 'not-computed');
});

test('a rule gives counts, read only, with small cells hidden', async () => {
  CQ.clearQualityRules(); CQ.setQualityRule('x', rule); log.length = 0;
  const q = await CQ.qualityFor(pool, ctx, 'x', { min: 5 });
  assert.equal(q.status, 'computed');
  assert.equal(q.population.eligible, 12);
  assert.equal(q.output.denominator, null, 'hidden with the one excluded patient');
  assert.equal(q.output.coverage, null);
  assert.deepEqual(q.output.excluded.map(x => x.count), [null]);
  assert.equal(q.elements[0].noRecord, null);
  assert.equal(q.elements[0].present, null);
  assert.ok(!('dx.noRecord' in q.refs));
  assert.equal(log[0], 'BEGIN READ ONLY');
  assert.deepEqual(log.slice(-2), ['ROLLBACK', 'release']);
});
