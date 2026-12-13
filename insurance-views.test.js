'use strict';
// Patterns tracker I3: the cv / cl views on a REAL database, through the real server. PROTOTYPE. Synthetic data only.
// Runs only when TEST_DATABASE_URL points at a SCRATCH database (drops fhir_*_insv1 / insv2 tables, empties `cohorts`).
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');
const bundle = require('./fixtures/insurance-bundle.json');

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : 'TEST_DATABASE_URL not set (database checks skipped)';
const PW = 'test-import-password';
const TYPES = ['patient', 'encounter', 'observation', 'diagnosis', 'procedure', 'immunization', 'medication', 'allergy', 'organization', 'coverage', 'eob'];
let db, server, base;
const clean = async () => { for (const s of ['insv1', 'insv2']) for (const t of TYPES) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${s}`); await db.query('DELETE FROM cohorts').catch(() => {}); };
const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-import-password': PW }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const run = (sql, mode, batchId = 'insv1') => call('POST', '/api/analytics/custom/run', { sql, mode, batchId });
const rows = r => { assert.strictEqual(r.status, 200, JSON.stringify(r.json)); return r.json.sections[0].rows; };

test.before(async () => {
  if (skip) return;
  db = new Client({ connectionString: DB }); await db.connect(); await clean();
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DATABASE_URL: DB, PORT: String(port), AUTH_DISABLED: 'true', IMPORT_PASSWORD: PW, DATABASE_READONLY_URL: '', REQUIRE_READONLY: '' }, stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise(r => setTimeout(r, 100)); } }
  assert.strictEqual((await call('POST', '/api/import-fhir', { batchId: 'insv1', bundle })).status, 200);
  // a second upload chunk: a bare Claim whose ExplanationOfBenefit is already stored
  await db.query(`UPDATE fhir_eob_insv1 SET json_content = jsonb_set(json_content, '{claim}', '{"reference":"Claim/c1"}') WHERE fhir_resource_id = 'ins-eob1'`);
  const claim = { resourceType: 'Claim', id: 'c1', patient: { reference: 'Patient/ins-p1' }, total: { value: 999 } };
  assert.strictEqual((await call('POST', '/api/import-fhir', { batchId: 'insv1', bundle: [claim] })).status, 200);
  assert.strictEqual((await call('POST', '/api/import-fhir', { batchId: 'insv2', bundle: [{ resourceType: 'Patient', id: 'x1' }] })).status, 200);
});
test.after(async () => { if (skip) return; server.kill('SIGKILL'); await clean(); await db.end(); });

test('V2 counts patients by payer; V4 reads dates; a claim sent twice counts once', { skip }, async () => {
  const byPayer = rows(await run('SELECT payer_type_code, count(DISTINCT patient_id)::int AS patients FROM cv GROUP BY 1 ORDER BY 1', 'v2'));
  assert.deepStrictEqual(byPayer.map(r => [r.payer_type_code, r.patients]), [['commercial', 1], ['medicare', 1]]);
  const money = rows(await run("SELECT count(*)::int AS claims, sum(billed_amount)::float AS billed, count(*) FILTER (WHERE outcome = 'denied')::int AS denied FROM cl", 'v2'));
  assert.deepStrictEqual(money[0], { claims: 3, billed: 1240, denied: 1 });
  assert.strictEqual(rows(await run('SELECT count(*)::int AS n FROM cl WHERE service_start >= DATE \'2025-01-01\'', 'v4'))[0].n, 3);
});

test('the views follow the active cohort, and a batch with no insurance data is empty, not an error', { skip }, async () => {
  assert.strictEqual(rows(await run('SELECT count(*)::int AS n FROM cl', 'v2', 'insv2'))[0].n, 0);
  assert.ok((await call('POST', '/api/cohorts', { name: 'one', criteria_sql: "patient_id = 'ins-p2'", population_scope: 'batch:insv1' })).status < 300);
  assert.deepStrictEqual(rows(await run('SELECT (SELECT count(*) FROM cv)::int AS cv, (SELECT count(*) FROM cl)::int AS cl', 'v2'))[0], { cv: 1, cl: 1 });
});

test('V1 / V3 / V5 refuse the views with the reason; readiness lists coverage and claims', { skip }, async () => {
  for (const m of ['v1', 'v3', 'v5']) { const r = await run('SELECT count(*) FROM cl', m); assert.strictEqual(r.status, 400); assert.match(r.json.error, /coded by construction/); }
  await db.query('DELETE FROM cohorts');   // an active cohort would decide the population
  const p = await call('POST', '/api/readiness/profile', { batchId: 'insv2' });
  assert.strictEqual(p.status, 200, JSON.stringify(p.json));
  const text = JSON.stringify(p.json);
  assert.match(text, /No coverage data/); assert.match(text, /No claims data/);
});
