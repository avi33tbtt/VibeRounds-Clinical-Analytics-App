'use strict';
// FHIR_EMR_INTEGRATION.md EMR-1: the batch names `emr` and `emr_<number>` are refused for import and delete. Starts the real server on a REAL database.
// PROTOTYPE. Synthetic data only. Runs only when TEST_DATABASE_URL points at a SCRATCH database (it drops and creates fhir_* tables ending _emr and _emrx):
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/cohort_test npm run test:reserved
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : 'TEST_DATABASE_URL not set (database checks skipped)';
let db, server, base;
const PW = 'test-import-password';
const TYPES = ['patient', 'encounter', 'observation', 'diagnosis', 'procedure', 'immunization', 'medication', 'allergy', 'organization', 'coverage', 'eob'];
const clean = async () => { for (const s of ['emr', 'emr_2', 'emrx']) for (const t of TYPES) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${s}`); };
const tables = async () => (await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'fhir\\_%\\_emr%' ORDER BY 1")).rows.map((r) => r.table_name);
const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-import-password': PW }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const bundle = { resourceType: 'Bundle', entry: [{ resource: { resourceType: 'Patient', id: 'syn-reserved-1', gender: 'female' } }] };
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });

test.before(async () => {
  if (skip) return;
  db = new Client({ connectionString: DB }); await db.connect(); await clean();
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DATABASE_URL: DB, PORT: String(port), AUTH_DISABLED: 'true', IMPORT_PASSWORD: PW, DATABASE_READONLY_URL: '', REQUIRE_READONLY: '' }, stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)); } }
});
test.after(async () => { if (skip) return; server.kill('SIGKILL'); await clean(); await db.end(); });

test('import into a reserved name is refused in any spelling and makes no table', { skip }, async () => {
  for (const batchId of ['emr', 'EMR', ' Emr ', 'emr-3', 'emr_12', '__emr__']) {
    const r = await call('POST', '/api/import-fhir', { batchId, bundle });
    assert.deepStrictEqual([r.status, r.json?.code], [403, 'BATCH_RESERVED'], batchId);
  }
  assert.deepStrictEqual(await tables(), []);
});

test('deleting the EMR batch or group is refused and the feed tables and rows stay', { skip }, async () => {
  for (const s of ['emr', 'emr_2']) await db.query(`CREATE TABLE fhir_patient_${s} (fhir_resource_id text); INSERT INTO fhir_patient_${s} VALUES ('pt-1')`);
  for (const p of ['/api/batches/emr', '/api/batches/EMR', '/api/batches/emr-2', '/api/batch-groups/emr', '/api/batch-groups/Emr']) {
    const r = await call('DELETE', p);
    assert.deepStrictEqual([r.status, r.json?.code], [403, 'BATCH_RESERVED'], p);
  }
  assert.deepStrictEqual(await tables(), ['fhir_patient_emr', 'fhir_patient_emr_2']);
  assert.strictEqual((await db.query('SELECT count(*)::int AS n FROM fhir_patient_emr')).rows[0].n, 1);
});

test('a name that only starts with emr still imports and deletes', { skip }, async () => {
  const r = await call('POST', '/api/import-fhir', { batchId: 'emrx', bundle });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.strictEqual((await call('DELETE', '/api/batches/emrx')).status, 200);
});
