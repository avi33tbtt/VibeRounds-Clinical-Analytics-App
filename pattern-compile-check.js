// P7 check (run by pattern-builder-check.js): every block type is compiled and run on PGlite against planted patients, through the real
// scope (analytics.createEngine) and the real code expansion (knowledge.js). The expected sets are worked out by hand from the rows below.
'use strict';
const assert = require('assert');
module.exports = async PGlite => {
  const db = new PGlite();
  const q = async (sql, p) => { if (p && p.length) return db.query(sql, p); const r = await db.exec(sql); const l = r[r.length - 1] || { rows: [] }; return { rows: l.rows || [], rowCount: (l.rows || []).length }; };
  const pool = { query: q, connect: async () => ({ query: q, release() {} }) };
  const SN = 'http://snomed.info/sct', LO = 'http://loinc.org';
  const cc = (sys, code, display) => ({ coding: [{ system: sys, code, display }] });
  const J = o => "'" + JSON.stringify(o).replace(/'/g, "''") + "'";
  const dx = (p, code, display, date, status) => `('${p}', '${code}', '${SN}', '${date}', ${J({ code: cc(SN, code, display), clinicalStatus: { coding: [{ code: status || 'active' }] } })})`;
  const ob = (p, value, unit, date) => `('${p}', '4548-4', '${LO}', ${value}, '${unit}', '${date}', ${J({ code: cc(LO, '4548-4', 'Hemoglobin A1c') })})`;
  const enc = (p, cls, from, to, extra) => `('${p}', '${cls}', '${from}', '${to}', ${J(extra || {})})`;
  await db.exec(`
    CREATE TABLE cohorts (id serial PRIMARY KEY, name text, criteria_sql text, population_scope text, is_active boolean, updated_at timestamptz DEFAULT now());
    CREATE TABLE fhir_patient_q (patient_id text, gender text, birth_date date, json_content jsonb);
    CREATE TABLE fhir_diagnosis_q (patient_id text, code text, code_system text, onset_date date, json_content jsonb);
    CREATE TABLE fhir_observation_q (patient_id text, code text, code_system text, value numeric, unit text, effective_date date, json_content jsonb);
    CREATE TABLE fhir_medication_q (patient_id text, medication_code text, prescribed_date date, json_content jsonb);
    CREATE TABLE fhir_procedure_q (patient_id text, code text, performed_date date, json_content jsonb);
    CREATE TABLE fhir_allergy_q (patient_id text, substance text, reaction text, severity text, json_content jsonb);
    CREATE TABLE fhir_immunization_q (patient_id text, vaccine_code text, occurrence_date date, json_content jsonb);
    CREATE TABLE fhir_encounter_q (patient_id text, encounter_type text, start_date date, end_date date, json_content jsonb);
    CREATE TABLE fhir_coverage_q (patient_id text, payer_type_code text, payer_name text, plan_name text, status text, period_start date, period_end date);
    CREATE TABLE fhir_eob_q (patient_id text, encounter_id text, claim_type text, status text, outcome text, service_start date, billed_amount numeric, allowed_amount numeric, paid_amount numeric, patient_amount numeric, payer_type_code text, fhir_resource_type text, fhir_resource_id text, json_content jsonb);
    INSERT INTO fhir_patient_q VALUES ('A', 'female', '1950-01-01', '{}'), ('B', 'male', '1990-01-01', '{}'), ('C', 'female', '2000-01-01', '{"deceasedDateTime":"2025-12-20"}');
    -- A: diabetes type 2 (child of diabetes mellitus) + metformin. B: diabetes, resolved, no drug. C: neither.
    INSERT INTO fhir_diagnosis_q VALUES ${dx('A', '44054006', 'Type 2 diabetes mellitus', '2025-01-01')}, ${dx('B', '44054006', 'Type 2 diabetes mellitus', '2025-06-01', 'resolved')}, ${dx('C', '38341003', 'Hypertensive disorder', '2025-01-01')};
    INSERT INTO fhir_medication_q VALUES ('A', '861007', '2025-01-10', ${J({ status: 'active', medicationCodeableConcept: cc('http://www.nlm.nih.gov/research/umls/rxnorm', '861007', 'Metformin 500 MG') })});
    -- A: 7.0 then 9.0 %. B: 9.5 then 6.0 %. C: 80 mmol/mol (another unit, never compared with %).
    INSERT INTO fhir_observation_q VALUES ${ob('A', 7.0, '%', '2025-02-01')}, ${ob('A', 9.0, '%', '2025-12-01')}, ${ob('B', 9.5, '%', '2025-06-02')}, ${ob('B', 6.0, '%', '2025-12-02')}, ${ob('C', 80, 'mmol/mol', '2025-12-03')};
    INSERT INTO fhir_procedure_q VALUES ('A', '80146002', '2025-03-01', ${J({ code: cc(SN, '80146002', 'Appendectomy') })});
    INSERT INTO fhir_allergy_q VALUES ('B', 'Penicillin', NULL, NULL, ${J({ code: cc(SN, '91936005', 'Penicillin allergy') })});
    INSERT INTO fhir_immunization_q VALUES ('C', '140', '2025-10-01', ${J({ vaccineCode: cc('http://hl7.org/fhir/sid/cvx', '140', 'Influenza vaccine') })});
    -- A: two inpatient stays 10 days apart (the first lasts 5 days, with an ICU child and a discharge to home). B: one ED visit. C: one old outpatient visit.
    INSERT INTO fhir_encounter_q VALUES ${enc('A', 'IMP', '2025-11-01', '2025-11-06', { hospitalization: { dischargeDisposition: { coding: [{ code: 'home' }] } } })}, ${enc('A', 'ACUTE', '2025-11-02', '2025-11-03', { type: [{ text: 'Intensive care unit stay' }] })},
      ${enc('A', 'IMP', '2025-11-16', '2025-11-18')}, ${enc('B', 'EMER', '2025-12-10', '2025-12-10')}, ${enc('C', 'AMB', '2024-01-01', '2024-01-01')};
    INSERT INTO fhir_coverage_q VALUES ('A', 'medicare', 'x', 'x', 'active', '2020-01-01', NULL), ('B', 'commercial', 'x', 'x', 'cancelled', '2024-01-01', '2025-06-30');
    INSERT INTO fhir_eob_q VALUES ('A', NULL, 'institutional', 'active', 'complete', '2025-11-01', 10000, 8000, 7000, 1000, 'medicare', 'ExplanationOfBenefit', 'e1', '{}'), ('B', NULL, 'professional', 'active', 'denied', '2025-12-10', 500, 0, 0, 500, 'commercial', 'ExplanationOfBenefit', 'e2', '{}');`);

  const app = { locals: {}, get() {}, post() {}, delete() {} };
  require('./knowledge').snomedQuery(app, pool, { sanitizeBatchId: s => s });
  const engine = require('./analytics').createEngine(pool, { sanitizeBatchId: s => s });
  const PB = require('./pattern-builder'), deps = { pool, engine, expand: app.locals.vrExpand };
  // the hierarchy and the dictionary, built the way the page builds them
  await app.locals.vrExpand({ domain: 'dx', mode: 'exact', codes: [], batchId: 'q' }).catch(() => {});
  const H = {}; require('./knowledge').snomedQuery({ locals: {}, get: (p, h) => { H[p] = h; }, post: (p, h) => { H[p] = h; }, delete() {} }, pool, { sanitizeBatchId: s => s });
  const res = { status() { return this; }, json(b) { this.body = b; return this; } };
  await H['/api/snomed/status']({ query: {} }, res);
  await db.exec(`INSERT INTO snomed_isa (child_code, parent_code, source) VALUES ('44054006', '73211009', 'demo')`);
  await H['/api/snomed/dictionary/build']({ body: { domains: ['dx'], batchId: 'q' } }, res); assert.ok(res.body.success, JSON.stringify(res.body));
  await db.exec(`INSERT INTO cohorts (name, population_scope, is_active) VALUES ('All', 'batch:q', TRUE)`);

  const cond = (code, display, extra) => Object.assign({ block: 'condition', codes: [{ sys: 'snomed', code, display }] }, extra);
  const DM = cond('44054006', 'Type 2 diabetes mellitus'), MET = { block: 'medication', codes: [{ sys: 'rxnorm', code: '861007', display: 'Metformin 500 MG' }] };
  const lab = extra => Object.assign({ block: 'lab', codes: [{ sys: 'loinc', code: '4548-4', display: 'Hemoglobin A1c' }] }, extra);
  const gte8 = { op: 'gte', value: 8, unit: '%' }, not = n => ({ op: 'not', children: [n] });
  const compile = (children, mode, op) => PB.compileModel(deps, { mode: mode || 'v4', enrich: ['dx'], root: { op: op || 'and', children } });
  const run = async (name, want, children, mode, op) => {
    const r = await compile(children, mode, op);
    let got; try { got = (await q(r.full, r.out.params)).rows.map(x => x.patient_id).join(''); } catch (e) { throw new Error(name + ': ' + e.message + '\n' + r.out.sql); }
    assert.strictEqual(got, want, name + ' -> ' + got + '\n' + r.out.sql + '\n' + JSON.stringify(r.out.params));
    if (!SKIP_CRITERIA.has(name)) {   // P7b: the cohort criteria on the plain tables match the same patients
      const k = await PB.compileModel(deps, { mode: mode || 'v4', enrich: ['dx'], root: { op: op || 'and', children } }, { target: 'criteria' });
      const sql = 'SELECT patient_id FROM fhir_patient_q WHERE (' + k.criteria.replace(/\bfhir_(patient|encounter|observation|diagnosis|procedure|medication|allergy|immunization|coverage|eob)\b(?!_)/g, 'fhir_$1_q') + ') ORDER BY patient_id';
      let got2; try { got2 = (await q(sql)).rows.map(x => x.patient_id).join(''); } catch (e) { throw new Error(name + ' (criteria): ' + e.message + '\n' + k.criteria); }
      assert.strictEqual(got2, want, name + ' (criteria) -> ' + got2 + '\n' + k.criteria);
      assert.ok(require('./security').sqlGuard.prepareCriteria(k.criteria).ok && k.criteria.length < 20000 && !/\$\d/.test(k.criteria.replace(/'[^']*'/g, '')), name + ': the guard accepts it');
    }
    return r;
  };
  const SKIP_CRITERIA = new Set(['lab abnormal runs', 'lab abnormal v1', 'high cost']);   // refused on purpose (P7b-b), checked below
  await run('dx', 'AB', [DM]);
  await run('dx and drug', 'A', [DM, MET]);
  await run('dx without drug', 'B', [DM, not(MET)]);
  await run('neither', 'C', [not(DM), not(MET)]);
  await run('or', 'AC', [MET, cond('38341003', 'Hypertensive disorder')], 'v2', 'or');
  await run('parent exact', '', [cond('73211009', 'Diabetes mellitus')]);
  const d = await run('descendants', 'AB', [cond('73211009', 'Diabetes mellitus', { match: 'descendants' })]);
  assert.match(d.out.explain, /and descendants \(2 codes in all\)/);
  await run('active only', 'A', [Object.assign({ status: 'active' }, DM)]);
  await run('other system is not matched', '', [{ block: 'condition', codes: [{ sys: 'icd10', code: '44054006' }] }], 'v2');
  await run('v1 text', 'AB', [cond('x', 'type 2 diabetes')], 'v1');
  await run('lab any', 'AB', [lab({ value: gte8 })]);
  await run('lab last', 'A', [lab({ value: gte8, pick: 'last' })]);
  await run('lab first', 'B', [lab({ value: gte8, pick: 'first' })]);
  await run('lab mean', 'A', [lab({ value: { op: 'gte', value: 7.9, unit: '%' }, pick: 'mean' })]);
  await run('lab between', 'A', [lab({ value: { op: 'between', value: [7, 7.5], unit: '%' } })]);
  await run('lab window', 'B', [lab({ value: { op: 'lt', value: 7, unit: '%' }, window_days: 30 })]);
  await run('lab at least', 'AB', [lab({ at_least: 2 })]);
  await run('lab abnormal runs', 'AB', [lab({ abnormal: true, value: { op: 'gte', value: 6.5, unit: '%' } })]);
  await run('lab abnormal v1', 'AB', [lab({ abnormal: true, value: { op: 'gte', value: 6.5, unit: '%' } })], 'v1');
  await run('procedure', 'A', [{ block: 'procedure', codes: [{ sys: 'snomed', code: '80146002' }] }]);
  await run('allergy', 'B', [{ block: 'allergy', codes: [{ sys: 'snomed', code: '91936005' }] }]);
  await run('immunization', 'C', [{ block: 'immunization', codes: [{ sys: 'cvx', code: '140' }] }]);
  await run('age and sex', 'A', [{ block: 'demographic', age: { op: 'gte', value: 60 }, sex: 'female' }]);
  await run('two inpatient', 'A', [{ block: 'utilization', count: { op: 'gte', value: 2 } }]);
  await run('no inpatient', 'BC', [{ block: 'utilization', count: { op: 'eq', value: 0 } }]);
  await run('ED in window', 'B', [{ block: 'utilization', cls: 'EMER', count: { op: 'gte', value: 1 }, window_days: 30 }]);
  await run('los', 'A', [{ block: 'los', days: { op: 'gte', value: 4 } }]);
  await run('icu', 'A', [{ block: 'icu' }]);
  await run('readmission', 'A', [{ block: 'readmission' }]);
  await run('readmission too short', '', [{ block: 'readmission', days: 5 }]);
  await run('discharge', 'A', [{ block: 'discharge', disposition: 'home' }]);
  await run('payer ever', 'B', [{ block: 'payer', payer_types: ['commercial'] }]);
  await run('payer on date', '', [{ block: 'payer', payer_types: ['commercial'], on: '2025-12-01' }]);
  await run('uninsured now', 'BC', [{ block: 'payer', uninsured: true }]);
  await run('uninsured ever', 'C', [{ block: 'payer', uninsured: true }], 'v2');
  await run('gap', 'BC', [{ block: 'coverage_gap', days: { op: 'gt', value: 100 } }]);
  await run('claim sum', 'A', [{ block: 'claim_amount', amount: { op: 'gt', value: 100 } }]);
  await run('claim none', 'BC', [{ block: 'claim_amount', amount: { op: 'eq', value: 0 } }]);
  await run('denied', 'B', [{ block: 'claim_count', denied_only: true }]);
  await run('high cost', 'A', [{ block: 'high_cost', percent: 50 }]);
  await run('died', 'C', [{ block: 'death' }]);
  await run('alive', 'AB', [{ block: 'death', died: false }]);
  await run('last seen gap', 'C', [{ block: 'last_seen_gap', days: 365 }]);
  const anchor = Object.assign({ id: 'a' }, DM), rel = (r, days) => Object.assign({ time: Object.assign({ rel: r, anchor: 'a' }, days === undefined ? {} : { days }) }, MET);
  await run('after', 'A', [anchor, rel('after')]);
  await run('before', '', [anchor, rel('before')]);
  await run('within 30', 'A', [anchor, rel('within_days', 30)]);
  await run('within 5', '', [anchor, rel('within_days', 5)]);
  await run('after by at most 5', '', [anchor, rel('after', 5)]);
  // criteria refusals name the block; V3 / V5 are not built yet
  const kc = (children, mode) => PB.compileModel(deps, { mode: mode || 'v4', enrich: ['dx'], root: { op: 'and', children } }, { target: 'criteria' });
  await assert.rejects(() => kc([{ block: 'high_cost', percent: 50 }]), e => e.status === 400 && /"High-cost[^"]*" block/.test(e.message));
  await assert.rejects(() => kc([lab({ abnormal: true })]), e => e.status === 400 && /reference range/.test(e.message));
  await assert.rejects(() => kc([{ block: 'condition', codes: Array.from({ length: 200 }, (_, i) => ({ sys: 'snomed', code: String(100000 + i).padEnd(99, '7') })) }]), e => e.status === 400 && /too long/.test(e.message));
  // a long ICD-10 list shrinks to one LIKE per category when the data holds no other code of that category
  const longList = { block: 'condition', codes: Array.from({ length: 200 }, (_, i) => ({ sys: 'icd10', code: ('E11.' + i).padEnd(99, 'x') })) };
  const shrunk = await kc([longList], 'v2'); assert.ok(shrunk.criteria.includes("LIKE 'E11%'") && shrunk.criteria.length < 3000, shrunk.criteria.slice(0, 200));
  await db.exec(`INSERT INTO fhir_patient_q VALUES ('F', 'male', '1970-01-01', '{}'); INSERT INTO fhir_diagnosis_q VALUES ('F', 'E11.9', 'http://hl7.org/fhir/sid/icd-10', '2025-05-01', '{}')`);
  await assert.rejects(() => kc([longList], 'v2'), e => e.status === 400 && /too long/.test(e.message), 'E11.9 is in the data but not in the list: no shrinking');
  // warnings and refusals
  const w = await compile([lab({ value: gte8 }), { block: 'claim_count' }]); assert.deepStrictEqual(w.out.warnings, []);
  await assert.rejects(() => compile([{ block: 'lab', codes: [] }]), e => e.status === 400 && /choose at least one code/.test(e.message));
  // P8: run. Planted cohort A B C F: diabetes AND NOT metformin = B
  const deps2 = Object.assign({}, deps, { readPool: pool, minCell: 1 }), mb = (children, mode) => ({ model: { mode: mode || 'v4', enrich: ['dx'], root: { op: 'and', children } } });
  let rr = await PB.runModel(deps2, mb([DM, not(MET)]));
  assert.strictEqual(rr.total, 1); assert.deepStrictEqual(rr.ids, ['B']); assert.strictEqual(rr.cohortSize, 4); assert.strictEqual(rr.percent, 25);
  assert.deepStrictEqual(rr.blocks.map(b => [b.block, b.count]), [['condition', 2], ['medication', 1]]);
  assert.ok(rr.sql.includes('WITH') && rr.explain && typeof rr.elapsedMs === 'number' && rr.mode === 'v4' && !rr.hidden);
  rr = await PB.runModel(deps2, Object.assign(mb([DM]), { pageSize: 1 })); assert.deepStrictEqual([rr.ids, rr.hasMore, rr.total], [['A'], true, 2]);
  rr = await PB.runModel(deps2, Object.assign(mb([DM]), { pageSize: 1, page: 1 })); assert.deepStrictEqual([rr.ids, rr.hasMore], [['B'], false]);
  rr = await PB.runModel(Object.assign({}, deps2, { minCell: 2 }), mb([DM, not(MET)]));   // small cells: 1 patient is hidden, 2 is shown
  assert.strictEqual(rr.total, null); assert.deepStrictEqual(rr.ids, []); assert.match(rr.hidden, /Fewer than 2/); assert.deepStrictEqual(rr.blocks.map(b => [b.count, b.hidden]), [[2, false], [null, true]]);
  const cid = (await q('SELECT id FROM cohorts WHERE is_active')).rows[0].id;
  rr = await PB.runModel(deps2, { model: Object.assign({ cohortId: cid }, mb([DM]).model) }); assert.strictEqual(rr.total, 2);
  await assert.rejects(() => PB.runModel(deps2, { model: Object.assign({ cohortId: cid + 99 }, mb([DM]).model) }), e => e.status === 409 && /changed/.test(e.message));
  await assert.rejects(() => PB.runModel(deps2, Object.assign(mb([DM]), { cohortStamp: '2001-01-01T00:00:00Z' })), e => e.status === 409 && /edited/.test(e.message));
  await assert.rejects(() => PB.runModel(deps2, Object.assign(mb([DM]), { page: -1 })), e => e.status === 400);
  await assert.rejects(() => PB.runModel(deps2, mb([{ block: 'lab', codes: [] }])), e => e.status === 400);
  // V3 / V5: an approved enrichment code counts, V2 / V4 ignore it
  await db.exec(`CREATE TABLE code_enrichment (id serial PRIMARY KEY, domain text, text_key text, system text, code text, display text, assertion text DEFAULT 'confirmed', status text, reviewed_at timestamp, confidence numeric);
    INSERT INTO fhir_patient_q VALUES ('D', 'male', '1980-01-01', '{}');
    INSERT INTO fhir_diagnosis_q VALUES ('D', NULL, NULL, '2025-05-01', '{"code":{"text":"sugar disease"}}');
    INSERT INTO code_enrichment (domain, text_key, system, code, display, status, reviewed_at) VALUES ('dx', 'sugar disease', '${SN}', '44054006', 'Type 2 diabetes mellitus', 'approved', now())`);
  await run('v2 ignores enrichment', 'AB', [DM], 'v2'); await run('v3 uses it', 'ABD', [DM], 'v3'); await run('v5 uses it', 'ABD', [DM], 'v5');
  rr = await PB.runModel(deps2, mb([DM], 'v3')); assert.deepStrictEqual(rr.ids, ['A', 'B', 'D'], 'an approved enrichment row adds D to the run'); rr = await PB.runModel(deps2, mb([DM], 'v2')); assert.deepStrictEqual(rr.ids, ['A', 'B']);
  // ---- P12: compare modes. Same blocks, no enrichment vs approved enrichment: D is the one the enrichment adds ----
  let cm = await PB.compareModes(deps2, { pair: 'v2v3', model: mb([DM], 'v2').model });
  assert.deepStrictEqual([cm.low.mode, cm.low.total, cm.high.mode, cm.high.total, cm.difference], ['v2', 2, 'v3', 3, 1]); assert.strictEqual(cm.summary, 'Enrichment added 1 patient.');
  assert.deepStrictEqual(cm.enrichUsed, ['dx']); assert.strictEqual(cm.enrichDefaulted, false); assert.strictEqual(cm.cohortSize, 5);
  assert.ok(!('ids' in cm) && !('sql' in cm), 'counts only');
  cm = await PB.compareModes(deps2, { pair: 'v4v5', model: mb([DM], 'v4').model }); assert.deepStrictEqual([cm.low.total, cm.high.total, cm.difference], [2, 3, 1]);
  cm = await PB.compareModes(deps2, { pair: 'v2v3', model: Object.assign({}, mb([DM]).model, { enrich: ['rx'] }) });   // enrichment ticked for another domain: nothing added
  assert.deepStrictEqual([cm.difference, cm.summary], [0, 'Enrichment changed nothing: both runs give 2 patients.']);
  cm = await PB.compareModes(deps2, { pair: 'v2v3', model: Object.assign({}, mb([DM]).model, { enrich: [] }) });   // none ticked: all six, said so
  assert.strictEqual(cm.enrichDefaulted, true); assert.strictEqual(cm.enrichUsed.length, 6); assert.strictEqual(cm.difference, 1); assert.ok(cm.warnings.some(w => /No enrichment domain was ticked/.test(w)));
  cm = await PB.compareModes(deps2, { pair: 'v2v3', model: mb([DM, not(MET)], 'v2').model }); assert.deepStrictEqual([cm.low.total, cm.high.total, cm.difference], [1, 2, 1], 'D has no metformin, so NOT metformin keeps D');
  // small cells: a hidden count hides the difference too
  cm = await PB.compareModes(Object.assign({}, deps2, { minCell: 3 }), { pair: 'v2v3', model: mb([DM], 'v2').model });
  assert.deepStrictEqual([cm.low.total, cm.low.hidden === null, cm.high.total, cm.difference], [null, false, 3, null]); assert.match(cm.summary, /minimum cell size/);
  // refusals
  const bad = b => assert.rejects(() => PB.compareModes(deps2, b), e => e.status === 400);
  await bad({ model: mb([DM]).model }); await bad({ pair: 'v1v2', model: mb([DM]).model }); await bad({ pair: 'v2v3' }); await bad({ pair: 'v2v3', model: [] });
  await bad({ pair: 'v2v3', model: Object.assign({}, mb([DM]).model, { enrich: 'dx' }) }); await bad({ pair: 'v2v3', model: Object.assign({}, mb([DM]).model, { enrich: ['zz'] }) });
  await bad({ pair: 'v2v3', model: mb([{ block: 'lab', codes: [] }]).model });
  await assert.rejects(() => PB.compareModes(deps2, { pair: 'v2v3', model: mb([DM]).model, cohortStamp: '2001-01-01T00:00:00Z' }), e => e.status === 409 && /edited/.test(e.message));
  // ---- P13: what the routes hand to the audit log: counts and ids only, never the question, SQL, codes or patient ids ----
  {
    const R = {}, app = { get() {}, post: (pp, h) => { R[pp] = h; }, delete() {} };
    PB.__register(app, deps2.pool, deps2.engine, { fail: (res, w, e) => res.status(500).json({ success: false, error: e.message }), readPool: pool });
    const hit = async (route, body) => { const req = { body }, out = {}; await R[route](req, { set() {}, status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } }); return { req, out }; };
    const dmModel = mb([DM], 'v2').model;
    let h = await hit('/api/pbuilder/run', { model: dmModel, page: 0 });
    assert.ok(h.out.body.success && h.req.auditDetails, JSON.stringify(h.out.body)); const ad = h.req.auditDetails;
    assert.deepStrictEqual([ad.mode, ad.blocks, ad.page, ad.ids_returned, typeof ad.cohort_size], ['v2', 1, 0, 0, 'number'], 'ids are counted, not listed');
    assert.strictEqual(ad.hidden, true); assert.strictEqual(ad.total, undefined, 'a count under the minimum is not logged');
    const flat = JSON.stringify(h.req.auditDetails); assert.ok(!flat.includes('44054006') && !/SELECT|FROM/i.test(flat) && !flat.includes('"A"') && !flat.includes('"B"'), 'no codes, SQL or patient ids: ' + flat);
    h = await hit('/api/pbuilder/compile', { model: dmModel }); assert.ok(h.req.auditDetails.blocks === 1 && h.req.auditDetails.mode === 'v2' && !/SELECT|44054006/.test(JSON.stringify(h.req.auditDetails)), JSON.stringify(h.req.auditDetails));
    h = await hit('/api/pbuilder/compare', { pair: 'v2v3', model: dmModel }); assert.ok(h.req.auditDetails.pair === 'v2v3' && h.req.auditDetails.hidden === true && h.req.auditDetails.difference === undefined, JSON.stringify(h.req.auditDetails));
    h = await hit('/api/pbuilder/run', { model: { mode: 'v9' } }); assert.strictEqual(h.out.status, 400); assert.strictEqual(h.req.auditDetails, undefined, 'a refused request records no details');
  }
  // ---- P8b: create a cohort from the query (same store as POST /api/cohorts), then read it back the way the Analytics tab does ----
  await db.exec(`ALTER TABLE cohorts ADD COLUMN description text, ADD COLUMN source_query jsonb`);
  const store = { withCohortLock: async fn => fn({ query: q }), listBatchSuffixes: async () => ['q'] };
  const deps3 = Object.assign({}, deps2, { createCohort: (input, src) => require('./cohort-store').createCohort(store, input, src) });
  const ids = async () => { const sc = await engine.resolveScope({}); return (await q(`${sc.with} SELECT patient_id FROM p ORDER BY 1`)).rows.map(x => x.patient_id); };
  const activeRow = async () => (await q('SELECT * FROM cohorts WHERE is_active')).rows;
  const women = [{ block: 'demographic', sex: 'female' }];
  await assert.rejects(() => PB.saveCohort(deps3, Object.assign(mb([DM]), { name: '  ' })), e => e.status === 400 && /name is required/.test(e.message));
  await assert.rejects(() => PB.saveCohort(deps3, Object.assign(mb([DM]), { name: 'x', scope: 'other' })), e => e.status === 400);
  await assert.rejects(() => PB.saveCohort(deps3, Object.assign(mb([DM]), { name: 'x', expected: 99 })), e => e.status === 409 && /changed since the preview/.test(e.message));
  await assert.rejects(() => PB.saveCohort(deps3, Object.assign(mb([{ block: 'high_cost', percent: 50 }]), { name: 'x' })), e => e.status === 400 && /High-cost/.test(e.message));
  assert.strictEqual((await q('SELECT count(*)::int AS n FROM cohorts')).rows[0].n, 1, 'nothing was saved by a refused request');
  let pv = await PB.previewCohort(deps3, mb([DM], 'v3')); assert.strictEqual(pv.count, 3); assert.match(pv.description, /^Within cohort "All": /);
  assert.strictEqual((await PB.previewCohort(Object.assign({}, deps3, { minCell: 5 }), mb([DM]))).count, null, 'small counts are hidden');
  // narrow: first a cohort of women, then "diabetes" within it
  let made = await PB.saveCohort(deps3, Object.assign(mb(women), { name: 'Women', scope: 'whole' }));
  assert.deepStrictEqual(await ids(), ['A', 'C']); assert.strictEqual((await activeRow()).length, 1);
  made = await PB.saveCohort(deps3, Object.assign(mb([DM], 'v3'), { name: 'Women with diabetes', description: 'd', expected: 1 }));
  assert.ok(made.cohort.is_active && made.cohort.population_scope === 'batch:q' && made.cohort.criteria_sql.includes('gender') && made.cohort.criteria_sql.includes(') AND ('));
  assert.deepStrictEqual(await ids(), ['A'], 'the new cohort selects the run\'s patients'); assert.strictEqual((await activeRow())[0].name, 'Women with diabetes');
  assert.strictEqual(made.cohort.source_query.mode, 'v3'); assert.deepStrictEqual(made.cohort.source_query.enrich, ['dx']); assert.ok(!('cohortId' in made.cohort.source_query));
  assert.ok((await PB.runModel(deps2, { model: made.cohort.source_query })).total === 1, 'the stored query runs again');
  // whole population: the selected cohort (A only) is not applied
  assert.strictEqual((await PB.previewCohort(deps3, Object.assign(mb([DM]), { scope: 'whole' }))).count, 2);
  made = await PB.saveCohort(deps3, Object.assign(mb([DM]), { name: 'All diabetes', scope: 'whole' }));
  assert.deepStrictEqual(await ids(), ['A', 'B']); assert.ok(!made.cohort.criteria_sql.includes('gender'), 'the selected cohort (women) is not part of it');
  // the route answers like the others
  const P = {}; PB({ locals: { vrExpand: deps.expand, vrCreateCohort: deps3.createCohort }, get() {}, post: (p, h) => { P[p] = h; } }, pool, engine, { fail: (res2, w2, e) => res2.status(500).json({ error: e.message }), readPool: pool });
  const post = async (p, body) => { let code = 200, o; await P[p]({ body }, { set() {}, status(c) { code = c; return this; }, json(j) { o = j; return this; } }); return { code, o }; };
  let hr = await post('/api/pbuilder/cohort/preview', mb([DM])); assert.strictEqual(hr.code, 200, JSON.stringify(hr.o));
  hr = await post('/api/pbuilder/cohort', mb([DM])); assert.strictEqual(hr.code, 400);
  // ---- P9: English to query on the real dictionary and compiler, with a mocked model ----
  const R9 = {}; let prompt = '';
  PB({ locals: { vrExpand: deps.expand }, get() {}, post: (p, h) => { R9[p] = h; } }, pool, engine, { fail: () => {}, getConfig: async () => ({ apiKey: 'k', model: 'm/x' }),
    askModel: async (cfg, messages) => { prompt = messages[0].content; return JSON.stringify({ root: { op: 'and', children: [{ block: 'condition', codes: [{ sys: 'snomed', code: '44054006' }] }] } }); } });
  let c9 = 200, o9; const req9 = { body: { question: 'people with type 2 diabetes', mode: 'v4' } }; await R9['/api/pbuilder/ask'](req9, { set() {}, status(c) { c9 = c; return this; }, json(j) { o9 = j; return this; } });
  assert.strictEqual(c9, 200, JSON.stringify(o9));
  // P13: the audit gets the length of the question and counts, never the words
  assert.ok(req9.auditDetails && req9.auditDetails.question_chars === 'people with type 2 diabetes'.length && req9.auditDetails.mode === 'v4' && req9.auditDetails.blocks >= 1, JSON.stringify(req9.auditDetails));
  assert.ok(!/diabetes|44054006/i.test(JSON.stringify(req9.auditDetails)), 'no question words or codes in the audit details'); assert.ok(prompt.includes('dx | snomed | 44054006 |')); assert.match(o9.explain, /44054006/);
  assert.ok((await PB.runModel(deps2, { model: o9.model })).total >= 1, 'the built query runs');
  console.log('pattern-compile-check.js: all checks passed');
};
