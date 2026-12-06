'use strict';
// Reference ranges, MAIN app:  node --test lab-ranges.test.js
// Covers: priority order, sex/age choice, /api/overrides with unit/sex/age, and the lab SQL. The SQL is run against a real database only when
// TEST_DATABASE_URL is set (a throwaway database; the test creates temporary tables); otherwise that part is skipped.
const test = require('node:test'), assert = require('assert');
const LR = require('./lab-ranges'), A = require('./analytics'), ev = require('./evidence');

const rv = [{ code: '718-7', unit: 'g/dL', low: 11, high: 12.5, sex: 'F', ageMin: 18 }];
const base = { code: '718-7', unit: 'g/dL', reviewer: rv, useDemo: true };

test('priority: reviewer, source range, source flag, demo default, no range', () => {
  assert.strictEqual(LR.resolveRange({ ...base, sex: 'F', ageYears: 30, sourceLow: 1, sourceHigh: 2, sourceFlag: 'H' }).source, 'reviewer');
  assert.strictEqual(LR.resolveRange({ ...base, sex: 'M', ageYears: 30, sourceLow: 1, sourceHigh: 2, sourceFlag: 'H' }).source, 'source range');
  assert.strictEqual(LR.resolveRange({ ...base, sex: 'M', ageYears: 30, sourceFlag: 'H' }).source, 'source flag');
  assert.strictEqual(LR.resolveRange({ ...base, sex: 'M', ageYears: 30 }).source, 'demo default');
  assert.strictEqual(LR.resolveRange({ ...base, sex: 'M', ageYears: 30, useDemo: false }).source, 'no range');
  assert.strictEqual(LR.resolveRange({ code: '999-9', unit: 'x', ageYears: 5 }).source, 'no range');
});

test('sex and age: most specific range wins, unknown sex or age uses the general one', () => {
  const m = LR.resolveRange({ code: '718-7', unit: 'g/dL', sex: 'M', ageYears: 40 }), f = LR.resolveRange({ code: '718-7', unit: 'g/dL', sex: 'F', ageYears: 40 });
  assert.deepStrictEqual([m.low, m.high, LR.describe(m)], [13.5, 17.5, 'men 18+']); assert.deepStrictEqual([f.low, f.high, LR.describe(f)], [12, 15.5, 'women 18+']);
  for (const x of [{ sex: null, ageYears: 40 }, { sex: 'F', ageYears: null }, { sex: 'F', ageYears: 10 }]) { const r = LR.resolveRange({ code: '718-7', unit: 'g/dL', ...x }); assert.deepStrictEqual([r.low, r.high, LR.describe(r)], [12, 17.5, 'everyone'], JSON.stringify(x)); }
  assert.strictEqual(LR.judge(13, f), 'normal'); assert.strictEqual(LR.judge(13, m), 'low'); assert.strictEqual(LR.judge(15.5, f), 'normal', 'a value equal to a limit is normal');
});

test('a result is never compared with a range in another unit', () => {
  const r = LR.resolveRange({ code: '2339-0', unit: 'mmol/L', sex: 'F', ageYears: 30 });
  assert.strictEqual(r.source, 'no range'); assert.strictEqual(r.unitMismatch, true); assert.strictEqual(LR.judge(5.5, r, 'mmol/L'), 'not judged');
});

test('/api/overrides: unit, sex and age are stored in key2 and validated', () => {
  const clean = ev.overrides.clean, ok = clean({ kind: 'lab_limit', decision: 'edited', key: '718-7', unit: 'g/dL', sex: 'F', age_min: 18, abnormal_low: 12, abnormal_high: 15.5, reviewed_by: 'x' });
  assert.strictEqual(ok.key2, 'g/dL|F|18-');
  assert.strictEqual(clean({ kind: 'lab_limit', decision: 'edited', key: '4548-4', abnormal_high: 6.5, reviewed_by: 'x' }).key2, '', 'old limits without a unit still work');
  for (const bad of [{ sex: 'F' }, { unit: 'g/dL', sex: 'X' }, { unit: 'g/dL', age_min: 60, age_max: 18 }, { unit: 'g/dL', key2: 'u|F' }, { unit: 'bad unit;' }]) {
    assert.throws(() => clean({ kind: 'lab_limit', decision: 'edited', key: '718-7', abnormal_low: 1, reviewed_by: 'x', ...bad }), e => e.status === 400, JSON.stringify(bad));
  }
  const L = A.labLimitList([{ kind: 'lab_limit', decision: 'edited', key: '718-7', key2: 'g/dL|F|18-', abnormal_low: 12, abnormal_high: 15.5 }, { kind: 'lab_limit', decision: 'edited', key: '718-7', key2: '', abnormal_low: 12, abnormal_high: 17.5 }]);
  assert.strictEqual(L.length, 2); assert.deepStrictEqual(L.map(x => x.sex).sort(), ['F', null]);
});

test('lab SQL: sex and age matched per result, values are parameters, birth date never selected, demo can be off', () => {
  const q = new A.Q(), sql = A.EXT.labFlagCtes(q, { labLimits: A.labLimitList([{ kind: 'lab_limit', decision: 'edited', key: '718-7', key2: 'g/dL|F|18-', abnormal_low: 12, abnormal_high: 15.5 }]) });
  assert.ok(/LEFT JOIN LATERAL/.test(sql) && /r\.sex = x\.sex/.test(sql) && /x\.age >= r\.amin/.test(sql));
  assert.ok(q.params.includes('F') && q.params.includes('718-7') && !/718-7/.test(sql));
  assert.ok(!/pp\.birth_date AS/.test(sql), 'only the age leaves the query');
  const off = new A.Q(); A.EXT.labFlagCtes(off, { labLimits: [], labDemo: false }); assert.ok(!off.params.includes('4548-4'));
});

test('lab SQL on a real database (needs TEST_DATABASE_URL)', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const { Client } = require('pg'), c = new Client({ connectionString: process.env.TEST_DATABASE_URL }); await c.connect();
  try {
    const run = async labCtx => { const q = new A.Q(); const r = await c.query(`WITH ref AS (SELECT DATE '2026-01-01' AS d), p AS (SELECT * FROM pg_temp.tp), ob AS (SELECT * FROM pg_temp.tob), ${A.EXT.labFlagCtes(q, labCtx)}
      SELECT patient_id, src, abn, applies_to FROM lf ORDER BY patient_id`, q.params); return r.rows; };
    await c.query(`CREATE TEMP TABLE tp(patient_id int, gender text, birth_date date, pj jsonb); CREATE TEMP TABLE tob(patient_id int, code text, unit text, value numeric, effective_date timestamp, j jsonb);
      INSERT INTO tp VALUES (1,'female','1990-01-01','{}'),(2,'male','1990-01-01','{}'),(3,NULL,'1990-01-01','{}'),(4,'female','2020-01-01','{}');
      INSERT INTO tob SELECT i,'718-7','g/dL',13,'2025-06-01','{}' FROM generate_series(1,4) i`);
    const r = await run({ labLimits: [] });
    assert.deepStrictEqual(r.map(x => [x.src, x.abn, x.applies_to]), [['demo default', false, 'women 18+'], ['demo default', true, 'men 18+'], ['demo default', false, 'everyone'], ['demo default', false, 'everyone']]);
    const r2 = await run({ labLimits: A.labLimitList([{ kind: 'lab_limit', decision: 'edited', key: '718-7', key2: 'g/dL|F|18-', abnormal_low: 11, abnormal_high: 12.5 }]) });
    assert.deepStrictEqual([r2[0].src, r2[0].abn, r2[1].src], ['reviewer limit', true, 'demo default']);
    assert.ok((await run({ labLimits: [], labDemo: false })).every(x => x.src === 'none'));
  } finally { await c.end(); }
});
