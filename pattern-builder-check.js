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
  // ---- P3: modes V1-V5 on the real engine: V3 >= V2 with approved enrichment rows, V3 == V2 without ----
  const A = require('./analytics'), PB = require('./pattern-builder');
  const engine = A.createEngine ? A.createEngine(pool2, { sanitizeBatchId: s => s }) : null;
  assert.ok(engine, 'analytics.js exports createEngine');
  // a fresh table set: p1 coded T2DM, p2 + p3 text-only "type 2 diabetes mellitus" (p3 spelled with other case/spacing), p4 text-only other condition
  await db2.exec(`DELETE FROM fhir_diagnosis_a; DELETE FROM fhir_patient_a; DELETE FROM code_enrichment;
    INSERT INTO fhir_patient_a (patient_id) VALUES ('p1'), ('p2'), ('p3'), ('p4');
    INSERT INTO fhir_diagnosis_a VALUES
      ('p1', '44054006', 'http://snomed.info/sct', '2020-01-01', '{"code":{"text":"T2DM","coding":[{"system":"http://snomed.info/sct","code":"44054006","display":"Type 2 diabetes mellitus"}]}}'),
      ('p2', NULL, NULL, '2021-01-01', '{"code":{"text":"Type 2 diabetes mellitus"}}'),
      ('p3', NULL, NULL, '2021-02-01', '{"code":{"text":"TYPE  2  Diabetes Mellitus"}}'),
      ('p4', NULL, NULL, '2021-03-01', '{"code":{"text":"sore knee"}}');`);
  await db2.exec(`ALTER TABLE code_enrichment ADD COLUMN IF NOT EXISTS confidence numeric`);   // the real table has it; the coverage query reads it
  const oneCond = "SELECT count(DISTINCT patient_id)::int AS n FROM dx WHERE code = '44054006'";
  const count = async (mode, enrich) => { const ctx = await PB.resolveForMode(engine, { mode, enrich }); return (await db2.query(`${ctx.with} SELECT count(DISTINCT patient_id)::int AS n FROM dx WHERE code = '44054006'`)).rows[0].n; };
  // no approved rows at all: every mode gives the V2 count
  assert.strictEqual(await count('v2'), 1); assert.strictEqual(await count('v3'), 1, 'V3 equals V2 when nothing is approved');
  assert.strictEqual(await count('v4'), 1); assert.strictEqual(await count('v5'), 1, 'V5 equals V4 when nothing is approved');
  // a proposed (not approved) row changes nothing
  await db2.exec(`INSERT INTO code_enrichment (domain, text_key, system, code, display, status) VALUES ('dx', 'type 2 diabetes mellitus', 'http://snomed.info/sct', '44054006', 'Type 2 diabetes mellitus', 'proposed')`);
  assert.strictEqual(await count('v3'), 1, 'a proposed decision is not used');
  // approve it: V3 / V5 recover p2 and p3, V1 / V2 / V4 do not move; domains not ticked get no join
  await db2.exec(`UPDATE code_enrichment SET status = 'approved', reviewed_by = 'dr', reviewed_at = '2026-12-13T12:00:00Z'`);
  assert.strictEqual(await count('v2'), 1); assert.strictEqual(await count('v4'), 1);
  const v3 = await count('v3'), v5 = await count('v5');
  assert.strictEqual(v3, 3, 'V3 recovers the two text-only records'); assert.ok(v3 >= (await count('v2')));
  assert.strictEqual(v5, 3); assert.strictEqual(await count('v3', 'rx'), 1, 'enrichment ticked for another domain does not touch dx');
  assert.strictEqual(await count('v3', 'dx,rx'), 3);
  // the hint: 3 uncoded text records (p2, p3, p4); 2 recovered
  const getMode = async query => { const R = {}; const app = { get: (pp, hd) => { R[pp] = hd; } }; PB(app, pool2, engine, { fail: (res, w, e) => res.status(500).json({ error: e.message }) }); let o; await R['/api/pbuilder/mode']({ query }, { set() {}, status() { return this; }, json(b) { o = b; return this; } }); return o; };
  let m = await getMode({ mode: 'v3' }); assert.ok(m.success, JSON.stringify(m)); assert.strictEqual(m.hint.recovered, 2); assert.strictEqual(m.hint.uncoded, 3); assert.strictEqual(m.hint.text, '2 of 3 uncoded records recovered by enrichment.');
  m = await getMode({ mode: 'v4' }); assert.strictEqual(m.hint, null);
  // the custom run path (what the builder's English box and runs use) accepts V3 / V5 and returns the same counts
  const RR = {}; const capp = { get: (pp, hd) => { RR['GET ' + pp] = hd; }, post: (pp, hd) => { RR['POST ' + pp] = hd; } };
  A.sections.customAnalytic(capp, { engine, pool: pool2, readPool: pool2, fail: (res, w, e) => res.status(e.status || 500).json({ success: false, error: e.message }), scopeOf: b => ({ batchId: b.batchId, useCohort: false }), methodInfo: {}, getConfig: async () => ({}), askModel: async () => '' });
  const run = async b => { let o, code = 200; await RR['POST /api/analytics/custom/run']({ body: b }, { set() {}, status(c) { code = c; return this; }, json(x) { o = x; return this; } }); return { code, o }; };
  const cnt = r => r.o.sections[0].rows[0].n;
  let rr = await run({ sql: oneCond, mode: 'v2', batchId: 'a' }); assert.strictEqual(rr.code, 200, JSON.stringify(rr.o)); assert.strictEqual(cnt(rr), 1);
  rr = await run({ sql: oneCond, mode: 'v3', batchId: 'a' }); assert.strictEqual(rr.code, 200, JSON.stringify(rr.o)); assert.strictEqual(cnt(rr), 3, 'custom V3 counts the enriched records'); assert.deepStrictEqual(rr.o.scope.enrich.domains, ['dx']);
  rr = await run({ sql: oneCond, mode: 'v5', batchId: 'a' }); assert.strictEqual(cnt(rr), 3);
  rr = await run({ sql: oneCond, mode: 'v4', batchId: 'a' }); assert.strictEqual(cnt(rr), 1, 'V4 is unchanged');
  rr = await run({ sql: "SELECT code_source, count(*)::int AS n FROM dx GROUP BY 1 ORDER BY 1", mode: 'v3', batchId: 'a' }); assert.strictEqual(rr.code, 200, JSON.stringify(rr.o));
  assert.deepStrictEqual(rr.o.sections[0].rows.map(x => [x.code_source, x.n]), [['enriched', 2], ['source', 1], [null, 1]]);
  // ---- P7: every block compiles to SQL that runs and returns the planted patients ----
  await require('./pattern-compile-check')(PGlite);
  // ---- P5b: what the block picker shows (search route) equals the dictionary and the data, per code system ----
  {
    const db3 = new PGlite();
    const q3 = async (sql, p) => { if (p && p.length) return db3.query(sql, p); const r = await db3.exec(sql); const l = r[r.length - 1] || { rows: [] }; return { rows: l.rows || [], rowCount: (l.rows || []).length }; };
    const pool3 = { query: q3, connect: async () => ({ query: q3, release() {} }) };
    const SN = 'http://snomed.info/sct', IC = 'http://hl7.org/fhir/sid/icd-10', LO = 'http://loinc.org', RX = 'http://www.nlm.nih.gov/research/umls/rxnorm';
    const rxj = (c, d) => JSON.stringify({ medicationCodeableConcept: { coding: [{ system: RX, code: c, display: d }], text: d } });
    await db3.exec(`
      CREATE TABLE fhir_patient_c (patient_id text, gender text, birth_date date, json_content jsonb);
      CREATE TABLE fhir_diagnosis_c (patient_id text, code text, code_system text, onset_date date, json_content jsonb);
      CREATE TABLE fhir_observation_c (patient_id text, code text, code_system text, value numeric, unit text, effective_date date, json_content jsonb);
      CREATE TABLE fhir_medication_c (patient_id text, medication_code text, json_content jsonb);
      INSERT INTO fhir_patient_c (patient_id) VALUES ('p1'), ('p2'), ('p3'), ('p4');
      INSERT INTO fhir_diagnosis_c VALUES
        ('p1', '44054006', '${SN}', '2020-01-01', '{"code":{"text":"Type 2 diabetes mellitus","coding":[{"system":"${SN}","code":"44054006","display":"Type 2 diabetes mellitus"}]}}'),
        ('p2', '44054006', '${SN}', '2020-02-01', '{"code":{"text":"Type 2 diabetes mellitus","coding":[{"system":"${SN}","code":"44054006","display":"Type 2 diabetes mellitus"}]}}'),
        ('p2', '44054006', '${SN}', '2021-02-01', '{"code":{"text":"Type 2 diabetes mellitus","coding":[{"system":"${SN}","code":"44054006","display":"Type 2 diabetes mellitus"}]}}'),
        ('p3', 'E11', '${IC}', '2021-01-01', '{"code":{"text":"Type 2 diabetes mellitus","coding":[{"system":"${IC}","code":"E11","display":"Type 2 diabetes mellitus"}]}}'),
        ('p4', 'E11', '${IC}', '2021-01-01', '{"code":{"text":"Type 2 diabetes mellitus","coding":[{"system":"${IC}","code":"E11","display":"Type 2 diabetes mellitus"}]}}');
      INSERT INTO fhir_observation_c VALUES
        ('p1', '4548-4', '${LO}', 8.1, '%', '2021-01-01', '{"code":{"text":"Hemoglobin A1c","coding":[{"system":"${LO}","code":"4548-4","display":"Hemoglobin A1c"}]}}'),
        ('p1', '4548-4', '${LO}', 7.0, '%', '2022-01-01', '{"code":{"text":"Hemoglobin A1c","coding":[{"system":"${LO}","code":"4548-4","display":"Hemoglobin A1c"}]}}'),
        ('p2', '4548-4', '${LO}', 9.0, '%', '2021-01-01', '{"code":{"text":"Hemoglobin A1c","coding":[{"system":"${LO}","code":"4548-4","display":"Hemoglobin A1c"}]}}'),
        ('p3', '4548-4', '${LO}', 64, 'mmol/mol', '2021-01-01', '{"code":{"text":"Hemoglobin A1c","coding":[{"system":"${LO}","code":"4548-4","display":"Hemoglobin A1c"}]}}');
      INSERT INTO fhir_medication_c VALUES ('p1', '860975', '${rxj('860975', 'Metformin 500 MG')}'), ('p3', '860975', '${rxj('860975', 'Metformin 500 MG')}'), ('p3', '860975', '${rxj('860975', 'Metformin 500 MG')}');`);
    const H3 = {}; const app3 = { get: (p, h) => { H3['GET ' + p] = h; }, post: (p, h) => { H3['POST ' + p] = h; }, delete: (p, h) => { H3['DELETE ' + p] = h; } };
    require('./knowledge').snomedQuery(app3, pool3, { sanitizeBatchId: x => x });
    const c3 = async (key, body, query) => { let o; await H3[key]({ body, query: query || {} }, { status() { return this; }, json(b) { o = b; return this; } }); return o; };
    await c3('GET /api/snomed/status');   // makes the dictionary tables
    const b3 = await c3('POST /api/snomed/dictionary/build', { domains: ['dx', 'ob', 'rx'], batchId: 'c' }); assert.ok(b3.success, JSON.stringify(b3));
    // truth from the data itself: distinct patients per (domain, system, code)
    const truth = {
      dx: (await db3.query(`SELECT code_system AS s, code, count(DISTINCT patient_id)::int AS n FROM fhir_diagnosis_c GROUP BY 1, 2`)).rows,
      ob: (await db3.query(`SELECT code_system AS s, code, count(DISTINCT patient_id)::int AS n FROM fhir_observation_c GROUP BY 1, 2`)).rows,
      rx: (await db3.query(`SELECT medication_code AS code, count(DISTINCT patient_id)::int AS n FROM fhir_medication_c GROUP BY 1`)).rows
    };
    const find = (rows, sysUrl, code) => rows.find(r => r.code === code && (sysUrl === null || r.s === sysUrl));
    const cases = [['dx', 'snomed', '44054006', SN], ['dx', 'icd10', 'E11', IC], ['ob', 'loinc', '4548-4', LO], ['rx', 'rxnorm', '860975', null]];
    for (const [dom, sys, code, url] of cases) {
      const want = find(truth[dom], url, code).n;
      const dict = (await db3.query(`SELECT patients FROM snomed_dictionary WHERE domain = $1 AND sys = $2 AND code = $3`, [dom, sys, code])).rows[0];
      assert.ok(dict, dom + ' ' + sys + ' ' + code + ' is in the dictionary');
      const hits = (await c3('GET /api/snomed/search', null, { domain: dom, q: code, system: sys, batchId: 'c' })).concepts;
      const hit = hits.find(h => h.code === code);
      assert.ok(hit && hit.sys === sys, dom + ' search finds ' + code + ' under ' + sys);
      assert.strictEqual(dict.patients, want, dom + ' dictionary patients equal the data');
      assert.strictEqual(hit.patients, want, dom + ' picker patients (search route) equal the data and the dictionary');
      assert.ok(hits.every(h => h.sys === sys), 'a search restricted to ' + sys + ' shows no other system');
    }
    // SNOMED CT and ICD-10 for the same condition stay apart: 2 patients under SNOMED, 2 under ICD-10, never 4 under one
    const both = (await c3('GET /api/snomed/search', null, { domain: 'dx', q: 'diabetes', system: 'snomed,icd10', batchId: 'c' })).concepts;
    assert.deepStrictEqual(both.map(h => h.sys + ':' + h.patients).sort(), ['icd10:2', 'snomed:2']);
    // the lab block's unit list (value filter): units and result counts equal the data
    const ex = await c3('POST /api/snomed/expand', { domain: 'ob', codes: [{ code: '4548-4', system: 'loinc' }], mode: 'exact', batchId: 'c', units: true });
    assert.deepStrictEqual(ex.units.map(u => [u.unit, u.results]), [['%', 3], ['mmol/mol', 1]]);
    assert.strictEqual(ex.total, 1);
    // ---- P5c: HbA1c at least 8 % compares only results stored in %, ignores the one in mmol/mol and says so ----
    const lab = body => c3('POST /api/snomed/lab-check', Object.assign({ codes: [{ code: '4548-4', system: 'loinc' }], batchId: 'c' }, body));
    let lc = await lab({ op: '>=', value: 8, unit: '%' });
    assert.ok(lc.success, JSON.stringify(lc));
    assert.strictEqual(lc.results, 4); assert.strictEqual(lc.patients, 3);
    assert.strictEqual(lc.matchingPatients, 2, 'p1 (8.1 %) and p2 (9 %); p3 has 64 mmol/mol, which is not compared');
    assert.strictEqual(lc.matchingResults, 2); assert.strictEqual(lc.inUnit, 3); assert.strictEqual(lc.otherUnit, 1);
    assert.ok(lc.warnings.some(w => /1 result is in another unit \(mmol\/mol\) and is not compared with %/.test(w)), lc.warnings.join(' | '));
    assert.strictEqual(lc.neverTested, 1, 'p4 never had the test'); assert.ok(lc.warnings.some(w => /never had this test \(1\)/.test(w)));
    lc = await lab({ op: '>=', value: 50, unit: 'mmol/mol' });
    assert.strictEqual(lc.matchingPatients, 1); assert.ok(lc.warnings.some(w => /3 results are in another unit \(%\)/.test(w)));
    lc = await lab({ op: 'between', value: 7, value2: 8.1, unit: '%' }); assert.strictEqual(lc.matchingPatients, 1, 'p1 only (8.1 and 7.0)'); assert.strictEqual(lc.matchingResults, 2);
    lc = await lab({}); assert.ok(lc.success && lc.filter === null && lc.matchingPatients === null && lc.units.length === 2, 'no value filter: units only');
    lc = await lab({ op: '>=', value: 8 }); assert.ok(lc.success === false && /unit/i.test(lc.error), 'a value needs a unit');
    lc = await lab({ op: '>=', value: 'abc', unit: '%' }); assert.ok(lc.success === false);
    lc = await lab({ codes: [], op: '>=', value: 8, unit: '%' }); assert.ok(lc.success === false && /Pick at least one test/.test(lc.error));
  }
  // ---- P11: save, load, delete, export and import queries (table made on first use, per person, re-validated, "cohort changed since saved") ----
  {
    const S = require('./pattern-saved');
    const dbq = new PGlite();
    const poolq = { query: async (sql, p) => dbq.query(sql, p) };   // one statement per call, as the module sends them
    await dbq.exec(`CREATE TABLE cohorts (id serial PRIMARY KEY, name text, updated_at timestamptz DEFAULT now());
      INSERT INTO cohorts (name, updated_at) VALUES ('HF', '2026-12-10T00:00:00Z'), ('COPD', '2026-12-10T00:00:00Z');`);
    // P13: the read-only role gets SELECT on new tables by default; saved queries are closed to it the moment the table is made
    await dbq.exec(`CREATE ROLE vibe_readonly; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO vibe_readonly; GRANT USAGE ON SCHEMA public TO vibe_readonly; GRANT SELECT ON cohorts TO vibe_readonly;`);
    const canRead = async t => (await dbq.query(`SELECT has_table_privilege('vibe_readonly', $1, 'SELECT') AS ok`, ['public.' + t])).rows[0].ok;
    let active = { id: 1, name: 'HF' };
    const eng = { resolveScope: async () => ({ cohort: active, population: 'all', patients: 3 }) };
    const routes = {}, app = { get: (p, h) => { routes['GET ' + p] = h; }, post: (p, h) => { routes['POST ' + p] = h; }, delete: (p, h) => { routes['DELETE ' + p] = h; } };
    require('./pattern-builder')(app, poolq, eng, { fail: (res, w, e) => res.status(500).json({ success: false, error: e.message }) });
    for (const k of ['GET /api/pbuilder/queries', 'POST /api/pbuilder/queries', 'POST /api/pbuilder/queries/import', 'GET /api/pbuilder/queries/:id', 'GET /api/pbuilder/queries/:id/export', 'DELETE /api/pbuilder/queries/:id']) assert.ok(routes[k], 'route ' + k);
    const call = async (key, { user, body, params } = {}) => { const out = { status: 200, headers: {} };
      await routes[key]({ user, body, params: params || {} }, { set(k, v) { out.headers[k] = v; return this; }, status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; }, send(b) { out.text = b; return this; } }); return out; };
    const A = { id: 1, email: 'a@x' }, B = { id: 2, email: 'b@x' };
    const qm = { version: 1, mode: 'v2', enrich: [], output: 'patients', root: { id: 'root', op: 'and', children: [{ id: 'n1', block: 'demographic', sex: 'female' }] } };
    // nothing saved yet: the table does not exist, and listing makes it (not an error)
    let r = await call('GET /api/pbuilder/queries', { user: A }); assert.ok(r.body.success && r.body.queries.length === 0, 'empty list, table made on first use');
    assert.strictEqual(await canRead('cohorts'), true, 'the role reads ordinary tables'); assert.strictEqual(await canRead('pattern_queries'), false, 'but not saved queries');
    assert.ok(require('./readonly-lock').SENSITIVE_TABLES.includes('pattern_queries') && /'pattern_queries'\] LOOP/.test(require('fs').readFileSync(require('path').join(__dirname, 'db-readonly.sql'), 'utf8')), 'the start-up lock and db-readonly.sql list it');
    // save: needs a name and a valid model; a bad model is a 400 with the reason, nothing stored
    r = await call('POST /api/pbuilder/queries', { user: A, body: { name: '  ', model: qm } }); assert.strictEqual(r.status, 400); assert.match(r.body.error, /name/);
    r = await call('POST /api/pbuilder/queries', { user: A, body: { name: 'Bad', model: { mode: 'v9', root: null } } }); assert.strictEqual(r.status, 400); assert.ok(r.body.errors.length);
    assert.strictEqual((await call('GET /api/pbuilder/queries', { user: A })).body.queries.length, 0, 'refused saves store nothing');
    r = await call('POST /api/pbuilder/queries', { user: A, body: { name: 'Women, HF cohort', model: Object.assign({}, qm, { cohortId: 99 }) } });
    assert.ok(r.body.success && r.body.query.id && r.body.query.cohortId === 1 && r.body.query.mode === 'v2' && !r.body.replaced);
    const id = r.body.query.id;
    // the stored model has no cohort id; the cohort it was saved with is in its own column
    const raw = (await dbq.query('SELECT model, cohort_id, cohort_stamp, owner_id, created_by FROM pattern_queries WHERE id = $1', [id])).rows[0];
    assert.ok(!('cohortId' in raw.model) && raw.cohort_id === 1 && raw.owner_id === '1' && raw.created_by === 'a@x' && raw.cohort_stamp);
    // load: same cohort, unchanged -> no warning
    r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } });
    assert.ok(r.body.success && r.body.query.name === 'Women, HF cohort' && r.body.query.model.root.children[0].sex === 'female');
    assert.strictEqual(r.body.cohortChanged.changed, false);
    // the cohort is rebuilt after saving -> "cohort changed since saved"
    await dbq.exec(`UPDATE cohorts SET updated_at = '2026-12-12T00:00:00Z' WHERE id = 1`);
    r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } });
    assert.ok(r.body.cohortChanged.changed && /changed after this query was saved/.test(r.body.cohortChanged.reason), JSON.stringify(r.body.cohortChanged));
    // another cohort selected; no cohort selected; saved cohort deleted
    active = { id: 2, name: 'COPD' }; r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } }); assert.match(r.body.cohortChanged.reason, /selected cohort is "COPD"/);
    active = null; r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } }); assert.match(r.body.cohortChanged.reason, /no cohort is selected/);
    active = { id: 1, name: 'HF' };
    // saving again with the same id overwrites (and re-stamps the cohort); it does not add a row
    r = await call('POST /api/pbuilder/queries', { user: A, body: { id, name: 'Women, HF (v2)', model: qm } }); assert.ok(r.body.replaced && r.body.query.name === 'Women, HF (v2)');
    assert.strictEqual((await call('GET /api/pbuilder/queries', { user: A })).body.queries.length, 1);
    assert.strictEqual((await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } })).body.cohortChanged.changed, false, 're-saved against the changed cohort: no warning');
    await dbq.exec(`DELETE FROM cohorts WHERE id = 1`);
    r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } }); assert.match(r.body.cohortChanged.reason, /no longer exists/);
    await dbq.exec(`INSERT INTO cohorts (id, name, updated_at) VALUES (1, 'HF', '2026-12-12T00:00:00Z')`);
    // privacy between people: B sees nothing of A's and cannot load, overwrite, export or delete it
    assert.strictEqual((await call('GET /api/pbuilder/queries', { user: B })).body.queries.length, 0);
    for (const [k, extra] of [['GET /api/pbuilder/queries/:id', {}], ['GET /api/pbuilder/queries/:id/export', {}], ['DELETE /api/pbuilder/queries/:id', {}]]) { r = await call(k, { user: B, params: { id: String(id) } }); assert.strictEqual(r.status, 404, k); }
    r = await call('POST /api/pbuilder/queries', { user: B, body: { id, name: 'steal', model: qm } }); assert.strictEqual(r.status, 404);
    assert.strictEqual((await dbq.query('SELECT name FROM pattern_queries WHERE id = $1', [id])).rows[0].name, 'Women, HF (v2)', 'not overwritten by B');
    r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: 'abc' } }); assert.strictEqual(r.status, 404);
    // export: a file with kind, version, name and the model, no cohort id and no patient data
    r = await call('GET /api/pbuilder/queries/:id/export', { user: A, params: { id: String(id) } });
    assert.match(r.headers['Content-Disposition'], /attachment; filename="women-hf-v2.pattern-query.json"/); assert.match(r.headers['Content-Type'], /application\/json/);
    const file = JSON.parse(r.text); assert.ok(file.kind === 'vibe-rounds-pattern-query' && file.version === 1 && file.name === 'Women, HF (v2)' && !('cohortId' in file.model) && file.model.root.children[0].sex === 'female');
    // import: as text or object; bare model works; becomes a new row owned by the importer, with no cohort to compare
    r = await call('POST /api/pbuilder/queries/import', { user: B, body: { data: r.text } }); assert.ok(r.body.success && r.body.query.name === 'Women, HF (v2)' && r.body.query.cohortId === null);
    const imp = r.body.query.id; assert.notStrictEqual(imp, id);
    r = await call('GET /api/pbuilder/queries/:id', { user: B, params: { id: String(imp) } }); assert.strictEqual(r.body.cohortChanged.changed, false);
    r = await call('POST /api/pbuilder/queries/import', { user: B, body: { data: qm, name: 'Bare model' } }); assert.ok(r.body.success && r.body.query.name === 'Bare model');
    // import is re-validated: bad JSON, wrong kind, newer version, invalid model, unknown fields, oversize
    const imp400 = async (body, re) => { const x = await call('POST /api/pbuilder/queries/import', { user: B, body }); assert.strictEqual(x.status, 400, JSON.stringify(body).slice(0, 80)); assert.match(x.body.error, re); };
    await imp400({ data: '{not json' }, /not valid JSON/); await imp400({ data: '[1]' }, /Choose a query file/); await imp400({}, /Choose a query file/);
    await imp400({ data: { kind: 'something-else', version: 1, model: qm } }, /not a Pattern Builder query/);
    await imp400({ data: { kind: 'vibe-rounds-pattern-query', version: 2, model: qm } }, /newer version/);
    await imp400({ data: { kind: 'vibe-rounds-pattern-query', version: 1, model: { mode: 'v2', root: { op: 'and', children: [{ block: 'no_such_block' }] } } } }, /./);
    await imp400({ data: Object.assign({}, qm, { evil: "'; DROP TABLE cohorts;--" }) }, /Unknown field "evil"/);
    await imp400({ data: JSON.stringify({ pad: 'x'.repeat(300000) }) }, /too large/);
    assert.strictEqual((await dbq.query('SELECT count(*)::int AS n FROM cohorts')).rows[0].n, 2, 'import cannot touch other tables');
    // limit per person, delete
    for (let i = 0; i < S.MAX_PER_PERSON - 2; i++) await dbq.query(`INSERT INTO pattern_queries (name, model, mode, owner_id) VALUES ('f', '{}', 'v2', '2')`);
    r = await call('POST /api/pbuilder/queries', { user: B, body: { name: 'one too many', model: qm } }); assert.strictEqual(r.status, 409); assert.match(r.body.error, /limit/);
    r = await call('DELETE /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } }); assert.ok(r.body.success && r.body.deleted === id);
    assert.strictEqual((await call('GET /api/pbuilder/queries', { user: A })).body.queries.length, 0);
    r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: String(id) } }); assert.strictEqual(r.status, 404);
    // a stored model that is no longer valid is refused on load with a clear message (not a crash)
    await dbq.query(`INSERT INTO pattern_queries (id, name, model, mode, owner_id) VALUES (9000, 'old', '{"mode":"v2","root":{"op":"and","children":[{"block":"gone"}]}}', 'v2', '1')`);
    r = await call('GET /api/pbuilder/queries/:id', { user: A, params: { id: '9000' } }); assert.strictEqual(r.status, 409); assert.match(r.body.error, /no longer valid/);
    // no sign-in (local use): rows belong to 'local'
    r = await call('POST /api/pbuilder/queries', { body: { name: 'local one', model: qm } }); assert.ok(r.body.success);
    assert.strictEqual((await dbq.query(`SELECT owner_id FROM pattern_queries WHERE name = 'local one'`)).rows[0].owner_id, 'local');
  }
  console.log('pattern-builder-check.js: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
