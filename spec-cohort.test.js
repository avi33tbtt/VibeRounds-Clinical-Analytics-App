'use strict';
// S7.09c4b: which analytics specs a population can feed, read from fhir_*_<suffix> tables. Real server import on a REAL database. PROTOTYPE. Synthetic data only.
// Runs only when TEST_DATABASE_URL points at a SCRATCH database (it creates and drops fhir_*_speccount tables):
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/cohort_test node --test spec-cohort.test.js
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');
const { resources: feed } = require('./emr-feed.fixture.json');
const { countPopulationSpecs } = require('./spec-cohort');
const { countSpecs } = require('./spec-check');
const { extractBundle } = require('./connectome/fhir/extract');

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : 'TEST_DATABASE_URL not set (database checks skipped)';
const PW = 'test-import-password', BATCH = 'speccount', TYPES = ['patient', 'encounter', 'observation', 'diagnosis', 'procedure', 'immunization', 'medication', 'allergy', 'organization', 'coverage', 'eob'];
const LOINC = 'http://loinc.org', SNOMED = 'http://snomed.info/sct';
const cc = (s, c) => ({ coding: [{ system: s, code: c }] });
// four extra patients: HbA1c with DM2 (ready), HbA1c only (partial), DM2 only (missing), nothing (missing)
const extra = [];
const add = (id, ...rs) => { extra.push({ resourceType: 'Patient', id, gender: 'female', birthDate: '1970-01-01' }); rs.forEach((r, i) => extra.push({ subject: { reference: `Patient/${id}` }, id: `${id}-r${i}`, ...r })); };
const hba1c = { resourceType: 'Observation', status: 'final', code: cc(LOINC, '4548-4'), effectiveDateTime: '2026-11-01', valueQuantity: { value: 8.1, unit: '%' } };
const dm2 = { resourceType: 'Condition', code: cc(SNOMED, '44054006'), onsetDateTime: '2020-01-01' };
add('sx1', hba1c, dm2); add('sx2', hba1c); add('sx3', dm2); add('sx4');
const all = [...feed, ...extra];
const D = { demo: true };
const asBundles = () => {   // the same patients, one Bundle each, through the Bundle path
  const ids = all.filter(r => r.resourceType === 'Patient').map(r => r.id);
  return ids.map(id => extractBundle({ resourceType: 'Bundle', entry: all.filter(r => r.id === id && r.resourceType === 'Patient' || (r.subject && r.subject.reference === `Patient/${id}`)).map(resource => ({ resource })) }).items);
};
let db, server, base, pool, seen;
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const clean = async () => { for (const t of TYPES) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${BATCH}`); };

test.before(async () => {
  if (skip) return;
  db = new Client({ connectionString: DB }); await db.connect(); await clean();
  seen = [];   // every statement the module sends
  pool = { query: (text, params) => { seen.push(text); return db.query(text, params); } };
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DATABASE_URL: DB, PORT: String(port), AUTH_DISABLED: 'true', IMPORT_PASSWORD: PW, DATABASE_READONLY_URL: '', REQUIRE_READONLY: '' }, stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise(r => setTimeout(r, 100)); } }
  const r = await fetch(base + '/api/import-fhir', { method: 'POST', headers: { 'content-type': 'application/json', 'x-import-password': PW }, body: JSON.stringify({ batchId: BATCH, bundle: all }) });
  assert.strictEqual(r.status, 200, await r.text());
});
test.after(async () => { if (skip) return; server.kill('SIGKILL'); await clean(); await db.end(); });

test('counts from the tables equal the Bundle path on the same patients, and the extra patients land as planned', { skip }, async () => {
  const r = await countPopulationSpecs(pool, `batch:${BATCH}`, D);
  const want = countSpecs(asBundles(), D);
  assert.deepStrictEqual(r.specs, want.specs);
  assert.strictEqual(r.patients, 8);
  const c = r.specs.find(s => s.id === 'dm.hba1c-recency').counts;
  assert.strictEqual(c.ready + c.partial + c.missing, 8);   // the patient with no rows counts too
  const mine = (await countPopulationSpecs(pool, `batch:${BATCH}`, { demo: true, patientIds: new Set(['sx1', 'sx2', 'sx3', 'sx4']) })).specs[0].counts;
  assert.deepStrictEqual([mine.ready, mine.partial, mine.missing], [1, 1, 2]);   // HbA1c + DM2; HbA1c only; DM2 only and nothing
  assert.deepStrictEqual([r.population, r.suffixes], [`batch:${BATCH}`, [BATCH]]);
});

test('a group key covers the batch; without demo nothing draft is used; patientIds keeps only those patients', { skip }, async () => {
  const g = await countPopulationSpecs(pool, `group:${BATCH}`, D);
  assert.strictEqual(g.patients, 8);
  const n = await countPopulationSpecs(pool, `batch:${BATCH}`, {});
  assert.deepStrictEqual([n.demo, n.specs[0].counts.ready, n.specs[0].counts.missing], [false, 0, 8]);
  const some = await countPopulationSpecs(pool, `batch:${BATCH}`, { demo: true, patientIds: new Set(['sx1', 'sx3']) });
  const c = some.specs[0].counts;
  assert.deepStrictEqual([some.patients, c.ready, c.partial, c.missing], [2, 1, 0, 1]);
});

test('a population that does not exist is refused with a code; the answer holds counts only; only SELECT is sent', { skip }, async () => {
  await assert.rejects(countPopulationSpecs(pool, 'batch:nothere', D), e => e.code === 'no-population');
  await assert.rejects(countPopulationSpecs(pool, '', D), e => e.code === 'no-population');
  const text = JSON.stringify(await countPopulationSpecs(pool, `batch:${BATCH}`, D));
  assert.ok(!/sx1|sx2|8\.1|4548-4|2026-11-01|Patient\//.test(text));
  assert.ok(seen.length > 0 && seen.every(q => /^\s*SELECT\b/i.test(q)));
});
