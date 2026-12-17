'use strict';
// Data Quality, Cohort: the one place that reads the raw FHIR JSON of a scope for the quality object (tracker row S34.33a). PROTOTYPE. Synthetic data only. Not for clinical use.
// docs/DATA_QUALITY.md section 6: read the patients' JSON in pages and feed data-quality.js (dq-copy/), so there is one rule. The raw JSON never leaves the server.
//   readScopeRecords(client, ctx, { types, max, pageSize }) -> { members: [{ id, records }], tooMany }
//     client = a read-only client inside the caller's READ ONLY transaction; ctx = engine.resolveScope() result (ctx.with defines p, dx, ob, ... and ref).
//     types: FHIR resource types to read (default all); a patient with no record of them is still a member, with no records.
//     tooMany: more than `max` records; nothing is returned then, and the caller reports "not computed" (no sampling).
//   An allergy-enriched scope is refused: that view rewrites the code inside the JSON, and the check describes the source.
// Self-test:  node cohort-quality-read.js --selftest

const MAX_RECORDS = 200000;
const PAGE_PATIENTS = 500;
const SOURCES = {   // FHIR resource type: [scope view, JSON column]
  Patient: ['p', 'pj'], Condition: ['dx', 'j'], Observation: ['ob', 'j'], MedicationRequest: ['rx', 'j'],
  Procedure: ['pr', 'j'], Encounter: ['en', 'j'], AllergyIntolerance: ['al', 'j'], Immunization: ['im', 'j'],
};
// S34.33d5a: the insurance views hold columns, not FHIR JSON, so the record is built from the columns the analytic itself reads.
// Not real FHIR resources, and read only when a rule asks for them.
const INSURANCE = {
  Coverage: ['cv', "jsonb_strip_nulls(jsonb_build_object('resourceType', 'Coverage', 'id', fhir_resource_id, 'status', status, 'payer', payer_type_code, 'start', period_start::date, 'end', period_end::date))"],
};

// The only text built from input is taken from SOURCES; the patient ids travel as ONE bound parameter ($1) and the limit as $2.
function buildRecordsSql(scopeWith, types) {
  const parts = types.map(t => {
    const from = Object.prototype.hasOwnProperty.call(SOURCES, t) ? SOURCES : INSURANCE;
    if (!Object.prototype.hasOwnProperty.call(from, t)) throw new Error('Unknown resource type');
    const [view, col] = from[t];
    return `SELECT '${t}' AS resource_type, patient_id, ${col} AS json_content FROM ${view} WHERE patient_id = ANY($1::text[])`;
  });
  return `${scopeWith} SELECT resource_type, patient_id, json_content FROM (${parts.join(' UNION ALL ')}) q ORDER BY patient_id, resource_type LIMIT $2`;
}

async function readScopeRecords(client, ctx, { types = Object.keys(SOURCES), max = MAX_RECORDS, pageSize = PAGE_PATIENTS } = {}) {
  if (!ctx || typeof ctx.with !== 'string') throw new Error('No scope');
  if (!Array.isArray(types) || !types.length) throw new Error('No resource types');
  if (!Number.isInteger(max) || max < 1 || max > MAX_RECORDS) throw new Error('Invalid limit');
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('Invalid page size');
  if (types.includes('AllergyIntolerance') && ctx.enrich && (ctx.enrich.domains || []).includes('al')) throw new Error('Allergy-enriched scope: resolve the scope without it');
  const sql = buildRecordsSql(ctx.with, [...new Set(types)]);
  const ids = (await client.query(`${ctx.with} SELECT DISTINCT patient_id FROM p WHERE patient_id IS NOT NULL ORDER BY patient_id LIMIT $1`, [max + 1])).rows.map(r => r.patient_id);
  const none = { members: [], tooMany: true };
  if (ids.length > max) return none;   // every patient is at least one record
  const byId = new Map(ids.map(id => [id, []]));
  let count = 0;
  for (let i = 0; i < ids.length; i += pageSize) {
    const rows = (await client.query(sql, [ids.slice(i, i + pageSize), max - count + 1])).rows;
    count += rows.length;
    if (count > max) return none;
    for (const row of rows) {
      let j = row.json_content;
      if (typeof j === 'string') { try { j = JSON.parse(j); } catch { j = null; } }
      if (!j || typeof j !== 'object' || Array.isArray(j)) continue;   // not a resource: left out
      if (!j.resourceType) j = Object.assign({ resourceType: row.resource_type }, j);
      if (byId.has(row.patient_id)) byId.get(row.patient_id).push(j);
    }
  }
  return { members: ids.map(id => ({ id, records: byId.get(id) })), tooMany: false };
}

module.exports = { buildRecordsSql, readScopeRecords, SOURCES, INSURANCE, MAX_RECORDS };

module.exports.selftest = async () => {
  const assert = require('assert');
  const ctx = { with: 'WITH p AS (SELECT 1)' };
  const rows = [
    { resource_type: 'Condition', patient_id: 'p1', json_content: { resourceType: 'Condition', id: 'c1' } },
    { resource_type: 'Observation', patient_id: 'p2', json_content: JSON.stringify({ id: 'o2' }) },
    { resource_type: 'Observation', patient_id: 'p2', json_content: 'not json' },
  ];
  const calls = [];
  const fake = ids => ({ query: async (sql, params) => {
    calls.push([sql, params]);
    if (/SELECT DISTINCT patient_id/.test(sql)) return { rows: ids.map(patient_id => ({ patient_id })) };
    return { rows: rows.filter(r => params[0].includes(r.patient_id)).slice(0, params[1]) };
  } });
  const r = await readScopeRecords(fake(['p1', 'p2', 'p3']), ctx, { types: ['Condition', 'Observation'], pageSize: 2 });
  assert.deepStrictEqual(r.members.map(m => [m.id, m.records.map(x => `${x.resourceType}/${x.id}`)]), [['p1', ['Condition/c1']], ['p2', ['Observation/o2']], ['p3', []]]);
  assert.strictEqual(r.tooMany, false);
  assert.strictEqual(calls.length, 3, 'ids once, then two pages');
  assert.ok(calls[1][0].startsWith(ctx.with) && /FROM dx /.test(calls[1][0]) && !/FROM rx /.test(calls[1][0]));
  assert.deepStrictEqual(await readScopeRecords(fake(['p1', 'p2']), ctx, { max: 2, pageSize: 1 }), { members: [], tooMany: true });   // records over the cap
  assert.deepStrictEqual(await readScopeRecords(fake(['a', 'b', 'c']), ctx, { max: 2 }), { members: [], tooMany: true });             // patients over the cap
  await assert.rejects(() => readScopeRecords(fake([]), ctx, { types: ['Organization'] }), /resource type/);
  await assert.rejects(() => readScopeRecords(fake([]), { with: 'WITH p AS (SELECT 1)', enrich: { domains: ['al'] } }), /Allergy-enriched/);
  console.log('cohort-quality-read self-test: ok');
};

if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest().catch(e => { console.error(e); process.exit(1); });
