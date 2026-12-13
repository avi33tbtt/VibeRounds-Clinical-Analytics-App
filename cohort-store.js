// The one way a cohort is saved (used by POST /api/cohorts and by the Pattern Builder's Create cohort, P8b). The new cohort becomes the active one.
'use strict';
const POP = require('./population');
const { sqlGuard } = require('./security');

// deps: { withCohortLock, listBatchSuffixes }. sourceQuery (optional) is the Pattern Builder model the criteria came from.
// Returns { status, body } so both routes answer the same way.
async function createCohort({ withCohortLock, listBatchSuffixes }, input, sourceQuery) {
  const { name, description } = input || {};
  const crit = sqlGuard.prepareCriteria(input && input.criteria_sql);   // comments are removed; the comment-free text is what is stored
  if (!crit.ok) return { status: 400, body: { success: false, error: crit.error } };
  if (!name) return { status: 400, body: { success: false, error: 'Cohort name is required' } };
  // Every cohort belongs to exactly one existing population (a batch or a batch group) for its whole life.
  const population_scope = POP.toKey(input.population_scope);   // canonical key; only compared / matched, never put in SQL text
  if (!population_scope) return { status: 400, body: { success: false, error: 'Select the population (or batch) this cohort is built for.' } };
  if (!POP.exists(population_scope, await listBatchSuffixes())) return { status: 400, body: { success: false, error: 'That population does not exist (it may have been deleted). Reload the list and pick another.' } };
  const cols = ['name', 'description', 'criteria_sql', 'population_scope'], values = [name, description || null, crit.sql || null, population_scope];
  if (sourceQuery) { cols.push('source_query'); values.push(JSON.stringify(sourceQuery)); }
  // Only one cohort is active at a time: the new cohort becomes the active one and every other cohort is switched off.
  const result = await withCohortLock(async client => {
    await client.query('UPDATE cohorts SET is_active = FALSE WHERE is_active');
    return client.query(
      `INSERT INTO cohorts (${cols.join(', ')}, is_active, updated_at) VALUES (${values.map((_, i) => '$' + (i + 1)).join(', ')}, TRUE, clock_timestamp()) RETURNING *`,
      values
    );
  });
  return { status: 200, body: { success: true, cohort: result.rows[0] } };
}

module.exports = { createCohort };
