'use strict';
// S34.15e: the importer takes the synthetic ABDM document bundles (synthetic-abdm.js, one per hiType per patient) through POST /api/import-fhir.
// PROTOTYPE. Synthetic data only. Runs only when TEST_DATABASE_URL points at a SCRATCH database (it creates and drops fhir_*_abdmt tables):
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/cohort_test npm run test:abdm
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');
const { generateBundle } = require('./synthetic');

const DB = process.env.TEST_DATABASE_URL;
const skip = DB ? false : 'TEST_DATABASE_URL not set (database checks skipped)';
const PW = 'test-import-password', SUF = 'abdmt';
const TYPES = ['patient', 'encounter', 'observation', 'diagnosis', 'procedure', 'immunization', 'medication', 'allergy', 'organization', 'coverage', 'eob'];
let db, server, base;
const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-import-password': PW }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const clean = async () => { for (const t of TYPES) for (const x of [SUF, SUF + "_abdm"]) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${x}`); };

test.before(async () => {
  if (skip) return;
  db = new Client({ connectionString: DB }); await db.connect(); await clean();
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, DATABASE_URL: DB, PORT: String(port), AUTH_DISABLED: 'true', IMPORT_PASSWORD: PW, DATABASE_READONLY_URL: '', REQUIRE_READONLY: '' }, stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)); } }
});
test.after(async () => { if (skip) return; server.kill('SIGKILL'); await clean(); await db.end(); });

test('a generated ABDM set imports: every resource kept, none overwritten, every row tied to its patient', { skip }, async () => {
  const { abdm } = generateBundle({ count: 30, seed: 5, endDate: new Date('2026-01-01'), abdm: true, abdmPatients: 4 });
  assert.strictEqual(abdm.bundles.length, 24);
  const want = new Map();                                    // unique resources by id, as the importer keys them
  for (const b of abdm.bundles) for (const e of b.bundle.entry) want.set(e.resource.id, e.resource.resourceType);
  const n = (t) => [...want.values()].filter((x) => x === t).length;
  for (const b of abdm.bundles) { const r = await call('POST', '/api/import-fhir', { batchId: SUF, bundle: b.bundle }); assert.strictEqual(r.status, 200, b.hiType + ' ' + JSON.stringify(r.json)); assert.deepStrictEqual(r.json.skippedSamples, [], b.hiType); }
  const count = async (t) => +(await db.query(`SELECT count(*) FROM fhir_${t}_${SUF}`)).rows[0].count;
  assert.strictEqual(await count('patient'), 4);
  assert.strictEqual(await count('organization'), 4);
  assert.strictEqual(await count('diagnosis'), n('Condition'));
  assert.strictEqual(await count('observation'), n('Observation'));
  assert.strictEqual(await count('medication'), n('MedicationRequest'));
  assert.strictEqual(await count('encounter'), n('Encounter'));
  assert.strictEqual(await count('procedure'), n('Procedure'));
  assert.strictEqual(await count('immunization'), n('Immunization'));
  for (const t of ['diagnosis', 'observation', 'medication', 'encounter', 'procedure', 'immunization']) {
    const orphans = (await db.query(`SELECT count(*) FROM fhir_${t}_${SUF} x WHERE NOT EXISTS (SELECT 1 FROM fhir_patient_${SUF} p WHERE p.patient_id = x.patient_id)`)).rows[0].count;
    assert.strictEqual(+orphans, 0, t + ' rows all belong to an imported patient');
  }
  assert.strictEqual(+(await db.query(`SELECT count(*) FROM fhir_medication_${SUF} WHERE medication_code IS NULL`)).rows[0].count, 0, 'Prescription medicines get their code from the Medication entry');
  assert.strictEqual(+(await db.query(`SELECT count(*) FROM fhir_immunization_${SUF} WHERE vaccine_code IS NULL`)).rows[0].count, 0);
});

// S34.15f: the Generate button's ABDM option. The page's own helper (read from index.html) makes one collection Bundle of all documents; it imports as its own batch.
test('the UI helper bundle of a generated ABDM set imports with the same counts as one document at a time', { skip }, async () => {
  const fs = require('node:fs'), html = fs.readFileSync(require('node:path').join(__dirname, 'index.html'), 'utf8');
  assert.ok(/<select id="synFormat"[^>]*>\s*<option value="default">[^<]*<\/option><option value="abdm">/.test(html) && !/id="synAbdm/.test(html), 'one Data format selector (S34.16a), no ABDM checkbox or second patient count');
  assert.ok(/format: val\('synFormat'\) \}\);/.test(html), 'the Generate request carries the format');
  assert.ok(/synAbdmBundle\(g\.abdm\), batchId \}\)/.test(html), 'imported as one batch, the one the user named');
  const fn = /function synAbdmBundle\(abdm\) \{[^\n]*\}/.exec(html); assert.ok(fn, 'helper found');
  const synAbdmBundle = new Function(`${fn[0]}; return synAbdmBundle;`)();
  // what the button sends and gets back, through the real server
  const g = await call('POST', '/api/synthetic/generate', { count: '30', years: '8', seed: '5', abdm: true, abdmPatients: '4', endDate: '2026-01-01' });
  assert.strictEqual(g.status, 200); assert.strictEqual(g.json.abdm.summary.bundles, 24);
  const one = await call('POST', '/api/synthetic/generate', { count: '30', years: '8', seed: '5', abdm: false, endDate: '2026-01-01' });
  assert.ok(!('abdm' in one.json), 'the box unticked: no ABDM in the answer');
  // S34.16a: format abdm = ABDM documents only, for the Patients count
  const f = await call('POST', '/api/synthetic/generate', { count: '4', years: '8', seed: '5', format: 'abdm', endDate: '2026-01-01' });
  assert.strictEqual(f.status, 200); assert.strictEqual(f.json.format, 'abdm'); assert.ok(!('bundle' in f.json), 'no default bundle'); assert.strictEqual(f.json.summary.bundles, f.json.abdm.bundles.length); assert.strictEqual(f.json.summary.patients + f.json.summary.patientsWithoutDocuments, 4); assert.ok(f.json.abdm.bundles.some((x) => x.hiType === 'OPConsultation') && f.json.abdm.bundles.every((x) => f.json.abdm.summary.hiTypes.includes(x.hiType)), 'S34.16b/c: documents of the four types made from the generated patients');
  const combined = synAbdmBundle(g.json.abdm);
  const r = await call('POST', '/api/import-fhir', { batchId: SUF + '_abdm', bundle: combined });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json)); assert.deepStrictEqual(r.json.skippedSamples, []);
  const want = new Map(); combined.entry.forEach((e) => want.set(e.resource.id, e.resource.resourceType));
  const n = (t) => [...want.values()].filter((x) => x === t).length;
  const count = async (t) => +(await db.query(`SELECT count(*) FROM fhir_${t}_${SUF}_abdm`)).rows[0].count;
  assert.strictEqual(await count('patient'), 4);
  for (const [t, ft] of [['diagnosis', 'Condition'], ['observation', 'Observation'], ['medication', 'MedicationRequest'], ['encounter', 'Encounter'], ['procedure', 'Procedure'], ['immunization', 'Immunization']]) assert.strictEqual(await count(t), n(ft), t);
  assert.strictEqual(+(await db.query(`SELECT count(*) FROM fhir_medication_${SUF}_abdm WHERE medication_code IS NULL`)).rows[0].count, 0);
  for (const t of TYPES) await db.query(`DROP TABLE IF EXISTS fhir_${t}_${SUF}_abdm`);
});
