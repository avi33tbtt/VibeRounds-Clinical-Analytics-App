'use strict';
// Data Quality, Cohort: builds the `quality` object of one catalog run (tracker row S34.33b). PROTOTYPE. Synthetic data only. Not for clinical use.
// setQualityRule(analyticId, rule): rule({ mode, asOf, args }) -> { types, eligible(member), elements, [unit] } (see dq-copy/data-quality.js withQuality),
//   or { notComputed: 'reason' }. An analytic with no rule is "not-computed". Any failure is "not-computed": the analytic result is never lost.
// Small-cell rule (docs/DATA_QUALITY.md section 1): counts from 1 to MIN_CELL_FLOOR-1 become null, with their refs and the coverage built on them.
//   A second count is hidden where one hidden count could be subtracted from its total. Known limit: subtraction ACROSS groups is not checked.
const DQ = require('./dq-copy/data-quality');
const { readScopeRecords } = require('./cohort-quality-read');
const { MIN_CELL_FLOOR } = require('./pathways');

const TIMEOUT_MS = 20000;
const rules = new Map();
function setQualityRule(id, fn) {
  if (typeof id !== 'string' || typeof fn !== 'function') throw new Error('setQualityRule needs an analytic id and a function');
  rules.set(id, fn);
}
const clearQualityRules = () => rules.clear();

// hide the small counts of a group of [object, key] cells that add up to a shown total
function hideGroup(cells, min) {
  let hidden = 0;
  for (const [o, k] of cells) if (o[k] === null) hidden++; else if (o[k] > 0 && o[k] < min) { o[k] = null; hidden++; }
  if (hidden !== 1) return;
  const rest = cells.filter(([o, k]) => o[k] !== null).sort(([a, i], [b, j]) => (a[i] || Infinity) - (b[j] || Infinity));
  if (rest.length) rest[0][0][rest[0][1]] = null;
}

function suppressSmall(quality, min = MIN_CELL_FLOOR) {
  if (!quality || quality.status !== 'computed') return quality;
  const q = JSON.parse(JSON.stringify(quality));
  const p = q.population, o = q.output;
  hideGroup([[p, 'eligible'], [p, 'excluded'], [p, 'unresolved']], min);
  if (p.total > 0 && p.total < min) p.total = null;
  const noEligible = p.eligible === null;
  for (const el of q.elements) {
    const cats = DQ.CATS.filter(k => k !== 'duplicated');
    if (noEligible) for (const k of [...cats, 'duplicated', 'total']) { if (k in el) el[k] = null; }
    else {
      hideGroup(cats.map(k => [el, k]), min);
      for (const k of ['duplicated', 'total']) if (el[k] > 0 && el[k] < min) el[k] = null;
    }
    for (const k of [...cats, 'duplicated']) if (el[k] === null) delete q.refs[`${el.key}.${k}`];
  }
  if (noEligible) { o.denominator = null; for (const x of o.excluded) x.count = null; }
  else hideGroup([[o, 'denominator'], ...o.excluded.map(x => [x, 'count'])], min);
  if ([p.eligible, p.unresolved].includes(null)) p.coverage = null;
  if (o.denominator === null || p.eligible === null) o.coverage = null;
  return q;
}

// ctx = the run's resolved scope. The records are read on their own read-only client, inside a READ ONLY transaction with a timeout.
async function qualityFor(readPool, ctx, id, { mode, args, min = MIN_CELL_FLOOR } = {}) {
  const rule = rules.get(id);
  if (!rule) return DQ.notComputed('no data quality rule for this output');
  let client = null;
  try {
    const parts = rule({ mode, asOf: ctx.asOf, args: args || {}, firstLine: ctx.firstLine });
    if (parts && parts.notComputed) return DQ.notComputed(String(parts.notComputed).slice(0, 200));
    client = await readPool.connect();
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`);
    const read = await readScopeRecords(client, ctx, { types: parts.types });
    if (read.tooMany) return DQ.notComputed('too many records; not checked, not sampled');
    if (parts.prepare) for (const m of read.members) m.records = m.records.map(parts.prepare);
    const asOf = ctx.asOf ? `${ctx.asOf}T23:59:59Z` : new Date().toISOString();
    return suppressSmall(DQ.withQuality({}, { ...parts, members: read.members, asOf }).quality, min);
  } catch (e) {
    console.error('Data quality:', e.message);
    return DQ.notComputed('the data quality check could not be completed');
  } finally {
    if (client) { try { await client.query('ROLLBACK'); } catch (e) { /* the connection is released below */ } client.release(); }
  }
}

module.exports = { setQualityRule, clearQualityRules, suppressSmall, qualityFor };
