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

const SCHEMA = `
    CREATE TABLE t_p (patient_id text, gender text, birth_date date);
    CREATE TABLE t_dx (patient_id text, code text, code_system text, onset_date date, j jsonb);
    CREATE TABLE t_ob (patient_id text, code text, code_system text, value numeric, unit text, effective_date date, j jsonb);
    CREATE TABLE t_rx (patient_id text, code text, prescribed_date date, j jsonb);
    CREATE TABLE t_pr (patient_id text, code text, performed_date date, j jsonb);
    CREATE TABLE t_en (patient_id text, cls text, start_date date, end_date date, j jsonb);
    CREATE TABLE t_al (patient_id text, substance text, reaction text, severity text, j jsonb);
    CREATE TABLE t_im (patient_id text, code text, occurrence_date date, j jsonb);`;

class Q { constructor() { this.params = []; } add(v, cast) { this.params.push(v); return `$${this.params.length}${cast ? '::' + cast : ''}`; } }
const S = (name, title, sql, drill) => (drill ? { name, title, sql, drill } : { name, title, sql });

async function main() {
  const db = new PGlite();
  await db.exec(SCHEMA);
  const q = (sql, params) => db.query(sql, params);
  const patient = (id, gender, birth) => q('INSERT INTO t_p VALUES ($1,$2,$3::date)', [id, gender, birth]);
  const dx = (id, code, date) => q('INSERT INTO t_dx VALUES ($1,$2,$3,$4::date,$5::jsonb)', [id, code, 'x', date, '{}']);
  const lab = (id, code, value, date) => q('INSERT INTO t_ob VALUES ($1,$2,$3,$4::numeric,$5,$6::date,$7::jsonb)', [id, code, 'x', value, 'u', date, '{}']);
  const rx = (id, code, date) => q('INSERT INTO t_rx VALUES ($1,$2,$3::date,$4::jsonb)', [id, code, date, '{}']);
  const proc = (id, code, date) => q('INSERT INTO t_pr VALUES ($1,$2,$3::date,$4::jsonb)', [id, code, date, '{}']);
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
  await lab('d1', '4548-4', 6.9, '2023-06-01'); await lab('d2', '4548-4', 7.7, '2023-02-02'); await lab('d5', '4548-4', 6.5, '2022-05-05');   // older results (C2)
  // blood pressure for htn_control: sbp 8480-6, dbp 8462-4. h1 two visits, h2 after-as-of diagnosis, d5 high sbp, d6 no dbp
  await lab('h1', '8480-6', 150, '2023-05-01'); await lab('h1', '8462-4', 95, '2023-05-01'); await lab('h1', '8480-6', 125, '2024-05-01'); await lab('h1', '8462-4', 78, '2024-05-01');
  await lab('h2', '8480-6', 145, '2024-06-01'); await lab('h2', '8462-4', 92, '2024-06-01');
  await lab('d5', '8480-6', 135, '2024-07-01'); await lab('d5', '8462-4', 70, '2024-07-01');
  await lab('d6', '8480-6', 118, '2024-08-01');
  // treatment (C3): sglt2i 1545653, sulfonylurea 310488, insulin 311041, glp1ra 1551291; htn: ccb 197361, thiazide 310798
  await rx('d1', '1545653', '2021-06-01'); await rx('d2', '310488', '2020-05-01'); await rx('d2', '311041', '2023-01-01'); await rx('d5', '1551291', '2016-01-15');
  await rx('h1', '197361', '2019-02-01'); await rx('h1', '310798', '2023-02-01'); await rx('h2', '197361', '2025-03-01'); await rx('d5', '197361', '2016-05-05'); await rx('d6', '310798', '2023-10-01');
  // monitoring (C4): potassium 2823-3, creatinine 38483-4, eGFR 33914-3, UACR 9318-7, LDL 18262-6; procedures retinal 274795007, foot 401191002
  await lab('h1', '2823-3', 4.5, '2022-01-01'); await lab('h1', '2823-3', 4.1, '2024-03-01'); await lab('d5', '2823-3', 4.8, '2023-01-01');
  await lab('h2', '38483-4', 1.0, '2024-07-07');
  await lab('d6', '33914-3', 70, '2024-09-09'); await lab('d5', '33914-3', 60, '2024-12-31'); await lab('h2', '33914-3', 80, '2025-01-15');
  await lab('d1', '9318-7', 30, '2024-04-04'); await lab('d2', '9318-7', 20, '2022-02-02'); await lab('d3', '9318-7', 50, '2025-01-01'); await lab('d4', '18262-6', 100, '2024-06-06');
  await proc('d1', '274795007', '2024-02-02'); await proc('d2', '274795007', '2022-03-03'); await proc('x3', '274795007', '2024-01-15');
  await proc('d1', '401191002', '2024-11-11'); await proc('d6', '401191002', '2025-06-06'); await proc('x3', '401191002', '2024-05-05');
  await rx('d1', '861007', '2019-01-01'); await rx('d1', '861007', '2024-10-01');               // metformin, two records
  await rx('d3', '861007', '2025-02-02');                                                       // after the as-of date
  await rx('x3', '861007', '2024-01-01');                                                       // not in the cohort
  // complications for the C1 overview (d1 CKD + retinopathy, d2 CKD after the as-of date, d5 CKD + neuropathy + CVD)
  await dx('d1', 'N18.3', '2023-01-01'); await dx('d1', 'E11.31', '2022-01-01');
  await dx('d2', '709044004', '2025-03-03');
  await dx('d5', 'N18', '2020-01-01'); await dx('d5', 'E11.4', '2021-01-01'); await dx('d5', 'I20.0', '2022-02-02');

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
  assert.deepStrictEqual(rows.map((x) => [x.patient_id, x.v, x.d]), [['d1', 6.8, '2024-09-01'], ['d2', 8.2, '2024-02-02'], ['d5', 6.5, '2022-05-05']]);
  ok('latestLab V4: latest result on or before the as-of date (d1 6.8, d2 8.2 not the 2025 value, d5 6.5; x3 not in the cohort)');
  rows = await runBlocks(dm2, 'v2', (qq) => dm.latestLab(dm2, 'hba1c', 'v2', qq), 'SELECT patient_id, v::float8 AS v FROM lab_hba1c ORDER BY 1');
  assert.deepStrictEqual(rows.map((x) => [x.patient_id, x.v]), [['d1', 6.8], ['d2', 9.1], ['d5', 6.5]]);
  ok('latestLab V2: dates do not filter (d2 gives the 2025 result 9.1), the latest dated result is still the one taken');
  rows = await runBlocks(dm2, 'v4', (qq) => dm.drugUse(dm2, 'metformin', 'v4', qq), 'SELECT patient_id, first_date::text AS f, last_date::text AS l, n FROM rx_metformin ORDER BY 1');
  assert.deepStrictEqual(rows.map((x) => [x.patient_id, x.f, x.l, x.n]), [['d1', '2019-01-01', '2024-10-01', 2]]);
  ok('drugUse V4: first and last dates and count for d1; d3 (2025) and x3 (not in the cohort) left out');
  rows = await runBlocks(dm2, 'v2', (qq) => dm.drugUse(dm2, 'metformin', 'v2', qq), 'SELECT patient_id FROM rx_metformin ORDER BY 1');
  assert.deepStrictEqual(rows.map((x) => x.patient_id), ['d1', 'd3']); ok('drugUse V2: d1 and d3 (no date filter)');

  // ---- C1: overview detail (age band by sex, complications per patient, V4 new cases and years since diagnosis) ----
  const pairs = (rows, a, b, c2) => rows.map((x) => c2 ? [x[a], x[b], x[c2]] : [x[a], x[b]]);
  r = await runAnalytic('dm2_overview', 'v2');
  assert.deepStrictEqual(pairs(r.age_sex, 'age_band', 'gender', 'patients'), [['40-59', 'F', 1], ['40-59', 'M', 1], ['60-74', 'F', 2], ['60-74', 'M', 1], ['75+', 'M', 1]]);
  ok('dm2_overview V2 age_sex: age at the as-of date, 6 patients over 5 age/sex groups');
  assert.deepStrictEqual(pairs(r.comorbidity, 'complications', 'patients'), [['0', 3], ['1', 1], ['2', 1], ['3 or more', 1]]);
  ok('dm2_overview V2 comorbidity: 3 with none, d2 one (2025 CKD counted), d1 two, d5 three or more');
  assert.ok(!('new_cases_per_year' in r), 'V2 has no dated sections'); ok('dm2_overview V2 has no new-case or years-since sections');
  r = await runAnalytic('dm2_overview', 'v4');
  assert.deepStrictEqual(pairs(r.age_sex, 'age_band', 'gender', 'patients'), [['40-59', 'M', 1], ['60-74', 'F', 2], ['60-74', 'M', 1]]);
  ok('dm2_overview V4 age_sex: only the 4 dated patients');
  assert.deepStrictEqual(pairs(r.comorbidity, 'complications', 'patients'), [['0', 2], ['2', 1], ['3 or more', 1]]);
  ok('dm2_overview V4 comorbidity: the 2025 CKD of d2 is cut at the as-of date (d2 has 0)');
  assert.deepStrictEqual(pairs(r.new_cases_per_year, 'year', 'new_cases'), [[2015, 1], [2018, 1], [2020, 1], [2022, 1]]);
  ok('dm2_overview V4 new cases per year: 2015, 2018, 2020, 2022 one each');
  assert.deepStrictEqual(pairs(r.years_since_diagnosis, 'since_diagnosis', 'patients'), [['1-4 years', 2], ['5-9 years', 2]]);
  ok('dm2_overview V4 years since diagnosis: d2 and d6 1-4 years, d1 and d5 5-9 years');
  r = await runAnalytic('htn_overview', 'v2');
  assert.deepStrictEqual(pairs(r.comorbidity, 'complications', 'patients'), [['none listed in profile', 4]]);
  ok('htn_overview V2 comorbidity: profile lists no complications, one row with all 4 patients');
  r = await runAnalytic('htn_overview', 'v4');
  assert.deepStrictEqual(pairs(r.new_cases_per_year, 'year', 'new_cases'), [[2016, 1], [2019, 1], [2023, 1]]);
  ok('htn_overview V4 new cases per year: 2016, 2019, 2023');
  r = await runAnalytic('dm2_htn_overview', 'v2');
  assert.deepStrictEqual(pairs(r.comorbidity, 'complications', 'patients'), [['0', 1], ['3 or more', 1]]);
  ok('dm2_htn_overview V2 comorbidity: uses the dm2 complications (d6 none, d5 three)');
  r = await runAnalytic('dm2_htn_overview', 'v4');
  assert.deepStrictEqual(pairs(r.new_cases_per_year, 'year', 'new_cases'), [[2016, 1], [2023, 1]]);
  ok('dm2_htn_overview V4 new cases per year: the later diagnosis date (2016 d5, 2023 d6)');

  // ---- C2: control (bands, at goal, V4 recent window, control rate by year, days between tests) ----
  const named = (rows, k, v) => Object.fromEntries(rows.map((x) => [x[k], x[v]]));
  r = await runAnalytic('dm2_control', 'v2');
  assert.deepStrictEqual(named(r.bands, 'band', 'patients'), { '<7.0': 2, '9.0 or more': 1, 'no result': 3 });
  ok('dm2_control V2 bands: d1 and d5 under 7, d2 latest result 9.1 (2025, no date cut), 3 with no result');
  assert.deepStrictEqual(r.bands.map((x) => x.band), ['<7.0', '9.0 or more', 'no result']); ok('dm2_control V2 bands come in band order, "no result" last');
  assert.deepStrictEqual([r.at_goal[0].cohort, r.at_goal[0].with_result, r.at_goal[0].at_goal, r.at_goal[0].pct_at_goal], [6, 3, 2, 66.7]);
  ok('dm2_control V2 at goal: 2 of 3 with a result (66.7%), cohort 6');
  r = await runAnalytic('dm2_control', 'v4');
  assert.deepStrictEqual(named(r.bands, 'band', 'patients'), { '<7.0': 2, '8.0 to <9.0': 1, 'no result': 1 });
  ok('dm2_control V4 bands: the 2025 result is cut (d2 is 8.2), d6 has no result');
  assert.deepStrictEqual([r.at_goal[0].cohort, r.at_goal[0].with_result, r.at_goal[0].at_goal, r.at_goal[0].pct_at_goal], [4, 3, 2, 66.7]);
  ok('dm2_control V4 at goal: 2 of 3 (66.7%), cohort 4');
  assert.deepStrictEqual([r.recent[0].cohort, r.recent[0].with_recent_result, r.recent[0].at_goal, r.recent[0].pct_at_goal, r.recent[0].without_recent_result], [4, 2, 1, 50, 2]);
  ok('dm2_control V4 recent (12 months): d1 and d2 only (d5 result is from 2022), 1 at goal (50%), 2 without a recent result');
  assert.deepStrictEqual(r.control_by_year.map((x) => [x.year, x.patients_tested, x.at_goal, x.pct_at_goal]), [[2022, 1, 1, 100], [2023, 2, 1, 50], [2024, 2, 1, 50]]);
  ok('dm2_control V4 control rate by year: 2022 100%, 2023 50%, 2024 50% (2025 result cut)');
  assert.deepStrictEqual([r.days_between_tests[0].patients_with_2_or_more_tests, r.days_between_tests[0].intervals, r.days_between_tests[0].mean_days, r.days_between_tests[0].median_days], [2, 3, 274.3, 274]);
  ok('dm2_control V4 days between tests: 2 patients, 3 intervals (274, 184, 365), mean 274.3, median 274');
  r = await runAnalytic('htn_control', 'v2');
  assert.deepStrictEqual(named(r.bands, 'band', 'patients'), { normal: 1, elevated: 1, 'stage 1': 1, 'stage 2': 1 });
  ok('htn_control V2 bands by systolic: d6 normal (118), h1 elevated (125), d5 stage 1 (135), h2 stage 2 (145)');
  assert.deepStrictEqual([r.at_goal[0].cohort, r.at_goal[0].with_result, r.at_goal[0].at_goal, r.at_goal[0].pct_at_goal], [4, 4, 1, 25]);
  ok('htn_control V2 at goal: only h1 (d6 has no diastolic reading, so is not at goal), 25%');
  r = await runAnalytic('htn_control', 'v4');
  assert.deepStrictEqual([r.at_goal[0].cohort, r.at_goal[0].with_result, r.at_goal[0].at_goal, r.at_goal[0].pct_at_goal], [3, 3, 1, 33.3]);
  ok('htn_control V4 at goal: h2 is out (diagnosis after the as-of date), 1 of 3 (33.3%)');
  assert.deepStrictEqual(r.control_by_year.map((x) => [x.year, x.patients_tested, x.at_goal, x.pct_at_goal]), [[2023, 1, 0, 0], [2024, 3, 1, 33.3]]);
  ok('htn_control V4 control rate by year: 2023 0%, 2024 33.3%');
  assert.deepStrictEqual([r.days_between_tests[0].patients_with_2_or_more_tests, r.days_between_tests[0].intervals, r.days_between_tests[0].mean_days, r.days_between_tests[0].median_days], [1, 1, 366, 366]);
  ok('htn_control V4 days between tests: h1 only, 366 days');

  // ---- C3: treatment (per class, classes per patient, regimen, V4 first class and days to first drug) ----
  const byCls = (rows) => Object.fromEntries(rows.filter((x) => x.patients > 0).map((x) => [x.drug_class, x.patients]));
  r = await runAnalytic('dm2_treatment', 'v2');
  assert.strictEqual(r.by_class.length, 9); ok('dm2_treatment V2 by_class lists all 9 profile classes (zeros included)');
  assert.deepStrictEqual(byCls(r.by_class), { metformin: 2, sulfonylurea: 1, sglt2i: 1, glp1ra: 1, insulin: 1 });
  ok('dm2_treatment V2 by_class: metformin d1 and d3 (2025 counted), sulfonylurea d2, sglt2i d1, glp1ra d5, insulin d2; htn drugs not counted');
  assert.deepStrictEqual(named(r.classes_per_patient, 'classes', 'patients'), { '0': 2, '1': 2, '2': 2 }); ok('dm2_treatment V2 classes per patient: 2 none, 2 one, 2 two');
  assert.deepStrictEqual(r.regimen.map((x) => [x.regimen, x.patients]), [['no drug', 2], ['monotherapy', 2], ['combination', 2]]); ok('dm2_treatment V2 regimen: 2 no drug, 2 monotherapy, 2 combination (in that order)');
  r = await runAnalytic('dm2_treatment', 'v4');
  assert.deepStrictEqual(byCls(r.by_class), { metformin: 1, sulfonylurea: 1, sglt2i: 1, glp1ra: 1, insulin: 1 });
  assert.strictEqual(r.by_class.find((x) => x.drug_class === 'metformin').pct_of_cohort, 25); ok('dm2_treatment V4 by_class: d3 (2025) left out, each class 1 of 4 patients (25%)');
  assert.deepStrictEqual(r.regimen.map((x) => [x.regimen, x.patients]), [['no drug', 1], ['monotherapy', 1], ['combination', 2]]); ok('dm2_treatment V4 regimen: d6 no drug, d5 monotherapy, d1 and d2 combination');
  assert.deepStrictEqual(r.first_class.map((x) => [x.first_drug_class, x.patients]), [['glp1ra', 1], ['metformin', 1], ['sulfonylurea', 1]]); ok('dm2_treatment V4 first class: d5 glp1ra, d1 metformin, d2 sulfonylurea');
  const dd = r.days_to_first_drug[0];
  assert.deepStrictEqual([dd.patients_with_drug, dd.started_before_diagnosis, dd.mean_days, dd.median_days], [3, 1, 342.5, 342.5]); ok('dm2_treatment V4 days to first drug: 3 patients, d2 started 9 days before the diagnosis date, others 306 and 379 days (mean and median 342.5)');
  r = await runAnalytic('htn_treatment', 'v2');
  assert.deepStrictEqual(byCls(r.by_class), { ccb: 3, thiazide: 2 }); ok('htn_treatment V2 by_class: ccb 3 (h1, h2, d5), thiazide 2 (h1, d6)');
  assert.deepStrictEqual(r.regimen.map((x) => [x.regimen, x.patients]), [['monotherapy', 3], ['combination', 1]]); ok('htn_treatment V2 regimen: 3 monotherapy, 1 combination (h1)');
  r = await runAnalytic('htn_treatment', 'v4');
  assert.deepStrictEqual(r.first_class.map((x) => [x.first_drug_class, x.patients]), [['ccb', 2], ['thiazide', 1]]); ok('htn_treatment V4 first class: ccb 2, thiazide 1');
  const dh = r.days_to_first_drug[0];
  assert.deepStrictEqual([dh.patients_with_drug, dh.started_before_diagnosis, dh.mean_days, dh.median_days], [3, 0, 48.7, 31]); ok('htn_treatment V4 days to first drug: 31, 93 and 22 days (mean 48.7, median 31)');

  // ---- C4: monitoring (V2 ever recorded; V4 within the profile window, plus ever up to the as-of date) ----
  const mrow = (rows, item) => rows.find((x) => x.item === item);
  r = await runAnalytic('dm2_monitoring', 'v2');
  assert.strictEqual(r.items.length, 5); assert.deepStrictEqual(r.items.map((x) => x.item), ['UACR', 'eGFR', 'Lipid panel (LDL)', 'Retinal exam', 'Foot exam']); ok('dm2_monitoring V2: 5 items in profile order');
  assert.deepStrictEqual(r.items.map((x) => [x.patients_done, x.pct_done]), [[3, 50], [2, 33.3], [1, 16.7], [2, 33.3], [2, 33.3]]);
  ok('dm2_monitoring V2 ever recorded: UACR 3 (d1 d2 d3), eGFR 2 (d5 d6), LDL 1 (d4), retinal 2, foot 2; x3 procedures and htn-only labs not counted');
  r = await runAnalytic('dm2_monitoring', 'v4');
  assert.deepStrictEqual(r.items.map((x) => [x.window_days, x.patients_done_in_window, x.pct_in_window, x.patients_done_ever, x.pct_ever]), [[365, 1, 25, 2, 50], [365, 2, 50, 2, 50], [365, 0, 0, 0, 0], [365, 1, 25, 2, 50], [365, 1, 25, 1, 25]]);
  ok('dm2_monitoring V4: window is 365 days before 2024-12-31 (a result on the as-of date counts, 2025 results and d3/d4 outside the V4 cohort do not); in window vs ever differ for UACR and retinal exam');
  r = await runAnalytic('htn_monitoring', 'v2');
  assert.deepStrictEqual(r.items.map((x) => [x.item, x.patients_done, x.pct_done]), [['Blood pressure', 4, 100], ['Potassium', 2, 50], ['Creatinine', 1, 25], ['eGFR', 3, 75]]);
  ok('htn_monitoring V2: BP 4, potassium 2, creatinine 1, eGFR 3 of 4 patients');
  r = await runAnalytic('htn_monitoring', 'v4');
  assert.deepStrictEqual(r.items.map((x) => [x.patients_done_in_window, x.pct_in_window, x.patients_done_ever]), [[3, 100, 3], [1, 33.3, 2], [0, 0, 0], [2, 66.7, 2]]);
  ok('htn_monitoring V4: BP 3 of 3, potassium 1 in window (d5 2023 is outside, 2 ever), creatinine 0 (h2 is not in the V4 cohort), eGFR 2');

  // ---- C6: complications (prevalence, by age band) on the main planted patients ----
  const cmp = (rows) => rows.map((x) => [x.complication, x.patients, x.pct_of_cohort]);
  r = await runAnalytic('dm2_complications', 'v2');
  assert.deepStrictEqual(cmp(r.prevalence), [['CKD', 3, 50], ['Retinopathy', 1, 16.7], ['Neuropathy', 1, 16.7], ['Cardiovascular disease', 1, 16.7]]);
  ok('dm2_complications V2 prevalence: CKD d1 d2 d5 (d2 dated 2025 still counts), retinopathy d1, neuropathy d5, CVD d5 (angina I20), of 6 patients, in profile order');
  assert.deepStrictEqual(r.by_age_band.map((x) => [x.age_band, x.complication, x.patients_with, x.band_patients, x.pct_of_band]), [
    ['40-59', 'CKD', 0, 2, 0], ['40-59', 'Retinopathy', 0, 2, 0], ['40-59', 'Neuropathy', 0, 2, 0], ['40-59', 'Cardiovascular disease', 0, 2, 0],
    ['60-74', 'CKD', 3, 3, 100], ['60-74', 'Retinopathy', 1, 3, 33.3], ['60-74', 'Neuropathy', 1, 3, 33.3], ['60-74', 'Cardiovascular disease', 1, 3, 33.3],
    ['75+', 'CKD', 0, 1, 0], ['75+', 'Retinopathy', 0, 1, 0], ['75+', 'Neuropathy', 0, 1, 0], ['75+', 'Cardiovascular disease', 0, 1, 0]]);
  ok('dm2_complications V2 by age band: 40-59 (d3 d6) none, 60-74 (d1 d2 d5) CKD 3 of 3, 75+ (d4) none; zeros listed, bands in age order');
  r = await runAnalytic('dm2_complications', 'v4');
  assert.deepStrictEqual(cmp(r.prevalence), [['CKD', 2, 50], ['Retinopathy', 1, 25], ['Neuropathy', 1, 25], ['Cardiovascular disease', 1, 25]]);
  ok('dm2_complications V4 prevalence: d2 CKD (2025) is cut, cohort is 4 (d1 d2 d5 d6), CKD 2 (50%), others 1 (25%)');
  assert.deepStrictEqual(r.by_age_band.map((x) => [x.age_band, x.complication, x.patients_with, x.band_patients]).filter((x) => x[2] > 0), [['60-74', 'CKD', 2, 3], ['60-74', 'Retinopathy', 1, 3], ['60-74', 'Neuropathy', 1, 3], ['60-74', 'Cardiovascular disease', 1, 3]]);
  assert.deepStrictEqual([...new Set(r.by_age_band.map((x) => x.age_band))], ['40-59', '60-74']); ok('dm2_complications V4 by age band: only the 2 bands with V4 patients (d4 is out), 60-74 CKD 2 of 3');

  // ---- C7: care gaps (above goal, not tested in the window, therapy inertia; drill-down ids) ----
  const gapRows = (rows) => rows.map((x) => [x.patients, x.pct_of_cohort]);
  async function runDrill(dbx, id, mode) {
    const a = get(id), out = {}, dd = {};
    for (const sc of a[mode === 'v4' ? 'v4' : 'v3']({}, ctx)) {
      const qq = new Q(); out[sc.name] = (await dbx.query(sc.sql(qq), qq.params)).rows;
      if (sc.drill) { const dq = new Q(); dd[sc.name] = (await dbx.query(sc.drill.sql(dq), dq.params)).rows.map((x) => ({ ...x, __dd_ids: x.__dd_ids || [] })); }
    }
    return { out, dd };
  }
  let cg = await runDrill(db, 'dm2_care_gaps', 'v4');
  assert.strictEqual(cg.out.gaps.length, 4);
  assert.deepStrictEqual(gapRows(cg.out.gaps), [[1, 25], [2, 50], [0, 0], [1, 25]]);
  ok('dm2_care_gaps V4 gaps: above goal d2 (8.2); no result in the last 12 months d5 (2022) and d6 (none); above goal and not tested 0 (d2 tested 2024-02-02); inertia d2 (above goal 2023 and 2024, no new class since)');
  assert.deepStrictEqual(cg.dd.gaps.map((x) => [x.__dd_ids, x.__dd_n]), [[['d2'], 1], [['d5', 'd6'], 2], [[], 0], [['d2'], 1]]);
  ok('dm2_care_gaps V4 drill-down: patient ids behind each count (d2 / d5 d6 / none / d2) and the count matches the row');
  assert.deepStrictEqual([cg.out.any_gap[0].cohort, cg.out.any_gap[0].patients_with_a_gap, cg.out.any_gap[0].pct_of_cohort], [4, 3, 75]);
  assert.deepStrictEqual([cg.dd.any_gap[0].cohort, cg.dd.any_gap[0].__dd_ids, cg.dd.any_gap[0].__dd_n], [4, ['d2', 'd5', 'd6'], 3]); ok('dm2_care_gaps V4 any gap: d2 d5 d6 = 3 of 4 (75%), counted once each, with ids');
  cg = await runDrill(db, 'dm2_care_gaps', 'v2');
  assert.strictEqual(cg.out.gaps.length, 2);
  assert.deepStrictEqual(gapRows(cg.out.gaps), [[1, 16.7], [3, 50]]);
  ok('dm2_care_gaps V2 gaps: above goal d2 (latest is the 2025 value 9.1, no date cut), no result d3 d4 d6; no dated gaps in V2');
  assert.deepStrictEqual(cg.dd.gaps.map((x) => x.__dd_ids), [['d2'], ['d3', 'd4', 'd6']]); ok('dm2_care_gaps V2 drill-down ids');
  // therapy inertia on its own small database: i1 new class after the second result, i2 class started before it, i3 second result too recent, i4 one result only, i5 back at goal
  const db3 = new PGlite(); await db3.exec(SCHEMA);
  const P3 = (id) => db3.query('INSERT INTO t_p VALUES ($1,$2,$3::date)', [id, 'F', '1960-01-01']);
  const D3 = (id) => db3.query('INSERT INTO t_dx VALUES ($1,$2,$3,$4::date,$5::jsonb)', [id, '44054006', 'x', '2018-01-01', '{}']);
  const L3 = (id, v, date) => db3.query('INSERT INTO t_ob VALUES ($1,$2,$3,$4::numeric,$5,$6::date,$7::jsonb)', [id, '4548-4', 'x', v, 'u', date, '{}']);
  const R3 = (id, code, date) => db3.query('INSERT INTO t_rx VALUES ($1,$2,$3::date,$4::jsonb)', [id, code, date, '{}']);
  for (const id of ['i1', 'i2', 'i3', 'i4', 'i5']) { await P3(id); await D3(id); }
  await L3('i1', 8.0, '2023-01-01'); await L3('i1', 8.5, '2024-01-01'); await R3('i1', '1545653', '2024-02-01');
  await L3('i2', 8.0, '2023-01-01'); await L3('i2', 8.5, '2024-01-01'); await R3('i2', '861007', '2023-06-01');
  await L3('i3', 7.8, '2024-06-01'); await L3('i3', 8.1, '2024-12-01');
  await L3('i4', 8.0, '2022-01-01');
  await L3('i5', 8.0, '2023-01-01'); await L3('i5', 6.0, '2024-06-01');
  cg = await runDrill(db3, 'dm2_care_gaps', 'v4');
  assert.deepStrictEqual(cg.dd.gaps.map((x) => x.__dd_ids), [['i1', 'i2', 'i3', 'i4'], ['i4'], ['i4'], ['i2']]);
  ok('dm2_care_gaps V4 inertia: only i2 (class started before the second above-goal result); i1 changed treatment after it, i3 second result is under 90 days old, i4 has one result, i5 is back at goal; i4 is above goal and not tested in 12 months');
  assert.deepStrictEqual([cg.out.any_gap[0].cohort, cg.out.any_gap[0].patients_with_a_gap, cg.out.any_gap[0].pct_of_cohort], [5, 4, 80]); ok('dm2_care_gaps V4 any gap: 4 of 5 (80%)');
  await db3.close();
  cg = await runDrill(db, 'htn_care_gaps', 'v4');
  assert.deepStrictEqual(gapRows(cg.out.gaps), [[2, 66.7], [0, 0], [0, 0], [0, 0]]);
  assert.deepStrictEqual(cg.dd.gaps.map((x) => x.__dd_ids), [['d5', 'd6'], [], [], []]);
  ok('htn_care_gaps V4: above goal d5 (sbp 135) and d6 (no diastolic reading counts as not at goal), h1 at goal (125/78); all tested in 2024; no patient has two above-goal dates');
  assert.deepStrictEqual([cg.out.any_gap[0].cohort, cg.out.any_gap[0].patients_with_a_gap, cg.out.any_gap[0].pct_of_cohort], [3, 2, 66.7]); ok('htn_care_gaps V4 any gap: 2 of 3 (66.7%)');

  // ---- C5: safety (own small database, so the planted data above stay untouched) ----
  // dm2 s1..s10 (s10 is diagnosed after the as-of date: V2 only). htn k1..k7 (k7 diagnosed after the as-of date).
  const db2 = new PGlite();
  await db2.exec(SCHEMA);
  const q2 = (sql, params) => db2.query(sql, params);
  const P2 = (id, birth) => q2('INSERT INTO t_p VALUES ($1,$2,$3::date)', [id, 'F', birth]);
  const D2 = (id, code, date) => q2('INSERT INTO t_dx VALUES ($1,$2,$3,$4::date,$5::jsonb)', [id, code, 'x', date, '{}']);
  const L2 = (id, code, value, date) => q2('INSERT INTO t_ob VALUES ($1,$2,$3,$4::numeric,$5,$6::date,$7::jsonb)', [id, code, 'x', value, 'u', date, '{}']);
  const R2 = (id, code, date) => q2('INSERT INTO t_rx VALUES ($1,$2,$3::date,$4::jsonb)', [id, code, date, '{}']);
  const MET = '861007', SU = '310488', INS = '311041', ACEI = '314077', ARB = '979492', EGFR = '33914-3', HBA = '4548-4', K = '2823-3';
  for (const [id, b] of [['s1', '1950-01-01'], ['s2', '1960-01-01'], ['s3', '1960-01-01'], ['s4', '1960-01-01'], ['s5', '1960-01-01'], ['s6', '1945-01-01'], ['s7', '1975-01-01'], ['s8', '1975-01-01'], ['s9', '1940-01-01'], ['s10', '1960-01-01'],
    ['k1', '1960-01-01'], ['k2', '1960-01-01'], ['k3', '1960-01-01'], ['k4', '1960-01-01'], ['k5', '1960-01-01'], ['k6', '1960-01-01'], ['k7', '1960-01-01']]) await P2(id, b);
  for (let i = 1; i <= 9; i++) await D2('s' + i, '44054006', '2018-01-01');
  await D2('s10', '44054006', '2025-06-01');
  for (let i = 1; i <= 6; i++) await D2('k' + i, 'I10', '2019-01-01');
  await D2('k7', 'I10', '2025-01-01');
  // metformin: s1 eGFR 25, s2 eGFR 40, s3 eGFR 20 then 90 after the as-of date, s4 eGFR 50, s5 no eGFR, s10 eGFR 10
  for (const id of ['s1', 's2', 's3', 's4', 's5', 's10']) await R2(id, MET, '2020-01-01');
  await L2('s1', EGFR, 25, '2024-05-01'); await L2('s2', EGFR, 40, '2024-02-02'); await L2('s3', EGFR, 20, '2024-06-01'); await L2('s3', EGFR, 90, '2025-03-01');
  await L2('s4', EGFR, 50, '2024-01-01'); await L2('s10', EGFR, 10, '2024-01-01');
  // insulin / sulfonylurea with low HbA1c: s6 age 79 (flagged), s7 eGFR 50 (flagged), s8 young and eGFR 80 (not in the risk group), s9 age 84 but HbA1c 7.5
  await R2('s6', INS, '2022-01-01'); await L2('s6', HBA, 6.0, '2024-03-01');
  await R2('s7', SU, '2021-01-01'); await L2('s7', HBA, 6.2, '2024-03-01'); await L2('s7', EGFR, 50, '2024-03-01');
  await R2('s8', INS, '2022-01-01'); await L2('s8', HBA, 6.0, '2024-03-01'); await L2('s8', EGFR, 80, '2024-03-01');
  await R2('s9', INS, '2022-01-01'); await L2('s9', HBA, 7.5, '2024-03-01');
  // htn: k1 ACEi + K 6.0; k2 ARB + eGFR 25; k3 ACEi + ARB; k4 ACEi + eGFR 28 (old K 5.6, latest 4.0); k5 ACEi, K 6.2 only after the as-of date; k6 no drug K 7.0; k7 ARB K 6.0 (V2 only)
  await R2('k1', ACEI, '2020-01-01'); await L2('k1', K, 6.0, '2024-03-01');
  await R2('k2', ARB, '2020-01-01'); await L2('k2', K, 5.0, '2024-03-01'); await L2('k2', EGFR, 25, '2024-03-01');
  await R2('k3', ACEI, '2020-01-01'); await R2('k3', ARB, '2021-01-01'); await L2('k3', K, 4.5, '2024-03-01'); await L2('k3', EGFR, 70, '2024-03-01');
  await R2('k4', ACEI, '2020-01-01'); await L2('k4', K, 5.6, '2023-01-01'); await L2('k4', K, 4.0, '2024-01-01'); await L2('k4', EGFR, 28, '2024-02-02');
  await R2('k5', ACEI, '2020-01-01'); await L2('k5', K, 4.0, '2024-01-01'); await L2('k5', K, 6.2, '2025-03-01');
  await L2('k6', K, 7.0, '2024-03-01');
  await R2('k7', ARB, '2025-02-01'); await L2('k7', K, 6.0, '2024-06-01');
  async function runOn(id, mode) {
    const a = get(id), out = {};
    for (const s of a[mode === 'v4' ? 'v4' : 'v3']({}, ctx)) { const qq = new Q(); out[s.name] = (await q2(s.sql(qq), qq.params)).rows; }
    return out;
  }
  const rule = (rows) => rows.map((x) => [x.drug_class, x.patients_on_drug_class, x.patients_flagged]);
  r = await runOn('dm2_safety', 'v4');
  assert.deepStrictEqual(rule(r.by_rule), [['metformin', 5, 2], ['metformin', 5, 3], ['insulin', 3, 1], ['sulfonylurea', 1, 1]]);
  ok('dm2_safety V4 by_rule: metformin eGFR<30 s1 s3 (s3 latest at the as-of date is 20), eGFR<45 s1 s2 s3 (s4 50 no, s5 no result), insulin s6 only (age), sulfonylurea s7 (eGFR 50)');
  assert.deepStrictEqual([r.by_rule[0].pct_of_cohort, r.by_rule[1].pct_of_drug_users], [22.2, 60]); ok('dm2_safety V4 percentages: 2 of 9 patients (22.2), 3 of 5 metformin users (60)');
  assert.deepStrictEqual([r.any_flag[0].cohort, r.any_flag[0].patients_flagged, r.any_flag[0].pct_of_cohort], [9, 5, 55.6]); ok('dm2_safety V4 any flag: s1 s2 s3 s6 s7 = 5 of 9 (55.6%), counted once each; s8 (not in risk group) and s9 (HbA1c 7.5) not flagged');
  r = await runOn('dm2_safety', 'v2');
  assert.deepStrictEqual(rule(r.by_rule), [['metformin', 6, 2], ['metformin', 6, 3], ['insulin', 3, 1], ['sulfonylurea', 1, 1]]);
  ok('dm2_safety V2 by_rule: no date cut, so s3 latest eGFR is 90 (not flagged) and s10 (diagnosed 2025, eGFR 10) is flagged by both metformin rules');
  assert.deepStrictEqual([r.any_flag[0].cohort, r.any_flag[0].patients_flagged, r.any_flag[0].pct_of_cohort], [10, 5, 50]); ok('dm2_safety V2 any flag: s1 s2 s6 s7 s10 = 5 of 10 (50%)');
  r = await runOn('htn_safety', 'v4');
  assert.deepStrictEqual(rule(r.by_rule), [['acei', 4, 1], ['arb', 2, 0], ['acei', 4, 1], ['arb', 2, 1], ['acei', 4, 1]]);
  ok('htn_safety V4 by_rule: ACEi K>5.5 k1 only (k4 latest K 4.0, k5 K 6.2 is after the as-of date), ARB K none, ACEi eGFR<30 k4, ARB eGFR<30 k2, dual RAAS k3');
  assert.deepStrictEqual([r.any_flag[0].cohort, r.any_flag[0].patients_flagged, r.any_flag[0].pct_of_cohort], [6, 4, 66.7]); ok('htn_safety V4 any flag: k1 k2 k3 k4 = 4 of 6 (66.7%); k6 has K 7.0 but no drug');
  r = await runOn('htn_safety', 'v2');
  assert.deepStrictEqual(rule(r.by_rule), [['acei', 4, 2], ['arb', 3, 1], ['acei', 4, 1], ['arb', 3, 1], ['acei', 4, 1]]);
  ok('htn_safety V2 by_rule: k5 (K 6.2) and k7 (ARB, diagnosed 2025) are flagged because dates do not filter');
  assert.deepStrictEqual([r.any_flag[0].cohort, r.any_flag[0].patients_flagged, r.any_flag[0].pct_of_cohort], [7, 6, 85.7]); ok('htn_safety V2 any flag: 6 of 7 (85.7%)');
  // C9: the drugClass param (safety: the rules that involve the class; treatment: the by_class table)
  async function runArgs(dbx, id, mode, args) {
    const out = {};
    for (const sc of get(id)[mode === 'v4' ? 'v4' : 'v3'](args, ctx)) { const qq = new Q(); out[sc.name] = (await dbx.query(sc.sql(qq), qq.params)).rows; }
    return out;
  }
  r = await runArgs(db2, 'dm2_safety', 'v4', { drugClass: 'insulin' });
  assert.deepStrictEqual(rule(r.by_rule), [['insulin', 3, 1]]); assert.deepStrictEqual([r.any_flag[0].cohort, r.any_flag[0].patients_flagged, r.any_flag[0].pct_of_cohort], [9, 1, 11.1]);
  ok('dm2_safety drugClass=insulin: only the insulin rule (s6), any_flag 1 of 9 (11.1%)');
  r = await runArgs(db2, 'htn_safety', 'v4', { drugClass: 'arb' });
  assert.deepStrictEqual(rule(r.by_rule), [['arb', 2, 0], ['arb', 2, 1], ['acei', 4, 1]]); assert.deepStrictEqual([r.any_flag[0].patients_flagged, r.any_flag[0].pct_of_cohort], [2, 33.3]);
  ok('htn_safety drugClass=arb: ARB potassium and eGFR rules plus the dual RAAS rule; any_flag k2 and k3 = 2 of 6 (33.3%)');
  r = await runArgs(db2, 'dm2_safety', 'v4', { drugClass: 'nope' });
  assert.strictEqual(r.by_rule.length, 4); ok('dm2_safety unknown drugClass: all 4 rules');
  await db2.close();

  // ---- C8: dm2_htn_overlap (combined profile) ----
  const grp = (rows, k, ...cols) => rows.map((x) => [x[k], ...cols.map((c) => x[c])]);
  r = (await runDrill(db, 'dm2_htn_overlap', 'v2')).out;
  assert.deepStrictEqual(grp(r.both_conditions, 'grp', 'patients', 'pct_with_both'), [['With Type 2 diabetes', 6, 33.3], ['With Hypertension', 4, 50], ['With both', 2, null]]);
  ok('dm2_htn_overlap V2 both_conditions: 6 dm2, 4 htn, 2 with both (d5 d6); 33.3% of dm2 and 50% of htn patients have both');
  r = (await runDrill(db, 'dm2_htn_overlap', 'v4')).out;
  assert.deepStrictEqual(grp(r.both_conditions, 'grp', 'patients', 'pct_with_both'), [['With Type 2 diabetes', 4, 50], ['With Hypertension', 3, 66.7], ['With both', 2, null]]);
  ok('dm2_htn_overlap V4 both_conditions: only dated diagnoses up to the as-of date (4 dm2, 3 htn, 2 both)');
  assert.deepStrictEqual(grp(r.control, 'measure', 'patients', 'pct_of_cohort'), [['Type 2 diabetes at goal', 1, 50], ['Hypertension at goal', 0, 0], ['Both at goal', 0, 0], ['Neither at goal', 1, 50], ['No result for one or both', 1, 50]]);
  ok('dm2_htn_overlap V4 control: d5 HbA1c 6.5 at goal but BP 135/70 not; d6 has no HbA1c and no diastolic reading, so neither at goal; 0 with both at goal');
  // shared classes, shared monitoring and safety flags on their own small database: b1..b5 have both conditions, a1 dm2 only, a2 htn only
  const db4 = new PGlite(); await db4.exec(SCHEMA);
  const P4 = (id) => db4.query('INSERT INTO t_p VALUES ($1,$2,$3::date)', [id, 'F', '1960-01-01']);
  const D4 = (id, code, date) => db4.query('INSERT INTO t_dx VALUES ($1,$2,$3,$4::date,$5::jsonb)', [id, code, 'x', date, '{}']);
  const L4 = (id, code, v, date) => db4.query('INSERT INTO t_ob VALUES ($1,$2,$3,$4::numeric,$5,$6::date,$7::jsonb)', [id, code, 'x', v, 'u', date, '{}']);
  const R4 = (id, code) => db4.query('INSERT INTO t_rx VALUES ($1,$2,$3::date,$4::jsonb)', [id, code, '2020-01-01', '{}']);
  for (const id of ['b1', 'b2', 'b3', 'b4', 'b5', 'a1', 'a2']) await P4(id);
  for (const id of ['b1', 'b2', 'b3', 'b4', 'b5', 'a1']) await D4(id, '44054006', '2018-01-01');
  for (const id of ['b1', 'b2', 'b3', 'b4', 'b5', 'a2']) await D4(id, 'I10', '2019-01-01');
  await R4('b1', '314077'); await R4('b1', '861007'); await L4('b1', '33914-3', 25, '2024-05-01');
  await R4('b2', '979492'); await L4('b2', '2823-3', 6.0, '2024-03-01');
  await R4('b3', '314077'); await R4('b3', '979492');
  await R4('b4', '861007'); await L4('b4', '33914-3', 40, '2024-02-02');
  await L4('b5', '33914-3', 70, '2023-01-01');
  await R4('a1', '314077'); await L4('a1', '33914-3', 10, '2024-01-01');
  await R4('a2', '979492'); await L4('a2', '2823-3', 9, '2024-01-01');
  for (const mode of ['v2', 'v4']) {
    r = (await runDrill(db4, 'dm2_htn_overlap', mode)).out;
    assert.deepStrictEqual(grp(r.both_conditions, 'grp', 'patients', 'pct_with_both'), [['With Type 2 diabetes', 6, 83.3], ['With Hypertension', 6, 83.3], ['With both', 5, null]]);
    assert.deepStrictEqual(grp(r.shared_classes, 'drug_class', 'patients', 'pct_of_cohort'), [['acei', 2, 40], ['arb', 2, 40], ['Any of: acei, arb', 3, 60]]);
    ok('dm2_htn_overlap ' + mode + ' both 5 of 6 each; shared classes: ACEi b1 b3, ARB b2 b3, either 3 of 5 (60%); a1 and a2 (one condition only) not counted');
    assert.deepStrictEqual(grp(r.safety_flag, 'flagged_by', 'patients', 'pct_of_cohort'), [['Type 2 diabetes: at least one rule', 2, 40], ['Hypertension: at least one rule', 3, 60], ['Rules of either profile', 4, 80], ['Rules of both profiles', 1, 20]]);
    ok('dm2_htn_overlap ' + mode + ' safety: dm2 rules b1 b4 (metformin with low eGFR), htn rules b1 (ACEi, eGFR 25) b2 (ARB, K 6.0) b3 (dual RAAS); either 4, both 1 (b1)');
  }
  r = (await runDrill(db4, 'dm2_htn_overlap', 'v2')).out;
  assert.deepStrictEqual(grp(r.shared_monitoring, 'item', 'patients_done', 'pct_done'), [['eGFR', 3, 60]]); ok('dm2_htn_overlap V2 shared monitoring: eGFR ever recorded in b1 b4 b5 (a1 is not in the combined cohort)');
  r = (await runDrill(db4, 'dm2_htn_overlap', 'v4')).out;
  assert.deepStrictEqual(grp(r.shared_monitoring, 'item', 'window_days', 'patients_done_in_window', 'pct_in_window', 'patients_done_ever'), [['eGFR', 365, 2, 40, 3]]); ok('dm2_htn_overlap V4 shared monitoring: eGFR in the 365-day window 2 (b1 b4; b5 is from 2023), ever 3');
  await db4.close();

  // C9: treatment drugClass param on the main planted patients
  r = await runArgs(db, 'dm2_treatment', 'v4', { drugClass: 'metformin' });
  assert.deepStrictEqual(r.by_class.map((x) => [x.drug_class, x.patients, x.pct_of_cohort]), [['metformin', 1, 25]]);
  assert.deepStrictEqual(r.regimen.map((x) => [x.regimen, x.patients]), [['no drug', 1], ['monotherapy', 1], ['combination', 2]]);
  ok('dm2_treatment drugClass=metformin: by_class shows only metformin (1 of 4, 25%); regimen still uses every class');

  // ---- later tasks add their check below this line (C9 is wording only, no new check) ----

  console.log(n + ' checks passed on real Postgres (PGlite)');
  await db.close();
}
main().catch((e) => { console.error('CHECK FAILED:', e && e.stack || e); process.exit(1); });
