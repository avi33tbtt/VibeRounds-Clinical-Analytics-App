'use strict';
// S7.09c4c: GET /api/cohorts/:id/specs on the REAL server and a REAL database. PROTOTYPE. Synthetic data only.
// Runs only when TEST_DATABASE_URL points at a SCRATCH database (it creates and drops fhir_*_specroute tables and empties `cohorts`):
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/cohort_test node --test cohort-specs-routes.test.js
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : 'TEST_DATABASE_URL not set (database checks skipped)';
const PW = 'test-import-password', BATCH = 'specroute', TYPES = ['patient', 'encounter', 'observation', 'diagnosis', 'procedure', 'immunization', 'medication', 'allergy', 'organization', 'coverage', 'eob'];
const LOINC = 'http://loinc.org', SNOMED = 'http://snomed.info/sct';
const cc = (s, c) => ({ coding: [{ system: s, code: c }] });
const res = [];
const add = (id, ...rs) => { res.push({ resourceType: 'Patient', id, gender: 'female', birthDate: '1970-01-01' }); rs.forEach((r, i) => res.push({ subject: { reference: `Patient/${id}` }, id: `${id}-r${i}`, ...r })); };
const hba1c = { resourceType: 'Observation', status: 'final', code: cc(LOINC, '4548-4'), effectiveDateTime: '2026-11-01', valueQuantity: { value: 8.1, unit: '%' } };
const dm2 = { resourceType: 'Condition', code: cc(SNOMED, '44054006'), onsetDateTime: '2020-01-01' };
add('sx1', hba1c, dm2); add('sx2', hba1c); add('sx3', dm2); add('sx4');   // ready, partial, missing, missing
let db, procs = [];
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const clean = async () => { for (const t of TYPES) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${BATCH}`); await db.query('DELETE FROM cohorts').catch(() => {}); };
async function serve(env) {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const p = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DATABASE_URL: DB, PORT: String(port), AUTH_DISABLED: 'true', IMPORT_PASSWORD: PW, DATABASE_READONLY_URL: '', REQUIRE_READONLY: '', SLICES_DEMO: '', ...env }, stdio: 'ignore' });
  procs.push(p);
  for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise(r => setTimeout(r, 100)); } }
  const get = async path => { const r = await fetch(base + path); return { status: r.status, json: await r.json().catch(() => null) }; };
  const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-import-password': PW }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  return { get, post };
}
let demo, plain, whole, mine;
test.before(async () => {
  if (skip) return;
  db = new Client({ connectionString: DB }); await db.connect(); await clean();
  demo = await serve({ SLICES_DEMO: 'true' });
  const imp = await demo.post('/api/import-fhir', { batchId: BATCH, bundle: res });
  assert.strictEqual(imp.status, 200, JSON.stringify(imp.json));
  whole = (await demo.post('/api/cohorts', { name: 'Everyone', population_scope: `batch:${BATCH}` })).json.cohort;
  mine = (await demo.post('/api/cohorts', { name: 'Four', population_scope: `batch:${BATCH}`, criteria_sql: "patient_id IN ('sx1', 'sx2', 'sx3', 'sx4')" })).json.cohort;
  plain = await serve({});
});
test.after(async () => { if (skip) return; procs.forEach(p => p.kill('SIGKILL')); await clean(); await db.end(); });

test('a cohort with no criteria counts every patient of its population; the cohort is named, patients are not', { skip }, async () => {
  const r = await demo.get(`/api/cohorts/${whole.id}/specs`);
  assert.strictEqual(r.status, 200);
  const x = r.json.result, c = x.specs[0].counts;
  assert.deepStrictEqual([x.format, x.patients, x.cohort, x.suffixes], ['cohort-spec-count/1', 4, { id: whole.id, name: 'Everyone' }, [BATCH]]);
  assert.deepStrictEqual([c.ready, c.partial, c.missing], [1, 1, 2]);
  assert.ok(!/sx1|sx2|8\.1|4548-4|2026-11-01|Patient\//.test(JSON.stringify(r.json)));
});

test('the cohort criteria narrow the patients (checked per batch on the read-only pool)', { skip }, async () => {
  const one = (await demo.post('/api/cohorts', { name: 'Only sx1 and sx3', population_scope: `batch:${BATCH}`, criteria_sql: "patient_id IN ('sx1', 'sx3')" })).json.cohort;
  const x = (await demo.get(`/api/cohorts/${one.id}/specs`)).json.result;
  assert.deepStrictEqual([x.patients, x.specs[0].counts.ready, x.specs[0].counts.partial, x.specs[0].counts.missing], [2, 1, 0, 1]);
  const none = (await demo.post('/api/cohorts', { name: 'Nobody', population_scope: `batch:${BATCH}`, criteria_sql: "patient_id = 'zz-nobody'" })).json.cohort;
  assert.strictEqual((await demo.get(`/api/cohorts/${none.id}/specs`)).json.result.patients, 0);
});

test('without SLICES_DEMO nothing draft is used', { skip }, async () => {
  const x = (await plain.get(`/api/cohorts/${mine.id}/specs`)).json.result;
  assert.deepStrictEqual([x.demo, x.specs[0].counts.ready, x.specs[0].counts.missing], [false, 0, 4]);
});

test('refusals: unknown or odd id, unusable criteria, cohort without its population; fixed text, never the stored text', { skip }, async () => {
  assert.deepStrictEqual([(await demo.get('/api/cohorts/999999/specs')).status, (await demo.get('/api/cohorts/abc/specs')).json.code], [404, 'NO_COHORT']);
  const bad = await db.query("INSERT INTO cohorts (name, criteria_sql, population_scope, is_active) VALUES ('Bad', 'ZzSecret; DROP TABLE cohorts', $1, FALSE) RETURNING id", [`batch:${BATCH}`]);
  const b = await demo.get(`/api/cohorts/${bad.rows[0].id}/specs`);
  assert.deepStrictEqual([b.status, b.json.code], [400, 'BAD_CRITERIA']); assert.ok(!JSON.stringify(b.json).includes('ZzSecret'));
  const gone = await db.query("INSERT INTO cohorts (name, population_scope, is_active) VALUES ('Gone', 'batch:nothere', FALSE) RETURNING id");
  const g = await demo.get(`/api/cohorts/${gone.rows[0].id}/specs`);
  assert.deepStrictEqual([g.status, g.json.code], [409, 'COHORT_ORPHANED']);
  assert.ok((await db.query('SELECT 1 FROM cohorts WHERE name = $1', ['Bad'])).rows.length === 1);   // nothing was written or dropped
});
