'use strict';
// Which analytics specs can a population (or the chosen patients of it) feed? (S7.09c4b; Marketplace encyclopedia chunk 7.3). READ-ONLY: SELECT only.
//   countPopulationSpecs(pool, populationKey, { demo, specs, patientIds, allSuffixes }) -> countSpecs answer + { population, suffixes }
// `pool` is anything with query(text, params) -> { rows } (the read-only pool). `populationKey` is `batch:<suffix>` or `group:<base>` (population.js); the tables are
// fhir_patient_<suffix>, fhir_observation_<suffix>, fhir_diagnosis_<suffix>, fhir_medication_<suffix>, fhir_procedure_<suffix> of every batch the key covers. Every
// patient of those batches counts once, also one with no rows (a patient with nothing is "missing"). `patientIds`, if given, keeps only those patients: a Set of ids
// (any batch), or a Map batch suffix -> Set of ids (a cohort's criteria are checked per batch, S7.09c4c). Each row's json_content is read with the same extractor as a Bundle (connectome/fhir/extract.js),
// one resource at a time, and only its codes and whether it has a value are kept; no patient id, date or value leaves this module, only counts.
// Table names come from population.js suffixes of tables that exist, checked again as [a-z0-9_]+. Everything is held in memory (a prototype size, see KNOWN limits).
// Self-test: TEST_DATABASE_URL=... node --test spec-cohort.test.js (real PostgreSQL; skipped without it)
const POP = require('./population');
const { extractBundle } = require('./connectome/fhir/extract');
const { countSpecs } = require('./spec-check');

const TABLES = [['observation', 'Observation'], ['diagnosis', 'Condition'], ['medication', 'MedicationStatement'], ['procedure', 'Procedure']];
const SAFE = /^[a-z0-9_]+$/;

async function listSuffixes(pool) {
  const r = await pool.query("SELECT SUBSTRING(table_name FROM 'fhir_patient_(.+)') AS suffix FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name LIKE 'fhir_patient_%'");
  return r.rows.map(x => x.suffix).filter(Boolean);
}

async function patientItems(pool, suffixes, patientIds) {
  const byPatient = new Map();   // "suffix:patient_id" -> items; a patient id used in two batches is two patients
  for (const s of suffixes) {
    if (!SAFE.test(s)) throw new Error('unusable batch suffix');
    const ids = !patientIds ? null : patientIds instanceof Map ? (patientIds.get(s) || new Set()) : patientIds;
    const keep = id => !ids || ids.has(id);
    for (const row of (await pool.query(`SELECT patient_id FROM fhir_patient_${s}`)).rows) if (keep(row.patient_id)) byPatient.set(`${s}:${row.patient_id}`, []);
    for (const [table, type] of TABLES) {
      let rows;
      try { rows = (await pool.query(`SELECT patient_id, json_content FROM fhir_${table}_${s}`)).rows; }
      catch (e) { if (e && e.code === '42P01') continue; throw e; }   // a batch without this table has none of it
      for (const row of rows) {
        const items = byPatient.get(`${s}:${row.patient_id}`);
        if (!items || !row.json_content) continue;
        let r = row.json_content; if (typeof r === 'string') { try { r = JSON.parse(r); } catch (e) { continue; } }
        if (!r || typeof r !== 'object') continue;
        try { items.push(...extractBundle({ resourceType: 'Bundle', entry: [{ resource: { resourceType: type, ...r } }] }).items); } catch (e) { /* not a readable resource: nothing is guessed */ }
      }
    }
  }
  return [...byPatient.values()];
}

async function countPopulationSpecs(pool, populationKey, opts = {}) {
  const key = POP.toKey(populationKey);
  const all = opts.allSuffixes || await listSuffixes(pool);
  const suffixes = POP.suffixes(key, all);
  if (!suffixes.length) { const e = new Error('No imported population with that name.'); e.code = 'no-population'; throw e; }
  const patients = await patientItems(pool, suffixes, opts.patientIds);
  return { ...countSpecs(patients, { demo: opts.demo === true, specs: opts.specs }), population: key, suffixes };
}

module.exports = { countPopulationSpecs, listSuffixes };
