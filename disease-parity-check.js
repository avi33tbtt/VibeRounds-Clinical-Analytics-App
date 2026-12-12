/*
 * disease-parity-check.js - OPTIONAL check that the cohort analytics give the same answer for one patient as the case app
 * (docs/CASE_COHORT_PARITY.md, sections 4.1 to 4.3 and the at-or-below goal). Not part of `npm test`, not a dependency.
 *
 *   npm install --no-save @electric-sql/pglite
 *   CASE_APP_DIR=/path/to/VibeRounds-Case-Based-Clinical-Analytics-App node disease-parity-check.js
 *
 * For every combination of HbA1c, age and eGFR (and for every systolic and diastolic pair, with both goals) it plants ONE patient in an
 * in-memory Postgres, runs dm2_control or htn_control (V4) and compares the band and the "at goal" answer with the case app's own
 * functions (bandOf, targetFor, ageAt, bpStage, atBpGoal), loaded from CASE_APP_DIR. Without CASE_APP_DIR only the fixed expected
 * answers below are checked. Demo thresholds, clinician review needed. Synthetic data only.
 */
'use strict';
const assert = require('assert');
const path = require('path');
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
  const catalog = [];
  dm.register({ def: (a) => catalog.push(a), S }, dm.loadProfiles());
  const get = (id) => catalog.find((x) => x.id === id);
  const ctx = { with: WITH };
  let n = 0; const ok = (m) => { n++; if (process.env.VERBOSE) console.log('  ok  ' + m); };

  const caseDir = process.env.CASE_APP_DIR;
  const C = caseDir ? require(path.resolve(caseDir, 'case-dm-htn.js')) : null;
  console.log(C ? `cross-checking against the case app in ${caseDir}` : 'CASE_APP_DIR not set: fixed expected answers only');

  const reset = () => db.exec('DELETE FROM t_p; DELETE FROM t_dx; DELETE FROM t_ob;');
  const run = async (id, params) => {
    const out = {};
    for (const s of get(id).v4(params || {}, ctx)) { const qq = new Q(); out[s.name] = (await db.query(s.sql(qq), qq.params)).rows; }
    return out;
  };
  const bandOfCohort = (rows) => rows.filter((x) => x.band !== 'no result').map((x) => x.band)[0];

  // ---- DM2: band, per-patient target, at or below ----
  const A1C = [6.9, 7.0, 7.5, 7.99, 8.0, 8.5, 8.99, 9.0, 9.01, 10];
  const BIRTH = { young: '1990-06-01', old: '1940-06-01', edge75: '1949-12-31', justUnder75: '1950-01-01' };   // age 75 on 2024-12-31 is the relaxed edge
  const EGFR = [null, 25, 29.9, 30, 50];
  const CODE = [null, 'N18.4', 'N18.5', 'N18.3'];
  let dmRuns = 0;
  for (const a1c of A1C) for (const [bk, birth] of Object.entries(BIRTH)) for (const egfr of EGFR) for (const code of CODE) {
    if (code && egfr !== null && egfr !== 50) continue;   // keep the grid small: a code is tried with no eGFR or a normal one
    await reset();
    await db.query("INSERT INTO t_p VALUES ('p1','F',$1::date)", [birth]);
    await db.query("INSERT INTO t_dx VALUES ('p1','44054006','x','2015-01-01','{}')");
    if (code) await db.query("INSERT INTO t_dx VALUES ('p1',$1,'x','2020-01-01','{}')", [code]);
    await db.query("INSERT INTO t_ob VALUES ('p1','4548-4','x',$1::numeric,'%','2024-06-01','{}')", [a1c]);
    if (egfr !== null) await db.query("INSERT INTO t_ob VALUES ('p1','33914-3','x',$1::numeric,'u','2024-06-01','{}')", [egfr]);
    const r = await run('dm2_control');
    const cohortBand = bandOfCohort(r.bands), cohortAtGoal = r.at_goal[0].at_goal === 1;
    const age = 2024 - Number(birth.slice(0, 4)) - ('12-31' < birth.slice(5) ? 1 : 0);
    const advanced = /^N18\.[456]/.test(code || '') || (egfr !== null && egfr < 30);
    const target = age >= 75 || advanced ? 8 : 7;
    const wantBand = a1c < 7 ? '<7.0' : a1c < 8 ? '7.0 to <8.0' : a1c <= 9 ? '8.0 to 9.0' : '>9.0', wantAtGoal = a1c <= target;
    const tag = `dm2 hba1c ${a1c}, born ${birth}, eGFR ${egfr}, code ${code}`;
    assert.strictEqual(cohortBand, wantBand, `${tag}: band ${cohortBand} (expected ${wantBand})`);
    assert.strictEqual(cohortAtGoal, wantAtGoal, `${tag}: at goal ${cohortAtGoal} (expected ${wantAtGoal}, target ${target})`);
    if (C) {
      assert.strictEqual(cohortBand, C.bandOf(a1c), `${tag}: cohort band differs from the case app`);
      const t = C.targetFor(C.ageAt(birth, AS_OF), advanced).value;
      assert.strictEqual(t, target, `${tag}: case target ${t} differs from ${target}`);
      assert.strictEqual(cohortAtGoal, a1c <= t, `${tag}: cohort at-goal differs from the case app`);
    }
    dmRuns++;
  }
  ok(`dm2 control: ${dmRuns} single-patient runs: band (9.0 inclusive), per-patient target (age 75, eGFR below 30, N18.4 to N18.6) and at-or-below agree${C ? ' with the case app' : ''}`);

  // ---- HTN: stage by either reading, goal 130/80 and 140/90 ----
  const SBP = [110, 118, 119, 120, 125, 129, 130, 135, 139, 140, 150, 180];
  const DBP = [60, 70, 79, 80, 85, 89, 90, 95, 120];
  let htnRuns = 0;
  for (const s of SBP) for (const d of DBP) {
    await reset();
    await db.query("INSERT INTO t_p VALUES ('p1','F','1970-01-01')");
    await db.query("INSERT INTO t_dx VALUES ('p1','38341003','x','2015-01-01','{}')");
    await db.query("INSERT INTO t_ob VALUES ('p1','8480-6','x',$1::numeric,'mm[Hg]','2024-06-01','{}')", [s]);
    await db.query("INSERT INTO t_ob VALUES ('p1','8462-4','x',$1::numeric,'mm[Hg]','2024-06-01','{}')", [d]);
    for (const goal of ['130/80', '140/90']) {
      const r = await run('htn_control', goal === '130/80' ? {} : { bpGoal: goal });
      const cohortBand = bandOfCohort(r.bands), cohortAtGoal = r.at_goal[0].at_goal === 1;
      const gs = goal === '130/80' ? [130, 80] : [140, 90];
      const wantStage = (s >= 140 || d >= 90) ? 'stage 2' : (s >= 130 || d >= 80) ? 'stage 1' : s >= 120 ? 'elevated' : 'normal';
      const tag = `htn ${s}/${d} goal ${goal}`;
      assert.strictEqual(cohortBand, wantStage, `${tag}: stage ${cohortBand} (expected ${wantStage})`);
      assert.strictEqual(cohortAtGoal, s < gs[0] && d < gs[1], `${tag}: at goal ${cohortAtGoal}`);
      if (C) {
        const caseStage = C.bpStage(s, d);
        if (!/^severe/.test(caseStage)) assert.strictEqual(cohortBand, caseStage, `${tag}: cohort stage differs from the case app`);   // "severe" (above 180/120) is a case-only label: the cohort keeps stage 2
        assert.strictEqual(cohortAtGoal, C.atBpGoal(s, d, goal), `${tag}: cohort at-goal differs from the case app`);
      }
      htnRuns++;
    }
  }
  ok(`htn control: ${htnRuns} single-patient runs: stage by either reading and goal 130/80 or 140/90 agree${C ? ' with the case app' : ''}`);

  // ---- care gaps follow the same per-patient goal ----
  await reset();
  await db.query("INSERT INTO t_p VALUES ('old','F','1940-01-01'), ('young','F','1990-01-01')");
  await db.query("INSERT INTO t_dx VALUES ('old','44054006','x','2015-01-01','{}'), ('young','44054006','x','2015-01-01','{}')");
  await db.query("INSERT INTO t_ob VALUES ('old','4548-4','x',7.8,'%','2024-06-01','{}'), ('young','4548-4','x',7.8,'%','2024-06-01','{}')");
  const g = await run('dm2_care_gaps');
  const above = g.gaps.find((x) => /above goal/i.test(x.gap) && !/no .* result|2 or more/i.test(x.gap));
  assert.ok(above && above.patients === 1, 'care gaps: of two patients with HbA1c 7.8 only the young one (target 7) is above goal; the 84-year-old (target 8) is not');
  ok('dm2 care gaps: above goal uses the per-patient target (7.8% is a gap at age 35, not at age 84)');

  console.log(`${n} parity checks passed (${dmRuns + htnRuns} single-patient runs)${C ? ' against the case app' : ''}`);
}
main().catch((e) => { console.error('PARITY CHECK FAILED:', e.message); process.exit(1); });
