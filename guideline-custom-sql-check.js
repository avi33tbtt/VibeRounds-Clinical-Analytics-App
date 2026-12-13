/*
 * guideline-custom-sql-check.js - OPTIONAL real-Postgres check of "your own measure" in Guideline adherence (tracker task U3). Not part of `npm test`.
 *   npm install --no-save @electric-sql/pglite
 *   node guideline-custom-sql-check.js
 * Plants 12 diabetes patients with HbA1c results (some old, some in another unit, some none), then checks that the custom row built from the
 * built-in diabetes measure's own code, goal and poor threshold gives the same numbers as the built-in row, that the built-in rows are
 * unchanged when no custom measure is given, and that an unknown code says "No results for this code". Synthetic data only.
 */
'use strict';
process.env.PATHWAY_MIN_CELL = '1';
const assert = require('assert');
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('guideline-custom-sql-check.js skipped: run  npm install --no-save @electric-sql/pglite'); process.exit(0); }
const A = require('./analytics'), { Q, CATALOG } = A, T = require('./knowledge').terminology;
const AS_OF = '2025-01-01', cm = T.CONTROL_MEASURES.diabetes_hba1c, DM = T.CONDITIONS[cm.condition].code, LAB = T.LABS[cm.lab].code;
const view = `WITH p AS (SELECT patient_id, gender, birth_date, '{}'::jsonb AS pj FROM t_p),
  dx AS (SELECT patient_id, code, 'x'::text AS code_system, onset_date, j FROM t_dx),
  ob AS (SELECT patient_id, code, 'x'::text AS code_system, value, unit, effective_date, j FROM t_ob),
  ref AS (SELECT DATE '${AS_OF}' AS d)`;
(async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE t_p (patient_id text, gender text, birth_date date); CREATE TABLE t_dx (patient_id text, code text, onset_date date, j jsonb);
    CREATE TABLE t_ob (patient_id text, code text, value numeric, unit text, effective_date date, j jsonb);`);
  const good = cm.goalBelow - 1, bad = cm.goalBelow + 1, poor = cm.poorAtOrAbove + 1;
  // p1-p3 at goal (latest in 2024), p4-p5 not at goal, p6 poor, p7 tested only in 2023 (gap), p8-p9 never tested, p10 old at goal then recent poor,
  // p11 only a result in another unit (mmol/mol, ignored by the custom row), p12 at goal in %.
  const plan = { p1: [['2024-06-01', good]], p2: [['2024-03-01', good]], p3: [['2024-11-01', good]], p4: [['2024-05-01', bad]], p5: [['2024-08-01', bad]], p6: [['2024-09-01', poor]],
    p7: [['2023-01-01', good]], p8: [], p9: [], p10: [['2023-06-01', good], ['2024-10-01', poor]], p11: [['2024-10-01', 53, 'mmol/mol']], p12: [['2024-12-01', good]] };
  for (const [p, rs] of Object.entries(plan)) {
    await db.query(`INSERT INTO t_p VALUES ($1,'female','1960-01-01')`, [p]); await db.query(`INSERT INTO t_dx VALUES ($1,$2,'2020-01-01','{}')`, [p, DM]);
    for (const [d, v, u] of rs) await db.query(`INSERT INTO t_ob VALUES ($1,$2,$3,$4,$5,'{}')`, [p, LAB, v, u || '%', d]);
  }
  const run = async args => { const out = {}; for (const s of CATALOG.find(x => x.id === 'guideline_adherence').v4(args, { with: view })) { const q = new Q(); out[s.name] = (await db.query(s.sql(q), q.params)).rows; } return out; };
  const base = await run({}); assert.deepStrictEqual(Object.keys(base), ['measures'], 'no custom measure = built-in section only');
  const b = base.measures.find(r => r.measure === cm.label);
  assert.ok(b && b.patients_with_condition === 12, 'built-in diabetes row found');
  const cu = await run({ loinc: LAB, unit: '%', op: 'lt', goal: cm.goalBelow, poor: cm.poorAtOrAbove, condition: cm.condition });
  assert.deepStrictEqual(cu.measures, base.measures, 'built-in section unchanged by a custom measure');
  const c = cu.custom[0];
  for (const k of ['patients_with_condition', 'tested_last_12m', 'at_goal', 'pct_at_goal', 'pct_not_at_goal', 'pct_not_tested_gap', 'pct_poor_control']) {
    // p11 has a result only in another unit: the built-in row counts it as tested, the custom row (one unit) does not; every other number matches.
    if (k === 'tested_last_12m') assert.strictEqual(c[k], b[k] - 1, k); else if (k.startsWith('pct_') && k !== 'pct_at_goal') continue; else assert.strictEqual(c[k], b[k], k);
  }
  assert.strictEqual(cu.check[0].results_excluded_unit_mismatch, 1);
  // with p11 removed the two rows agree on every column
  await db.query(`DELETE FROM t_ob WHERE patient_id = 'p11'`);
  const b2 = (await run({})).measures.find(r => r.measure === cm.label), c2 = (await run({ test: `${LAB}|%`, op: 'lt', goal: cm.goalBelow, poor: cm.poorAtOrAbove, condition: DM })).custom[0];
  for (const k of ['patients_with_condition', 'tested_last_12m', 'at_goal', 'pct_at_goal', 'pct_not_at_goal', 'pct_not_tested_gap', 'pct_poor_control']) assert.strictEqual(c2[k], b2[k], 'after removing p11: ' + k);
  assert.ok(c2.tested_last_12m > 0 && c2.pct_not_tested_gap > 0, 'the comparison is not empty');
  // another goal shape: "between" and "at least"
  const bt = (await run({ loinc: LAB, unit: '%', op: 'between', goal: good - 0.5, goal2: good + 0.5 })).custom[0]; assert.ok(bt.at_goal >= 1);
  // unknown code: says so, never falls back
  const un = await run({ loinc: '0000-0', unit: '%', goal: 7 }); assert.strictEqual(un.check[0].note, 'No results for this code'); assert.strictEqual(un.custom.length, 0);
  // bad input
  for (const bad of [{ loinc: LAB, goal: 7 }, { loinc: LAB, unit: '%' }, { loinc: "1'; DROP", unit: '%', goal: 7 }, { loinc: LAB, unit: '%', goal: 7, op: 'zz' }]) assert.throws(() => CATALOG.find(x => x.id === 'guideline_adherence').v4(bad, { with: view }), e => e.status === 400, JSON.stringify(bad));
  console.log('guideline-custom-sql-check OK'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
