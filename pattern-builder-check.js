// Pattern Builder checks on a real SQL engine (PGlite = Postgres in memory; nothing to set up):
//   npm install --no-save @electric-sql/pglite && node pattern-builder-check.js
// P2: the dictionary status route reads the real table shapes and flags stale dictionaries correctly.
'use strict';
const assert = require('assert');
(async () => {
  let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('pattern-builder-check.js skipped: run  npm install --no-save @electric-sql/pglite'); return; }
  const db = new PGlite();
  const pool = { query: async (sql, p) => db.query(sql, p) };
  await db.exec(`
    CREATE TABLE cohorts (id serial PRIMARY KEY, name text, updated_at timestamptz DEFAULT now());
    CREATE TABLE snomed_isa (child_code text, parent_code text, source text);
    CREATE TABLE snomed_hier_meta (id int PRIMARY KEY, version bigint, updated_at timestamptz);
    CREATE TABLE snomed_dictionary_meta (domain TEXT PRIMARY KEY, scope TEXT, concepts INT, in_data INT, built_at TIMESTAMPTZ DEFAULT NOW(), hier_version BIGINT, scope_key TEXT);
    INSERT INTO cohorts (name, updated_at) VALUES ('HF', '2026-12-10T00:00:00Z');
    INSERT INTO snomed_hier_meta VALUES (1, 7, now());
    INSERT INTO snomed_isa VALUES ('a', 'b', 'demo');
    INSERT INTO snomed_dictionary_meta VALUES ('dx', 'batch a', 12, 5, '2026-12-11T00:00:00Z', 7, 'batch:a');`);
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  let scope = { cohort: { id: 1, name: 'HF' }, population: 'batch:a', patients: 3 };
  require('./pattern-builder')(app, pool, { resolveScope: async () => scope }, { fail: (res, w, e) => res.status(500).json({ error: e.message }) });
  const get = async () => { let o; await routes['/api/pbuilder/dictionary']({}, { set() {}, status() { return this; }, json(b) { o = b; return this; } }); return o; };
  let r = await get(); const dx = () => r.domains.find(d => d.key === 'dx');
  assert.ok(r.success && r.hasHierarchy && r.canBuild && r.build.batchId === 'a');
  assert.ok(dx().built && dx().concepts === 12 && dx().inData === 5 && !dx().stale, 'fresh dictionary is not stale');
  assert.ok(r.domains.filter(d => d.key !== 'dx').every(d => !d.built && !d.stale));
  await db.exec(`UPDATE cohorts SET updated_at = '2026-12-12T00:00:00Z'`);
  r = await get(); assert.strictEqual(dx().staleReason, 'the cohort changed after the build');
  await db.exec(`UPDATE snomed_dictionary_meta SET built_at = now()`);   // a refresh clears it
  r = await get(); assert.ok(!dx().stale, 'after a rebuild the stale flag is gone');
  await db.exec(`UPDATE snomed_hier_meta SET version = 8`);
  r = await get(); assert.strictEqual(dx().staleReason, 'the hierarchy changed after the build');
  await db.exec(`UPDATE snomed_hier_meta SET version = 7; DELETE FROM snomed_isa`);
  r = await get(); assert.ok(!r.hasHierarchy, 'no links loaded');
  scope = { cohort: { id: 1, name: 'HF' }, population: 'batch:b', patients: 3 };
  r = await get(); assert.strictEqual(dx().staleReason, 'built for another population');
  // ---- P2c: approved enrichment codes in the dictionary (V3 / V5), invisible to V1 / V2 / V4 ----
  const db2 = new PGlite();
  const q2 = async (sql, p) => { if (p && p.length) return db2.query(sql, p); const r = await db2.exec(sql); const l = r[r.length - 1] || { rows: [] }; return { rows: l.rows || [], rowCount: (l.rows || []).length }; };   // exec takes several statements; query takes parameters
  const pool2 = { query: q2, connect: async () => ({ query: q2, release() {} }) };
  await db2.exec(`
    CREATE TABLE fhir_patient_a (patient_id text, gender text, birth_date date, json_content jsonb);
    CREATE TABLE fhir_diagnosis_a (patient_id text, code text, code_system text, onset_date date, json_content jsonb);
    CREATE TABLE code_enrichment (id serial PRIMARY KEY, domain text, text_key text, system text, code text, display text, assertion text DEFAULT 'confirmed', status text DEFAULT 'proposed', reviewed_by text, reviewed_at timestamp);
    INSERT INTO fhir_patient_a (patient_id) VALUES ('p1'), ('p2'), ('p3');
    -- p1: coded type 2 diabetes. p2: text only "type 2 diabetes mellitus", no code. p3: text only, a different condition.
    INSERT INTO fhir_diagnosis_a VALUES ('p1', '44054006', 'http://snomed.info/sct', '2020-01-01', '{"code":{"text":"T2DM","coding":[{"system":"http://snomed.info/sct","code":"44054006","display":"Type 2 diabetes mellitus"}]}}'),
      ('p2', NULL, NULL, '2021-01-01', '{"code":{"text":"Type  2 Diabetes mellitus"}}'),
      ('p3', NULL, NULL, '2021-01-01', '{"code":{"text":"sore knee"}}');
    INSERT INTO code_enrichment (domain, text_key, system, code, display, status, reviewed_by, reviewed_at) VALUES
      ('dx', 'type 2 diabetes mellitus', 'http://snomed.info/sct', '44054006', 'Type 2 diabetes mellitus', 'approved', 'dr', '2026-12-13T10:00:00Z'),
      ('dx', 'sore knee', 'http://snomed.info/sct', '999999999', 'Knee pain', 'proposed', NULL, NULL);`);
  const H = {}; const app2 = { get: (p, h) => { H['GET ' + p] = h; }, post: (p, h) => { H['POST ' + p] = h; }, delete: (p, h) => { H['DELETE ' + p] = h; } };
  require('./knowledge').snomedQuery(app2, pool2, { sanitizeBatchId: s => s });
  const call = async (key, body, query) => { let o; await H[key]({ body, query: query || {} }, { status() { return this; }, json(b) { o = b; return this; } }); return o; };
  await db2.exec(`INSERT INTO snomed_isa (child_code, parent_code, source) VALUES ('44054006', '73211009', 'demo')`).catch(async () => { await call('GET /api/snomed/status'); await db2.exec(`INSERT INTO snomed_isa (child_code, parent_code, source) VALUES ('44054006', '73211009', 'demo')`); });
  let b = await call('POST /api/snomed/dictionary/build', { domains: ['dx'], batchId: 'a' });
  assert.ok(b.success, JSON.stringify(b));
  const row = (await db2.query(`SELECT * FROM snomed_dictionary WHERE domain = 'dx' AND code = '44054006'`)).rows[0];
  assert.strictEqual(row.patients, 1); assert.strictEqual(row.enrich_patients, 1, 'p2 maps to the same code by enrichment'); assert.strictEqual(row.from_enrichment, false);
  assert.strictEqual((await db2.query(`SELECT count(*)::int AS n FROM snomed_dictionary WHERE code = '999999999'`)).rows[0].n, 0, 'a proposed decision adds nothing');
  // a decision for a code that is NOT in the source data: added as an enrichment row
  await db2.exec(`UPDATE code_enrichment SET code = '73211009', display = 'Diabetes mellitus', reviewed_at = '2026-12-14T00:00:00Z' WHERE text_key = 'type 2 diabetes mellitus'`);
  b = await call('POST /api/snomed/dictionary/build', { domains: ['dx'], batchId: 'a' }); assert.ok(b.success, JSON.stringify(b));
  const er = (await db2.query(`SELECT * FROM snomed_dictionary WHERE domain = 'dx' AND code = '73211009'`)).rows[0];
  assert.ok(er.in_data && er.from_enrichment && er.enrich_patients === 1 && er.patients === 0);
  const meta = (await db2.query(`SELECT in_data, enrich_version FROM snomed_dictionary_meta WHERE domain = 'dx'`)).rows[0];
  assert.strictEqual(meta.in_data, 1, 'the in-data count is source codes only'); assert.ok(meta.enrich_version, 'the enrichment version is stamped');
  // V3 (enrich) finds the enrichment code under the parent in descendants mode; V2 does not
  await db2.exec(`INSERT INTO snomed_isa (child_code, parent_code, source) VALUES ('73211009', '126877002', 'demo')`);
  const ex = async enrich => (await call('POST /api/snomed/expand', { domain: 'dx', codes: [{ code: '126877002', system: 'snomed' }], mode: 'descendants', batchId: 'a', enrich })).codes.map(c => c.code);
  assert.ok((await ex(true)).includes('73211009'), 'V3 / V5: found under the parent');
  assert.ok(!(await ex(false)).includes('73211009'), 'V1 / V2 / V4: not found');
  assert.ok(!(await ex(undefined)).includes('73211009'), 'default (no enrich) is the old behaviour');
  const s1 = await call('GET /api/snomed/search', null, { domain: 'dx', q: 'diabetes', system: 'snomed' }); const s2 = await call('GET /api/snomed/search', null, { domain: 'dx', q: 'diabetes', system: 'snomed', enrich: '1' });
  assert.ok(!s1.concepts.some(c => c.code === '73211009') && s2.concepts.some(c => c.code === '73211009'), 'the picker shows enrichment codes only with enrich=1');
  console.log('pattern-builder-check.js: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
