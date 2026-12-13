'use strict';
// Patterns tracker I1: Coverage and ExplanationOfBenefit import, database overview, cohort criteria per batch and batch delete.
// Starts the real server on a REAL database. PROTOTYPE. Synthetic data only. Runs only when TEST_DATABASE_URL points at a SCRATCH database
// (it drops fhir_*_insi1 tables and empties `cohorts`):  TEST_DATABASE_URL=postgres://... npm run test:insurance
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');
const bundle = require('./fixtures/insurance-bundle.json');
const { claimRow, coverageRow, claimsCovered } = require('./insurance-rows');

test('rows: no patient is ignored; a bare Claim is billed only; a claim with an EOB is not kept twice', () => {
  assert.strictEqual(coverageRow({ resourceType: 'Coverage' }), null);
  assert.strictEqual(claimRow({ resourceType: 'ExplanationOfBenefit' }), null);
  const c = claimRow({ resourceType: 'Claim', patient: { reference: 'urn:uuid:p1' }, type: { coding: [{ code: 'oral' }] }, total: { value: 75, currency: 'USD' } });
  assert.deepStrictEqual([c.patient_id, c.claim_type, c.billed_amount, c.allowed_amount, c.paid_amount, c.patient_amount, c.currency], ['p1', 'other', 75, null, null, null, 'USD']);
  assert.ok(claimsCovered([{ resource: { resourceType: 'ExplanationOfBenefit', claim: { reference: 'Claim/c9' } } }]).has('c9'));
});

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : 'TEST_DATABASE_URL not set (database checks skipped)';
const PW = 'test-import-password', BATCH = 'insi1';
const TYPES = ['patient', 'encounter', 'observation', 'diagnosis', 'procedure', 'immunization', 'medication', 'allergy', 'organization', 'coverage', 'eob'];
let db, server, base;
const clean = async () => { for (const s of [BATCH, 'insold']) for (const t of TYPES) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${s}`); await db.query('DELETE FROM cohorts').catch(() => {}); };
const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-import-password': PW }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });

test.before(async () => {
  if (skip) return;
  db = new Client({ connectionString: DB }); await db.connect(); await clean();
  // a batch imported before I1: it has a patient table and no coverage / claim tables
  await db.query('CREATE TABLE fhir_patient_insold (patient_id VARCHAR(255), gender VARCHAR(50), birth_date DATE, json_content JSONB)');
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DATABASE_URL: DB, PORT: String(port), AUTH_DISABLED: 'true', IMPORT_PASSWORD: PW, DATABASE_READONLY_URL: '', REQUIRE_READONLY: '' }, stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise(r => setTimeout(r, 100)); } }
});
test.after(async () => { if (skip) return; server.kill('SIGKILL'); await clean(); await db.end(); });

test('start-up adds the tables to older batches', { skip }, async () => {
  assert.strictEqual((await db.query('SELECT count(*)::int AS n FROM fhir_eob_insold')).rows[0].n, 0);
  assert.strictEqual((await db.query('SELECT count(*)::int AS n FROM fhir_coverage_insold')).rows[0].n, 0);
});

test('import stores payer, period, claim amounts and the encounter; importing twice adds nothing', { skip }, async () => {
  for (let i = 0; i < 2; i++) {
    const r = await call('POST', '/api/import-fhir', { batchId: BATCH, bundle });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.deepStrictEqual([r.json.imported.coverages, r.json.imported.claims, r.json.imported.skipped], [2, 3, 0]);
  }
  const cov = (await db.query(`SELECT payer_type_code, plan_name, period_start::text AS s FROM fhir_coverage_${BATCH} ORDER BY fhir_resource_id`)).rows;
  assert.deepStrictEqual(cov.map(x => [x.payer_type_code, x.plan_name, x.s]), [['medicare', 'Demo plan', '2024-01-01'], ['commercial', 'Demo plan', '2024-01-01']]);
  const eob = (await db.query(`SELECT encounter_id, claim_type, outcome, payer_type_code, billed_amount::float AS b, allowed_amount::float AS a, paid_amount::float AS p, patient_amount::float AS s FROM fhir_eob_${BATCH} ORDER BY fhir_resource_id`)).rows;
  assert.deepStrictEqual(eob.map(x => Object.values(x)), [
    ['ins-enc1', 'institutional', 'complete', 'medicare', 1000, 800, 650, 150],
    ['ins-enc2', 'pharmacy', 'complete', 'medicare', 40, 40, 30, 10],
    ['ins-enc3', 'professional', 'denied', 'commercial', 200, 0, 0, null]]);
});

test('the overview counts them', { skip }, async () => {
  const one = (await call('GET', `/api/db-overview?batchId=${BATCH}`)).json.overview;
  assert.deepStrictEqual([one.Coverage, one.Claims], [2, 3]);
  const all = (await call('GET', '/api/db-overview')).json;
  const b = all.batches.find(x => x.batchId === BATCH).overview;
  assert.deepStrictEqual([b.Coverage, b.Claims, all.overview.Coverage, all.overview.Claims], [2, 3, 2, 3]);
});

test('cohort criteria may name fhir_coverage and fhir_eob, per batch', { skip }, async () => {
  const criteria_sql = "EXISTS (SELECT 1 FROM fhir_coverage c WHERE c.patient_id = fhir_patient.patient_id AND c.payer_type_code = 'medicare') AND patient_id IN (SELECT patient_id FROM fhir_eob WHERE paid_amount > 100)";
  const made = await call('POST', '/api/cohorts', { name: 'Medicare', criteria_sql, population_scope: `batch:${BATCH}` });
  assert.ok(made.status < 300, JSON.stringify(made.json));
  const d = await call('GET', '/api/demographics/population-details');
  assert.strictEqual(d.status, 200, JSON.stringify(d.json));
  assert.strictEqual(d.json.total_patients, 1);
  assert.deepStrictEqual([d.json.counts.coverages.records, d.json.counts.claims.records], [1, 2]);
  // the analytics scope (Pattern Builder context) rewrites the same names
  const ctx = await call('GET', '/api/pbuilder/context');
  assert.strictEqual(ctx.status, 200, JSON.stringify(ctx.json));
});

test('deleting the batch drops both tables', { skip }, async () => {
  assert.strictEqual((await call('DELETE', `/api/batches/${BATCH}`)).status, 200);
  const left = (await db.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name IN ('fhir_coverage_${BATCH}', 'fhir_eob_${BATCH}')`)).rows[0].n;
  assert.strictEqual(left, 0);
});
