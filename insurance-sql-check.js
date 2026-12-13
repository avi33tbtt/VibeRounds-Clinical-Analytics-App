/*
 * insurance-sql-check.js - OPTIONAL real-Postgres check of the Insurance & cost analytics (tracker task I5).
 * Not part of `npm test` and not a dependency: it uses PGlite (Postgres compiled to WASM, in memory).
 *
 *   npm install --no-save @electric-sql/pglite
 *   npm run check:insurance
 *
 * It builds stand-ins for the scoped views (p, dx, en, cv, cl, ref), plants 8 patients with known payers, gaps, switches,
 * encounters and 9 claims, runs the SQL of the eight analytics from analytics.js (V2 = the v3 function, V4 = the v4
 * function) and compares every number with the value worked out by hand (see the comments). The minimum cell size is
 * set to 1 so the small planted groups show; the default (5) hiding is the same SQL with a larger number.
 * Synthetic data only. Not for billing, pricing or reimbursement decisions.
 */
'use strict';
process.env.PATHWAY_MIN_CELL = '1';
const assert = require('assert');
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('insurance-sql-check.js skipped: run  npm install --no-save @electric-sql/pglite'); process.exit(0); }
const A = require('./analytics');
const { Q, CATALOG } = A;

const AS_OF = '2025-01-01';
const view = (cv, cl) => `WITH p AS (SELECT patient_id, gender, birth_date, '{}'::jsonb AS pj FROM t_p),
  dx AS (SELECT patient_id, code, 'x'::text AS code_system, onset_date, j FROM t_dx),
  en AS (SELECT patient_id, cls, start_date, end_date, j FROM t_en),
  cv AS (SELECT patient_id, payer_type_code, payer_name, plan_name, status, period_start, period_end FROM ${cv}),
  cl AS (SELECT patient_id, encounter_id, claim_type, status, outcome, service_start, billed_amount, allowed_amount, paid_amount, patient_amount, payer_type_code FROM ${cl}),
  ref AS (SELECT DATE '${AS_OF}' AS d)`;
const SCHEMA = `
  CREATE TABLE t_p (patient_id text, gender text, birth_date date);
  CREATE TABLE t_dx (patient_id text, code text, onset_date date, j jsonb);
  CREATE TABLE t_en (patient_id text, cls text, start_date date, end_date date, j jsonb);
  CREATE TABLE t_cv (patient_id text, payer_type_code text, payer_name text, plan_name text, status text, period_start date, period_end date);
  CREATE TABLE t_cl (patient_id text, encounter_id text, claim_type text, status text, outcome text, service_start date, billed_amount numeric, allowed_amount numeric, paid_amount numeric, patient_amount numeric, payer_type_code text);
  CREATE TABLE t_cv0 (LIKE t_cv); CREATE TABLE t_cl0 (LIKE t_cl);`;

(async () => {
  const db = new PGlite(); await db.exec(SCHEMA);
  const ins = (t, rows) => Promise.all(rows.map(r => db.query(`INSERT INTO ${t} VALUES (${r.map((_, i) => '$' + (i + 1)).join(',')})`, r)));
  let n = 0; const ok = m => { n++; console.log('  ok  ' + m); };

  // ---- planted patients. p7 has no coverage at all. As-of date 2025-01-01.
  await ins('t_p', [['p1', 'female', '1950-01-01'], ['p2', 'male', '1955-01-01'], ['p3', 'female', '1980-01-01'], ['p4', 'male', '1985-01-01'],
    ['p5', 'female', '1990-01-01'], ['p6', 'male', '2000-01-01'], ['p7', 'female', '1960-01-01'], ['p8', 'male', '1970-01-01']]);
  // coverage: an ended period is stored 'cancelled' (as the generator does) and must still count
  await ins('t_cv', [
    ['p1', 'medicare', null, null, 'active', '2015-01-01', null], ['p2', 'medicare', null, null, 'active', '2015-01-01', null],
    ['p3', 'commercial', null, null, 'cancelled', '2020-01-01', '2022-12-31'], ['p3', 'medicaid', null, null, 'active', '2023-03-01', null],   // 60-day gap, switch commercial -> medicaid
    ['p4', 'commercial', null, null, 'cancelled', '2022-01-01', '2023-12-31'],                                                                // coverage lost
    ['p5', 'commercial', null, null, 'active', '2020-01-01', null], ['p6', 'self_pay', null, null, 'active', '2024-01-01', null],
    ['p8', 'commercial', null, null, 'active', '2021-01-01', null], ['p8', 'commercial', null, null, 'cancelled', '2022-01-01', '2022-12-31']]);  // overlap, counted once
  await ins('t_dx', [['p1', '44054006', '2018-01-01', '{}'], ['p3', '44054006', '2019-01-01', '{}'], ['p4', '44054006', '2020-01-01', '{}'], ['p2', '38341003', '2019-01-01', '{}']]);
  await ins('t_en', [['p1', 'IMP', '2024-03-01', '2024-03-05', '{}'], ['p1', 'IMP', '2024-03-20', '2024-03-22', '{}'], ['p1', 'AMB', '2023-05-01', '2023-05-01', '{}'],
    ['p2', 'EMER', '2024-06-01', '2024-06-01', '{}'], ['p2', 'AMB', '2024-07-01', '2024-07-01', '{}'], ['p3', 'AMB', '2022-05-01', '2022-05-01', '{}'], ['p3', 'IMP', '2024-09-01', '2024-09-04', '{}'],
    ['p4', 'IMP', '2023-02-01', '2023-02-06', '{}'], ['p5', 'AMB', '2024-02-01', '2024-02-01', '{}'], ['p5', 'AMB', '2024-08-01', '2024-08-01', '{}'],
    ['p6', 'EMER', '2024-05-01', '2024-05-01', '{}'], ['p7', 'AMB', '2024-04-01', '2024-04-01', '{}'], ['p8', 'AMB', '2023-01-01', '2023-01-01', '{}']]);
  // claims: patient, encounter, type, status, outcome, date, billed, allowed, paid, patient share, payer
  await ins('t_cl', [
    ['p1', 'e1', 'institutional', 'active', 'complete', '2024-03-05', 10000, 6000, 5000, 1000, 'medicare'], ['p1', 'e2', 'institutional', 'active', 'complete', '2024-03-22', 8000, 5000, 4000, 1000, 'medicare'],
    ['p2', 'e3', 'professional', 'active', 'complete', '2024-06-01', 500, 300, 240, 60, 'medicare'], ['p3', 'e4', 'institutional', 'active', 'denied', '2024-09-04', 7000, 0, 0, 0, 'medicaid'],
    ['p3', 'e5', 'professional', 'active', 'complete', '2022-05-01', 400, 250, 150, 100, 'commercial'], ['p5', 'e6', 'professional', 'active', 'complete', '2024-02-01', 300, 200, 120, 80, 'commercial'],
    ['p5', null, 'pharmacy', 'active', 'complete', '2024-08-01', 100, 60, 30, 30, 'commercial'], ['p6', 'e7', 'professional', 'active', 'complete', '2024-05-01', 600, 600, 0, 600, 'self_pay'],
    ['p4', 'e8', 'institutional', 'active', 'complete', '2023-02-06', 9000, 5000, 4000, 1000, 'commercial']]);

  const run = async (id, mode, args = {}, w = view('t_cv', 't_cl')) => {
    const a = CATALOG.find(x => x.id === id); assert.ok(a, id);
    const out = {};
    for (const s of a[mode === 'v2' ? 'v3' : 'v4'](args, { with: w })) { const q = new Q(); out[s.name] = (await db.query(s.sql(q), q.params)).rows; }
    return out;
  };
  const by = (rows, k) => Object.fromEntries(rows.map(r => [r[k], r]));
  const near = (x, y, m) => assert.ok(Math.abs(x - y) < 0.011, `${m}: ${x} vs ${y}`);

  // ---- payer_mix. V2 ever covered: medicare 2, commercial 4 (p3 p4 p5 p8), medicaid 1, self_pay 1, none 1 (p7); 8 patients.
  let r = await run('payer_mix', 'v2'), m = by(r.by_payer, 'payer');
  assert.deepStrictEqual([m.medicare.patients, m.commercial.patients, m.medicaid.patients, m.self_pay.patients, m.no_coverage_record.patients], [2, 4, 1, 1, 1]);
  assert.strictEqual(m.commercial.pct_of_patients, 50); assert.strictEqual(m.medicaid.pct_of_patients, 12.5);
  assert.deepStrictEqual(r.uninsured[0], { patients: 8, uninsured_patients: 2, uninsured_pct: 25 });   // p6 (self pay only) and p7
  assert.strictEqual(r.by_age_sex.reduce((s, x) => s + x.patients, 0), 9, 'age/sex rows add up to the 9 patient-payer pairs');
  assert.strictEqual(r.data[0].note, 'ok'); assert.strictEqual(r.data[0].coverage_periods, 9);
  ok('payer_mix V2');
  // V4 on the as-of date: p4 ended, p7 none -> none 2; medicare 2, commercial 2 (p5 p8), medicaid 1, self_pay 1
  r = await run('payer_mix', 'v4'); m = by(r.by_payer, 'payer');
  assert.deepStrictEqual([m.medicare.patients, m.commercial.patients, m.medicaid.patients, m.self_pay.patients, m.no_coverage_record.patients], [2, 2, 1, 1, 2]);
  // on 2022-06-01: p3 commercial, p4 commercial, p5 commercial, p8 commercial = 4; p6 and p7 none
  r = await run('payer_mix', 'v4', { on: '2022-06-01' }); m = by(r.by_payer, 'payer');
  assert.deepStrictEqual([m.medicare.patients, m.commercial.patients, m.no_coverage_record.patients], [2, 4, 2]); assert.ok(!m.medicaid && !m.self_pay);
  ok('payer_mix V4 (as-of date and chosen date)');

  // ---- coverage_continuity (V4). 7 patients with coverage. Days (to 2025-01-01): p1 3653, p2 3653, p3 1095+672=1767, p4 729, p5 1827, p6 366, p8 1461 (overlap once) = 13456; /7/30.4375 = 63.2 months.
  r = await run('coverage_continuity', 'v4'); let s = r.summary[0];
  assert.deepStrictEqual([s.patients, s.avg_months_insured, s.with_gap, s.with_gap_pct, s.with_switch, s.lost_coverage, s.lost_coverage_pct], [7, 63.2, 1, 14.3, 1, 1, 14.3]);
  assert.deepStrictEqual(r.switches, [{ from_payer: 'commercial', to_payer: 'medicaid', patients: 1 }]);
  r = await run('coverage_continuity', 'v4', { gapDays: 90 }); assert.strictEqual(r.summary[0].with_gap, 0, 'a 60-day gap is not longer than 90 days');
  ok('coverage_continuity');

  // ---- cost_summary. All: 9 claims, 6 patients, billed 35900, allowed 17410, paid 13540, patient 3870.
  r = await run('cost_summary', 'v2'); m = by(r.by_type, 'claim_type');
  assert.deepStrictEqual([m.institutional.claims, m.institutional.patients, m.institutional.billed, m.institutional.allowed, m.institutional.paid, m.institutional.patient_share], [4, 3, 34000, 16000, 13000, 3000]);
  near(m.institutional.paid_per_patient, 4333.33, 'paid per patient'); assert.strictEqual(m.institutional.paid_per_encounter, 3250); assert.strictEqual(m.institutional.patient_share_pct_of_allowed, 18.8);
  assert.deepStrictEqual([m.professional.claims, m.professional.billed, m.professional.allowed, m.professional.paid, m.professional.patient_share], [4, 1800, 1350, 510, 840]);
  assert.deepStrictEqual([m.pharmacy.claims, m.pharmacy.paid], [1, 30]); assert.strictEqual(m.pharmacy.paid_per_encounter, null);
  const t = m['All claim types']; assert.deepStrictEqual([t.claims, t.patients, t.billed, t.allowed, t.paid, t.patient_share], [9, 6, 35900, 17410, 13540, 3870]); near(t.paid_per_patient, 2256.67, 'total'); assert.strictEqual(t.paid_per_encounter, 1692.5);
  r = await run('cost_summary', 'v4'); m = by(r.by_year, 'year');
  assert.deepStrictEqual([m[2022].claims, m[2023].claims, m[2024].claims, m[2024].paid], [1, 1, 7, 9390]);
  ok('cost_summary');

  // ---- high_cost_claimants. Paid per patient: p1 9000, p4 4000, p2 240, p3 150, p5 150, p6 0, p7 0, p8 0. 8 patients: top 1% = 1 patient (p1); the 1-5% tier is empty.
  r = await run('high_cost_claimants', 'v2'); m = by(r.share, 'tier');
  assert.deepStrictEqual([m['1 Top 1%'].patients, m['1 Top 1%'].paid, m['1 Top 1%'].pct_of_total_paid, m['3 Everyone else'].patients, m['3 Everyone else'].paid, m['3 Everyone else'].pct_of_total_paid], [1, 9000, 66.5, 7, 4540, 33.5]);
  assert.ok(!m['2 Top 1-5%']);
  m = by(r.use, 'tier'); assert.deepStrictEqual([m['1 Top 1%'].admissions_per_patient, m['1 Top 1%'].ed_visits_per_patient, m['3 Everyone else'].admissions_per_patient, m['3 Everyone else'].ed_visits_per_patient], [2, 0, 0.29, 0.29]);
  assert.deepStrictEqual(r.conditions.map(x => [x.code, x.patients, x.pct_of_top_5]), [['44054006', 1, 100]]);
  // V4, last 12 months: paid p1 9000, p2 240, p5 150 (120+30), p3 0 (the 2024 claim was denied), others 0
  r = await run('high_cost_claimants', 'v4'); m = by(r.share, 'tier'); assert.deepStrictEqual([m['1 Top 1%'].paid, m['3 Everyone else'].paid], [9000, 390]);
  ok('high_cost_claimants');

  // ---- utilization_by_payer. V2 payer over time: medicare p1 p2, commercial p4 p5 p8, multiple p3, self_pay p6, none p7.
  r = await run('utilization_by_payer', 'v2'); m = by(r.by_payer, 'payer');
  assert.deepStrictEqual([m.medicare.patients, m.medicare.ambulatory, m.medicare.emergency, m.medicare.inpatient, m.medicare.ambulatory_per_1000, m.medicare.emergency_per_1000, m.medicare.inpatient_per_1000, m.medicare.encounters_per_patient], [2, 2, 1, 2, 1000, 500, 1000, 2.5]);
  assert.deepStrictEqual([m.commercial.patients, m.commercial.ambulatory, m.commercial.emergency, m.commercial.inpatient, m.commercial.inpatient_per_1000], [3, 3, 0, 1, 333.3]);
  assert.deepStrictEqual([m.multiple_payer_types.patients, m.multiple_payer_types.inpatient, m.self_pay.emergency, m.no_coverage_record.ambulatory], [1, 1, 1, 1]);
  // V4 payer on 2025-01-01, encounters since 2024-01-02: medicare p1 p2 (amb 1 emer 1 imp 2), commercial p5 p8 (amb 2), medicaid p3 (imp 1), self_pay p6, no_active_coverage p4 p7 (amb 1)
  r = await run('utilization_by_payer', 'v4'); m = by(r.by_payer, 'payer');
  assert.deepStrictEqual([m.medicare.patients, m.medicare.ambulatory, m.medicare.emergency, m.medicare.inpatient, m.medicare.encounters_per_patient], [2, 1, 1, 2, 2]);
  assert.deepStrictEqual([m.commercial.patients, m.commercial.ambulatory, m.medicaid.inpatient, m.self_pay.emergency, m.no_active_coverage.patients, m.no_active_coverage.ambulatory], [2, 2, 1, 1, 2, 1]);
  ok('utilization_by_payer');

  // ---- readmission_by_payer (V4). Discharges: p1 03-05 (readmitted 03-20, medicare), p1 03-22 (medicare), p3 09-04 (medicaid), p4 2023-02-06 (commercial).
  r = await run('readmission_by_payer', 'v4'); m = by(r.by_payer, 'payer');
  assert.deepStrictEqual([m.medicare.discharges, m.medicare.patients, m.medicare.readmissions_30d, m.medicare.readmission_rate_pct, m.medicaid.readmissions_30d, m.commercial.discharges, m.commercial.readmission_rate_pct], [2, 1, 1, 50, 0, 1, 0]);
  ok('readmission_by_payer');

  // ---- denials_and_burden. Seven payer x claim type rows; medicaid institutional: 1 of 1 denied, allowed 0 so the patient share is null.
  r = await run('denials_and_burden', 'v2');
  assert.deepStrictEqual(r.by_payer.map(x => `${x.payer}/${x.claim_type}`), ['commercial/institutional', 'commercial/pharmacy', 'commercial/professional', 'medicaid/institutional', 'medicare/institutional', 'medicare/professional', 'self_pay/professional']);
  m = Object.fromEntries(r.by_payer.map(x => [`${x.payer}/${x.claim_type}`, x]));
  assert.deepStrictEqual([m['medicaid/institutional'].denied, m['medicaid/institutional'].denial_rate_pct, m['medicaid/institutional'].patient_share_pct_of_allowed], [1, 100, null]);
  assert.deepStrictEqual([m['medicare/institutional'].claims, m['medicare/institutional'].patient_share, m['medicare/institutional'].patient_share_pct_of_allowed, m['commercial/professional'].patient_share_pct_of_allowed, m['self_pay/professional'].patient_share_pct_of_allowed], [2, 2000, 18.2, 40, 100]);
  r = await run('denials_and_burden', 'v4'); assert.strictEqual(r.by_year.filter(x => x.year === 2024).reduce((a, x) => a + x.claims, 0), 7);
  ok('denials_and_burden');

  // ---- cost_by_condition. Diabetes (44054006): p1 p3 p4. Per patient: claims 5/3, billed 34400/3, allowed 16250/3, paid 13150/3, patient 3100/3; rest (5 patients): 0.8, 300, 232, 78, 154.
  r = await run('cost_by_condition', 'v2', { concept: 'diabetes' }); const w = r.compare.find(x => /^With /.test(x.grp)), rest = r.compare.find(x => /^Everyone else/.test(x.grp));
  assert.deepStrictEqual([w.patients, w.patients_with_claims], [3, 3]); near(w.claims_per_patient, 1.67, 'claims'); near(w.billed_per_patient, 11466.67, 'billed'); near(w.allowed_per_patient, 5416.67, 'allowed'); near(w.paid_per_patient, 4383.33, 'paid'); near(w.patient_share_per_patient, 1033.33, 'patient');
  assert.deepStrictEqual([rest.patients, rest.patients_with_claims, rest.claims_per_patient, rest.billed_per_patient, rest.allowed_per_patient, rest.paid_per_patient, rest.patient_share_per_patient], [5, 3, 0.8, 300, 232, 78, 154]);
  ok('cost_by_condition');

  // ---- no insurance data in scope: every analytic says so in its first section
  const none = view('t_cv0', 't_cl0');
  for (const a of CATALOG.filter(x => x.category === 'Insurance & cost')) for (const mode of ['v2', 'v4']) {
    if (!(mode === 'v2' ? a.v3 : a.v4)) continue;
    const d = (await run(a.id, mode, {}, none)).data[0]; assert.ok(/^No (coverage|claims) data in this scope/.test(d.note), `${a.id} ${mode}: ${d.note}`);
  }
  ok('no coverage / claims data is reported, not an error');
  console.log(`insurance-sql-check.js: all ${n} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
