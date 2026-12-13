'use strict';
// FHIR_EMR_INTEGRATION.md EMR-2: cohorts and disease modules on EMR-shaped rows. Starts the real server on a REAL database. PROTOTYPE. Synthetic data only.
// Runs only when TEST_DATABASE_URL points at a SCRATCH database (it drops and creates fhir_*_emr tables and empties `cohorts`):
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/cohort_test npm run test:emr-rows
// emr-feed.fixture.json is a copy of the case app's test fixture: the json_content of every row the EMR projector wrote (de-identified, SNOMED-only
// conditions, blood pressure component rows, year-only birth dates, one SNOMED CT vaccine). The app refuses to import into `emr` (EMR-1), so the rows
// are imported by this app's own route under another name and the tables renamed.
// A test marked KNOWN GAP asserts what the app does TODAY. When the gap is fixed it fails: change the expected number then. (None open since S3.06b3.)
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');
const { resources } = require('./emr-feed.fixture.json');

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : 'TEST_DATABASE_URL not set (database checks skipped)';
const PW = 'test-import-password', ASOF = '2026-12-01';
const TYPES = ['patient', 'encounter', 'observation', 'diagnosis', 'procedure', 'immunization', 'medication', 'allergy', 'organization', 'coverage', 'eob'];
const ofType = (t) => resources.filter((r) => r.resourceType === t);
const withDx = (code) => new Set(ofType('Condition').filter((r) => r.code.coding[0].code === code).map((r) => r.subject.reference.slice('Patient/'.length)));
const DM = withDx('44054006'), HTN = withDx('38341003');
let db, server, base;

const clean = async () => { for (const s of ['emr', 'emrsrc']) for (const t of TYPES) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${s}`); };
const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-import-password': PW }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
// The run route always applies the active cohort, if there is one
const run = async (id, mode) => {
  const r = await call('POST', '/api/analytics/catalog/run', { id, mode, batchId: 'emr', asOf: ASOF });
  assert.strictEqual(r.status, 200, `${id} ${mode}: ${JSON.stringify(r.json).slice(0, 300)}`);
  return (name) => r.json.sections.find((s) => s.name === name).rows;
};

test.before(async () => {
  if (skip) return;
  db = new Client({ connectionString: DB }); await db.connect(); await clean();
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DATABASE_URL: DB, PORT: String(port), AUTH_DISABLED: 'true', IMPORT_PASSWORD: PW, DATABASE_READONLY_URL: '', REQUIRE_READONLY: '' }, stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)); } }
  await db.query('DELETE FROM cohorts');
  const imp = await call('POST', '/api/import-fhir', { batchId: 'emrsrc', bundle: resources });
  assert.strictEqual(imp.status, 200, JSON.stringify(imp.json));
  for (const t of TYPES) await db.query(`ALTER TABLE IF EXISTS fhir_${t}_emrsrc RENAME TO fhir_${t}_emr`);
});
test.after(async () => { if (skip) return; server.kill('SIGKILL'); await db.query('DELETE FROM cohorts'); await clean(); await db.end(); });

test('SNOMED-only conditions: dm2 and htn modules count the right patients in V2 and V4', { skip }, async () => {
  assert.ok(DM.size > 0 && HTN.size > 0);
  for (const mode of ['v2', 'v4']) {
    assert.strictEqual((await run('dm2_overview', mode))('denominator')[0].patients, DM.size);
    assert.strictEqual((await run('htn_overview', mode))('denominator')[0].patients, HTN.size);
    assert.strictEqual((await run('dm2_htn_overview', mode))('denominator')[0].patients, [...DM].filter((p) => HTN.has(p)).length);
  }
});

test('component rows: blood pressure control reads systolic and diastolic from the derived rows', { skip }, async () => {
  for (const mode of ['v2', 'v4']) {
    const at = (await run('htn_control', mode))('at_goal')[0];
    assert.deepStrictEqual([at.cohort, at.with_result], [HTN.size, HTN.size]);
    const bp = (await run('htn_monitoring', mode))('items').find((r) => r.item === 'Blood pressure');
    assert.strictEqual(bp[mode === 'v2' ? 'patients_done' : 'patients_done_ever'], HTN.size);
  }
});

test('year-only birth dates are stored as 1 January and every patient gets an age band', { skip }, async () => {
  const rows = (await db.query("SELECT to_char(birth_date, 'MM-DD') AS md FROM fhir_patient_emr")).rows;
  assert.strictEqual(rows.length, ofType('Patient').length);
  assert.ok(rows.every((r) => r.md === '01-01'));
  const bands = (await run('dm2_overview', 'v4'))('age_sex');
  assert.strictEqual(bands.reduce((n, r) => n + r.patients, 0), DM.size);
  assert.ok(bands.every((r) => /\d/.test(r.age_band)));
});

test('a cohort on the EMR batch counts its patients', { skip }, async () => {
  const made = await call('POST', '/api/cohorts', { name: 'EMR diabetes', population_scope: 'batch:emr', criteria_sql: "patient_id IN (SELECT patient_id FROM fhir_diagnosis WHERE code = '44054006')" });
  assert.strictEqual(made.status, 200, JSON.stringify(made.json));
  assert.strictEqual((await run('dm2_overview', 'v4'))('denominator')[0].patients, DM.size);
  assert.strictEqual((await run('htn_overview', 'v4'))('denominator')[0].patients, [...HTN].filter((p) => DM.has(p)).length);
  await db.query('DELETE FROM cohorts');   // later tests count the whole batch
});

test('RxNorm ingredient codes: metformin and the ACE inhibitor are counted for the patients who have them', { skip }, async () => {
  const on = (code) => new Set(ofType('MedicationStatement').filter((r) => r.medicationCodeableConcept.coding[0].code === code).map((r) => r.subject.reference.slice('Patient/'.length)));
  const metformin = on('6809'), lisinopril = on('29046');
  assert.ok(metformin.size > 0 && lisinopril.size > 0);
  for (const mode of ['v2', 'v4']) for (const [id, cls, drug, cohort] of [['dm2_treatment', 'metformin', metformin, DM], ['htn_treatment', 'acei', lisinopril, HTN]]) {
    const rows = (await run(id, mode))('by_class');
    assert.strictEqual(rows.find((r) => r.drug_class === cls).patients, [...cohort].filter((p) => drug.has(p)).length, `${id} ${mode}`);
    assert.ok(rows.filter((r) => r.drug_class !== cls).every((r) => r.patients === 0), `${id} ${mode}: another class counted`);
  }
});

test('vaccination coverage counts the SNOMED CT influenza vaccine (draft code, S3.06b3) as well as CVX', { skip }, async () => {
  assert.strictEqual(ofType('Immunization')[0].vaccineCode.coding[0].system, 'http://snomed.info/sct');
  assert.strictEqual((await db.query('SELECT vaccine_code FROM fhir_immunization_emr')).rows[0].vaccine_code, '46233009');
  const flu = (await run('vaccination_coverage', 'v4'))('recent').find((r) => r.vaccine === 'influenza');
  assert.strictEqual(flu.vaccinated, ofType('Immunization').length);   // one vaccine in the feed, one patient
  const ever = (await run('vaccination_coverage', 'v3'))('coverage').find((r) => r.vaccine === 'influenza');
  assert.strictEqual(ever.vaccinated, flu.vaccinated);
  // the other vaccines are not touched by the influenza code
  const rest = (await run('vaccination_coverage', 'v4'))('recent').filter((r) => r.vaccine !== 'influenza');
  assert.ok(rest.every((r) => r.vaccinated === 0));
});
