/*
 * disease-e2e-check.js - OPTIONAL end-to-end check of the disease modules on synthetic data (task S4).
 * Not part of `npm test`. PGlite is not a dependency:
 *
 *   npm install
 *   npm install --no-save @electric-sql/pglite
 *   npm run check:disease:e2e
 *
 * Generates a bundle with `disease: true`, loads it into in-memory fhir_*_e2e tables (same columns and first-coding
 * extraction as /api/import-fhir in server.js; not that route itself), runs every disease analytic in V2 and V4 through
 * the real engine, then (1) fails on any section or listed row that should have patients but is zero and
 * (2) compares dm2, htn and dm2_htn counts with counts taken from the bundle alone.
 * All problems are collected and printed together.
 */
'use strict';
const { PGlite } = require('@electric-sql/pglite');
const { generateBundle } = require('./synthetic');
const dm = require('./disease-module');
const { createEngine } = require('./analytics');

const END = '2024-12-31', COUNT = 1500, SEED = 7, B = 'e2e';

// resourceType -> [table, [[column, type, value(resource)]]]
const ref = r => String((r.subject || r.patient || {}).reference || 'unknown').replace(/^Patient\//, '');
const coding = c => (c && c.coding && c.coding[0]) || {};
const pid = ['patient_id', 'text', ref];
const code = (col, field) => [col, 'text', r => coding(r[field]).code || null];
const system = field => ['code_system', 'text', r => coding(r[field]).system || null];
const TABLES = {
  Patient: ['patient', [['patient_id', 'text', r => r.id], ['gender', 'text', r => r.gender || 'unknown'], ['birth_date', 'date', r => r.birthDate || null]]],
  Condition: ['diagnosis', [pid, code('code', 'code'), system('code'), ['onset_date', 'date', r => r.onsetDateTime || r.recordedDate || null]]],
  Observation: ['observation', [pid, code('code', 'code'), system('code'), ['value', 'numeric', r => (r.valueQuantity ? r.valueQuantity.value : r.valueInteger) ?? null], ['unit', 'text', r => (r.valueQuantity && r.valueQuantity.unit) || null], ['effective_date', 'timestamp', r => r.effectiveDateTime || r.issued || null]]],
  MedicationStatement: ['medication', [pid, code('medication_code', 'medicationCodeableConcept'), ['prescribed_date', 'timestamp', r => r.effectiveDateTime || r.authoredOn || null]]],
  Encounter: ['encounter', [pid, ['encounter_type', 'text', r => (r.class && r.class.code) || null], ['start_date', 'timestamp', r => (r.period && r.period.start) || null], ['end_date', 'timestamp', r => (r.period && r.period.end) || null]]],
  Procedure: ['procedure', [pid, code('code', 'code'), ['performed_date', 'timestamp', r => r.performedDateTime || (r.performedPeriod && r.performedPeriod.start) || null]]],
  Immunization: ['immunization', [pid, code('vaccine_code', 'vaccineCode'), ['occurrence_date', 'timestamp', r => r.occurrenceDateTime || null]]],
  AllergyIntolerance: ['allergy', [pid, ['substance', 'text', r => coding(r.code).display || (r.code && r.code.text) || null], ['reaction', 'text', () => null], ['severity', 'text', r => (r.reaction && r.reaction[0] && r.reaction[0].severity) || null]]]
};
TABLES.MedicationRequest = TABLES.MedicationStatement;

async function load(db, resources) {
  const done = new Set();
  for (const [type, [name, cols]] of Object.entries(TABLES)) {
    if (done.has(name)) continue;
    done.add(name);
    const table = `fhir_${name}_${B}`;
    await db.exec(`CREATE TABLE ${table} (${cols.map(c => `${c[0]} ${c[1]}`).join(', ')}, json_content jsonb)`);
    const rows = resources.filter(r => TABLES[r.resourceType] && TABLES[r.resourceType][0] === name);
    for (let i = 0; i < rows.length; i += 500) {
      const params = [];
      const values = rows.slice(i, i + 500).map(r => `(${[...cols.map(c => [c[2](r), c[1]]), [JSON.stringify(r), 'jsonb']].map(([v, t]) => { params.push(v); return `$${params.length}::${t}`; }).join(', ')})`);
      await db.query(`INSERT INTO ${table} VALUES ${values.join(', ')}`, params);
    }
  }
}

// ---- expected counts, from the bundle alone (no SQL) ----
function fromBundle(resources, profiles) {
  const day = s => (s ? String(s).slice(0, 10) : null);
  const patients = new Set(resources.filter(r => r.resourceType === 'Patient').map(r => r.id));
  const matches = (c, codes) => !!c && codes.some(k => (k.system === 'ICD10' ? c.startsWith(k.code) : c === k.code));
  const inTime = (d, v4) => !v4 || (d !== null && d <= END);
  const withDx = (codes, v4) => new Set(resources.filter(r => r.resourceType === 'Condition' && patients.has(ref(r)) && matches(coding(r.code).code, codes) && inTime(day(r.onsetDateTime || r.recordedDate), v4)).map(ref));
  const cohort = (p, v4) => (p.resolved || [p]).map(x => withDx(x.condition.codes, v4)).reduce((a, s) => new Set([...a].filter(id => s.has(id))));
  const onClass = (ids, cls, v4) => new Set(resources.filter(r => /^Medication(Statement|Request)$/.test(r.resourceType) && ids.has(ref(r)) && cls.rxnorm.includes(coding(r.medicationCodeableConcept).code) && inTime(day(r.effectiveDateTime || r.authoredOn), v4)).map(ref)).size;
  const out = {};
  for (const p of profiles.values()) for (const mode of ['v2', 'v4']) {
    const v4 = mode === 'v4', ids = cohort(p, v4);
    out[`${p.key}:${mode}`] = {
      cohort: ids.size,
      classes: Object.fromEntries((p.drugClasses || []).map(c => [c.name, onClass(ids, c, v4)])),
      complications: Object.fromEntries((p.complications || []).map(c => { const s = withDx(c.codes, v4); return [c.name, [...ids].filter(id => s.has(id)).length]; }))
    };
  }
  return out;
}

// ---- checks on one analytic result ----
const COUNT_COLS = ['patients', 'new_cases', 'patients_flagged', 'patients_with_a_gap', 'with_recent_result', 'with_result', 'patients_tested', 'patients_with_2_or_more_tests', 'patients_with_drug', 'patients_done_ever', 'patients_done', 'patients_with'];
const EVERY_ROW = ['by_class', 'by_rule', 'prevalence', 'items', 'both_conditions', 'shared_classes', 'shared_monitoring'];   // listed rows that must each have patients

function checkSections(label, sections, problems) {
  for (const s of sections) {
    if (s.name === 'thresholds') continue;
    const col = s.rows.length ? COUNT_COLS.find(c => c in s.rows[0]) : null;
    if (!s.rows.length) { problems.push(`${label} ${s.name}: no rows`); continue; }
    if (!col) { problems.push(`${label} ${s.name}: no known count column (${s.columns.join(', ')})`); continue; }
    if (!s.rows.some(r => Number(r[col]) > 0)) problems.push(`${label} ${s.name}: all zeros (${col})`);
    else if (EVERY_ROW.includes(s.name)) for (const r of s.rows) if (!(Number(r[col]) > 0)) problems.push(`${label} ${s.name}: zero row ${JSON.stringify(r)}`);
  }
}

async function main() {
  const profiles = dm.loadProfiles();
  const only = process.argv[2] || null;   // for example `ckd`: that disease's generator and analytics only
  const bundle = generateBundle({ count: COUNT, seed: SEED, endDate: END, disease: only || true }).bundle;
  const resources = bundle.entry.map(e => e.resource);
  const db = new PGlite();
  console.log(`loading ${resources.length} resources...`);
  await load(db, resources);
  const engine = createEngine({ query: (sql, params) => db.query(sql, params) });
  const expected = fromBundle(resources, profiles);
  const ids = dm.register({ def: () => {}, S: () => ({}) }, profiles).filter(id => !only || id.startsWith(only + '_'));   // ids only; the analytics themselves come from the real catalog
  const problems = [];
  const same = (what, got, want) => { if (Number(got) !== want) problems.push(`${what}: analytic ${got}, bundle ${want}`); };

  const textIds = ids.filter(id => /^(dm2|htn)_(control|treatment)$/.test(id));
  const runs = [...ids.flatMap(id => [[id, 'v2'], [id, 'v4']]), ...textIds.map(id => [id, 'v1'])];
  for (const [id, mode] of runs) {
    const label = `${id} ${mode}`;
    let res;
    try { res = await engine.run({ id, mode, batchId: B, useCohort: false, asOf: END }); }
    catch (e) { problems.push(`${label}: failed: ${e.message}`); continue; }
    const before = problems.length;
    checkSections(label, res.sections, problems);
    const p = [...profiles.values()].find(x => id.startsWith(x.key.replace(/-/g, '_') + '_') && dm.BUILDERS[id.slice(x.key.length + 1)]);
    const want = p && expected[`${p.key}:${mode}`];
    if (mode === 'v1') { /* text mode: only the zero checks above (text and codes need not agree) */ }
    else if (!want) problems.push(`${label}: no profile found for this id`);
    else {
      const sec = n => (res.sections.find(s => s.name === n) || { rows: [] }).rows;
      const topic = id.slice(p.key.length + 1);
      if (topic === 'overview') same(`${label} denominator`, (sec('denominator')[0] || {}).patients, want.cohort);
      if (topic === 'treatment') for (const r of sec('by_class')) same(`${label} by_class ${r.drug_class}`, r.patients, want.classes[r.drug_class]);
      if (topic === 'complications') for (const r of sec('prevalence')) same(`${label} prevalence ${r.complication}`, r.patients, want.complications[r.complication]);
      if (topic === 'care_gaps' && mode === 'v4' && p.key === 'dm2') {
        const row = sec('gaps').find(r => r.gap.startsWith('Above goal on 2 or more dates'));
        if (!row || !(Number(row.patients) > 0)) problems.push(`${label}: no therapy inertia patients`);
      }
    }
    console.log(`${problems.length === before ? '  ok  ' : '  FAIL'} ${label}`);
  }
  await db.close();
  if (problems.length) { console.error(`\n${problems.length} problem(s):\n- ${problems.join('\n- ')}`); process.exit(1); }
  console.log(`disease end-to-end check passed (${ids.length} analytics in V2 and V4, ${textIds.length} in V1)`);
}

main().catch(e => { console.error(e); process.exit(1); });
