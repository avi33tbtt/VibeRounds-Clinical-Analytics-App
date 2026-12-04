/*
 * disease-sql-check.js - OPTIONAL real-Postgres check of the SQL that disease-module.js builds (task D1).
 * Not part of `npm test` and not a dependency: it uses PGlite (Postgres compiled to WASM, in memory, nothing to set up).
 *
 *   npm install --no-save @electric-sql/pglite
 *   node disease-sql-check.js
 *
 * It creates tiny stand-ins for the scoped views (p, dx, ob, rx, pr, en, al, im and ref), plants 6 type 2 diabetes
 * and 4 hypertension patients (2 have both) whose right answers are known, registers the disease analytics with a
 * fake `def`, runs their SQL for V2 (v3 function, no dates) and V4 (dates, cut at the as-of date) and compares counts.
 * Each later task (C1 to C8) adds one check at the marked place near the end.
 */
'use strict';
const assert = require('assert');
const { PGlite } = require('@electric-sql/pglite');
const dm = require('./disease-module');

const AS_OF = '2024-12-31';
const WITH = `WITH p AS (SELECT patient_id, gender, birth_date, '{}'::jsonb AS pj FROM t_p),
  dx AS (SELECT patient_id, code, code_system, onset_date, j FROM t_dx),
  ob AS (SELECT patient_id, code, code_system, value, unit, effective_date, j FROM t_ob),
  rx AS (SELECT patient_id, code, prescribed_date, j FROM t_rx),
  pr AS (SELECT patient_id, code, performed_date, j FROM t_pr),
  en AS (SELECT patient_id, cls, start_date, end_date, j FROM t_en),
  al AS (SELECT patient_id, substance, reaction, severity, j FROM t_al),
  im AS (SELECT patient_id, code, occurrence_date, j FROM t_im),
  ref AS (SELECT DATE '${AS_OF}' AS d)`;

class Q { constructor() { this.params = []; } add(v, cast) { this.params.push(v); return `$${this.params.length}${cast ? '::' + cast : ''}`; } }
const S = (name, title, sql, drill) => (drill ? { name, title, sql, drill } : { name, title, sql });

async function main() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE t_p (patient_id text, gender text, birth_date date);
    CREATE TABLE t_dx (patient_id text, code text, code_system text, onset_date date, j jsonb);
    CREATE TABLE t_ob (patient_id text, code text, code_system text, value numeric, unit text, effective_date date, j jsonb);
    CREATE TABLE t_rx (patient_id text, code text, prescribed_date date, j jsonb);
    CREATE TABLE t_pr (patient_id text, code text, performed_date date, j jsonb);
    CREATE TABLE t_en (patient_id text, cls text, start_date date, end_date date, j jsonb);
    CREATE TABLE t_al (patient_id text, substance text, reaction text, severity text, j jsonb);
    CREATE TABLE t_im (patient_id text, code text, occurrence_date date, j jsonb);`);
  const q = (sql, params) => db.query(sql, params);
  const patient = (id, gender, birth) => q('INSERT INTO t_p VALUES ($1,$2,$3::date)', [id, gender, birth]);
  const dx = (id, code, date) => q('INSERT INTO t_dx VALUES ($1,$2,$3,$4::date,$5::jsonb)', [id, code, 'x', date, '{}']);
  const lab = (id, code, value, date) => q('INSERT INTO t_ob VALUES ($1,$2,$3,$4::numeric,$5,$6::date,$7::jsonb)', [id, code, 'x', value, 'u', date, '{}']);
  const rx = (id, code, date) => q('INSERT INTO t_rx VALUES ($1,$2,$3::date,$4::jsonb)', [id, code, date, '{}']);
  let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };

  // ---- planted patients (known answers). Codes: SNOMED 44054006 / ICD10 E11* = type 2 diabetes; SNOMED 38341003 / ICD10 I10 to I16 = hypertension.
  // 6 DM2: d1..d6.  4 HTN: h1, h2, d5, d6.  Both: d5, d6.  Decoys: x1 (type 1 diabetes E10), x2 (angina I20), x3 (lab only).
  for (const [id, g, b] of [['d1', 'F', '1950-01-01'], ['d2', 'M', '1960-01-01'], ['d3', 'F', '1970-01-01'], ['d4', 'M', '1945-01-01'], ['d5', 'F', '1955-01-01'], ['d6', 'M', '1965-01-01'],
    ['h1', 'F', '1958-01-01'], ['h2', 'M', '1962-01-01'], ['x1', 'F', '1990-01-01'], ['x2', 'M', '1952-01-01'], ['x3', 'F', '1980-01-01']]) await patient(id, g, b);
  await dx('d1', '44054006', '2018-03-01');   // SNOMED, dated
  await dx('d2', 'E11.9', '2020-05-10');      // ICD10 prefix E11, dated
  await dx('d3', 'E11.65', '2025-06-01');     // after the as-of date: counted in V2, not in V4
  await dx('d4', '44054006', null);           // no onset date: counted in V2, not in V4
  await dx('d5', '44054006', '2015-01-01'); await dx('d5', 'I10', '2016-02-02');       // both, HTN by ICD10
  await dx('d6', 'E11.2', '2022-08-08'); await dx('d6', '38341003', '2023-09-09');     // both, HTN by SNOMED
  await dx('h1', 'I10', '2019-01-01');        // HTN only, dated
  await dx('h2', 'I12.9', '2025-02-02');      // HTN only, after the as-of date: V2 only
  await dx('x1', 'E10.9', '2019-01-01');      // type 1: not in the dm2 cohort
  await dx('x2', 'I20.0', '2019-01-01');      // angina: not in the htn cohort
  await lab('x3', '4548-4', 9.9, '2024-01-01');   // a lab but no diagnosis: not in any cohort
  // labs and drugs for the shared SQL blocks
  await lab('d1', '4548-4', 7.5, '2024-03-01'); await lab('d1', '4548-4', 6.8, '2024-09-01');
  await lab('d2', '4548-4', 8.2, '2024-02-02'); await lab('d2', '4548-4', 9.1, '2025-03-01');   // the 2025 result is after the as-of date
  await rx('d1', '861007', '2019-01-01'); await rx('d1', '861007', '2024-10-01');               // metformin, two records
  await rx('d3', '861007', '2025-02-02');                                                       // after the as-of date
  await rx('x3', '861007', '2024-01-01');                                                       // not in the cohort

  // ---- register the real analytics into a fake catalog, then run sections ----
  const profiles = dm.loadProfiles();
  const catalog = [];
  const ids = dm.register({ def: (a) => catalog.push(a), S }, profiles);
  const get = (id) => { const a = catalog.find((x) => x.id === id); assert.ok(a, 'analytic ' + id + ' is not registered (have: ' + ids.join(', ') + ')'); return a; };
  const ctx = { with: WITH };
  // mode 'v2' uses the v3 function (coded, no dates); 'v4' uses the v4 function. Returns { sectionName: rows }.
  async function runAnalytic(id, mode) {
    const a = get(id), out = {};
    for (const s of a[mode === 'v4' ? 'v4' : 'v3']({}, ctx)) { const qq = new Q(); const sql = s.sql(qq); out[s.name] = (await q(sql, qq.params)).rows; }
    return out;
  }
  // a block of shared SQL on its own: dm.cohortCte plus extra CTE text, then a final select
  async function runBlocks(profile, mode, build, select) {
    const qq = new Q();
    const sql = `${WITH}, ${dm.cohortCte(profile, mode, qq)}, ${build(qq)} ${select}`;
    return (await q(sql, qq.params)).rows;
  }

  // ---- D1 first check: the _overview denominator ----
  let r = await runAnalytic('dm2_overview', 'v2');
  assert.strictEqual(r.denominator[0].patients, 6); ok('dm2_overview V2: 6 patients (SNOMED and ICD10 prefix, undated and later-dated included, type 1 and lab-only left out)');
  r = await runAnalytic('dm2_overview', 'v4');
  assert.strictEqual(r.denominator[0].patients, 4);
  assert.strictEqual(r.denominator[0].first_index_date, '2015-01-01'); assert.strictEqual(r.denominator[0].last_index_date, '2022-08-08');
  ok('dm2_overview V4: 4 patients (undated d4 and after-as-of d3 left out), index dates 2015-01-01 to 2022-08-08');
  r = await runAnalytic('htn_overview', 'v2');
  assert.strictEqual(r.denominator[0].patients, 4); ok('htn_overview V2: 4 patients (h1, h2, d5, d6; angina left out)');
  r = await runAnalytic('htn_overview', 'v4');
  assert.strictEqual(r.denominator[0].patients, 3);
  assert.strictEqual(r.denominator[0].first_index_date, '2016-02-02'); assert.strictEqual(r.denominator[0].last_index_date, '2023-09-09');
  ok('htn_overview V4: 3 patients (h2 is after the as-of date), index dates 2016-02-02 to 2023-09-09');
  r = await runAnalytic('dm2_htn_overview', 'v2');
  assert.strictEqual(r.denominator[0].patients, 2); ok('dm2_htn_overview V2: 2 patients with both (d5, d6)');
  r = await runAnalytic('dm2_htn_overview', 'v4');
  assert.strictEqual(r.denominator[0].patients, 2);
  assert.strictEqual(r.denominator[0].first_index_date, '2016-02-02'); assert.strictEqual(r.denominator[0].last_index_date, '2023-09-09');
  ok('dm2_htn_overview V4: 2 patients, index date is the later of the two diagnoses (2016-02-02, 2023-09-09)');
  const th = (await runAnalytic('dm2_overview', 'v2')).thresholds;
  assert.strictEqual(th.length, Object.keys(profiles.get('dm2').thresholds).length);
  const g = th.find((x) => x.threshold === 'hba1cGoal');
  assert.ok(g && Number(g.value) === 7 && g.status === 'demo'); ok('thresholds section lists every dm2 threshold as demo (hba1cGoal = 7)');

  // ---- shared SQL blocks (cohortCte is used by each; latestLab and drugUse are the helpers later analytics call) ----
  const dm2 = profiles.get('dm2');
  let rows = await runBlocks(dm2, 'v4', (qq) => dm.latestLab(dm2, 'hba1c', 'v4', qq), 'SELECT patient_id, v::float8 AS v, d::text AS d FROM lab_hba1c ORDER BY 1');
  assert.deepStrictEqual(rows.map((x) => [x.patient_id, x.v, x.d]), [['d1', 6.8, '2024-09-01'], ['d2', 8.2, '2024-02-02']]);
  ok('latestLab V4: latest result on or before the as-of date (d1 6.8, d2 8.2 not the 2025 value; x3 not in the cohort)');
  rows = await runBlocks(dm2, 'v2', (qq) => dm.latestLab(dm2, 'hba1c', 'v2', qq), 'SELECT patient_id, v::float8 AS v FROM lab_hba1c ORDER BY 1');
  assert.deepStrictEqual(rows.map((x) => [x.patient_id, x.v]), [['d1', 6.8], ['d2', 9.1]]);
  ok('latestLab V2: dates do not filter (d2 gives the 2025 result 9.1), the latest dated result is still the one taken');
  rows = await runBlocks(dm2, 'v4', (qq) => dm.drugUse(dm2, 'metformin', 'v4', qq), 'SELECT patient_id, first_date::text AS f, last_date::text AS l, n FROM rx_metformin ORDER BY 1');
  assert.deepStrictEqual(rows.map((x) => [x.patient_id, x.f, x.l, x.n]), [['d1', '2019-01-01', '2024-10-01', 2]]);
  ok('drugUse V4: first and last dates and count for d1; d3 (2025) and x3 (not in the cohort) left out');
  rows = await runBlocks(dm2, 'v2', (qq) => dm.drugUse(dm2, 'metformin', 'v2', qq), 'SELECT patient_id FROM rx_metformin ORDER BY 1');
  assert.deepStrictEqual(rows.map((x) => x.patient_id), ['d1', 'd3']); ok('drugUse V2: d1 and d3 (no date filter)');

  // ---- later tasks add their check below this line (C1 overview detail, C2 control, C3 treatment, C4 monitoring, C5 safety, C6 complications, C7 care gaps, C8 overlap) ----

  console.log(n + ' checks passed on real Postgres (PGlite)');
  await db.close();
}
main().catch((e) => { console.error('CHECK FAILED:', e && e.stack || e); process.exit(1); });
