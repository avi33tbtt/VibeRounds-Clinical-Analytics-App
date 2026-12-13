'use strict';
// Which analytics specs can a cohort feed? Route (S7.09c4c). GET /api/cohorts/:id/specs -> { success, result }, result as spec-cohort.js `countPopulationSpecs`
// plus { cohort: { id, name } }: per spec, how many patients of the cohort are ready, partial, missing (refused counts all).
// The cohort is its population (population_scope) narrowed by its stored criteria, as everywhere else in the app: the criteria are checked again with
// sqlGuard.assertCriteria and run per batch on the READ-ONLY pool (readPool). Nothing is written, nothing about a patient is returned or logged: counts only.
// Draft content counts only when SLICES_DEMO=true. Error answers are fixed text.
//   register(app, { readPool, pool, sqlGuard, env })
// Self-test: TEST_DATABASE_URL=... node --test cohort-specs-routes.test.js (real server, real PostgreSQL)
const POP = require('./population');
const { countPopulationSpecs, listSuffixes } = require('./spec-cohort');

const TABLE_REF = /\bfhir_(patient|encounter|observation|diagnosis|procedure|medication|allergy|immunization|coverage|eob)\b(?!_)/g;
const FIXED = {
  'no-cohort': [404, 'NO_COHORT', 'Cohort not found.'],
  'bad-criteria': [400, 'BAD_CRITERIA', 'The criteria of this cohort cannot be used.'],
  'cohort_orphaned': [409, 'COHORT_ORPHANED', 'This cohort is not bound to an existing population.']
};
const refuse = (res, k) => res.status(FIXED[k][0]).json({ success: false, code: FIXED[k][1], error: FIXED[k][2] });

function register(app, { readPool, pool, sqlGuard, env = process.env }) {
  app.get('/api/cohorts/:id/specs', async (req, res) => {
    try {
      const id = String(req.params.id);
      if (!/^\d{1,9}$/.test(id)) return refuse(res, 'no-cohort');
      const c = (await pool.query('SELECT id, name, criteria_sql, population_scope FROM cohorts WHERE id = $1', [id])).rows[0];
      if (!c) return refuse(res, 'no-cohort');
      let criteria;
      try { criteria = (sqlGuard.assertCriteria(c.criteria_sql || '') || '').trim(); } catch (e) { return refuse(res, 'bad-criteria'); }
      const key = POP.toKey(c.population_scope), all = await listSuffixes(readPool), suffixes = POP.suffixes(key, all);
      if (!suffixes.length) return refuse(res, 'cohort_orphaned');
      let patientIds = null;
      if (criteria) {
        patientIds = new Map();
        for (const s of suffixes) {
          const where = criteria.replace(TABLE_REF, `fhir_$1_${s}`);
          patientIds.set(s, new Set((await readPool.query(`SELECT patient_id FROM fhir_patient_${s} WHERE (${where})`)).rows.map(r => r.patient_id)));
        }
      }
      const result = await countPopulationSpecs(readPool, key, { demo: String(env.SLICES_DEMO).toLowerCase() === 'true', patientIds, allSuffixes: all });
      res.json({ success: true, result: { ...result, cohort: { id: c.id, name: c.name } } });
    } catch (e) {
      console.error('Error counting specs for a cohort:', e && e.message);
      res.status(500).json({ success: false, code: 'FAILED', error: 'The measures could not be counted.' });
    }
  });
}

module.exports = { register };
