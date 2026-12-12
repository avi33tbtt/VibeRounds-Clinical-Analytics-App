'use strict';
// The code query builder works on ONE population: no scope = refused, group "a" never covers "ab_1",
// and a dictionary prepared from another population is not used. Fake database, no network. Run: node snomed-scope.test.js
const assert = require('assert');
const knowledge = require('./knowledge');

function setup(meta) {
  const routes = {};
  const app = {};
  for (const m of ['get', 'post', 'put', 'delete']) app[m] = (path, ...h) => { routes[m.toUpperCase() + ' ' + path] = h[h.length - 1]; };
  const seen = [];
  const pool = {
    connect: async () => ({ query: async () => ({ rows: [] }), release() {} }),
    query: async (sql, params) => {
      seen.push(String(sql));
      if (/information_schema\.tables/.test(sql) && /LIKE 'fhir/.test(sql)) return { rows: ['a_1', 'a_2', 'ab_1', 'b'].map(s => ({ table_name: 'fhir_patient_' + s })) };
      if (/FROM snomed_dictionary_meta WHERE domain/.test(sql)) return { rows: meta ? [meta] : [] };
      if (/FROM snomed_dictionary_meta WHERE concepts > 0/.test(sql)) return { rows: [{ domain: 'dx' }] };
      return { rows: [] };
    }
  };
  knowledge.snomedQuery(app, pool, {});
  const call = async (key, body) => {
    const out = {}; const res = { status(c) { out.code = c; return this; }, json(j) { out.body = j; return this; } };
    await routes[key]({ body, query: body }, res); out.code = out.code || 200; return out;
  };
  return { call, seen };
}

(async () => {
  // 1. no population given -> refused, for the dictionary and for the query
  let t = setup(null);
  let r = await t.call('POST /api/snomed/dictionary/build', { domains: ['dx'] });
  assert.strictEqual(r.code, 400); assert.ok(/Choose the population/.test(r.body.error));
  r = await t.call('POST /api/snomed/query/build', { rules: [{ domain: 'dx', op: 'include', mode: 'exact', codes: ['1'] }] });
  assert.strictEqual(r.code, 400); assert.ok(/Choose the population/.test(r.body.error));
  r = await t.call('POST /api/snomed/expand', { domain: 'dx', codes: ['1'], mode: 'exact' });
  assert.strictEqual(r.code, 400); assert.ok(/Choose the population/.test(r.body.error));

  // 2. a dictionary made from all batches (or an unknown population) is not used for one population
  t = setup({ scope: 'all batches (a_1, a_2, ab_1, b)', scope_key: null });
  r = await t.call('POST /api/snomed/expand', { domain: 'dx', codes: ['1'], mode: 'exact', batchGroup: 'a' });
  assert.strictEqual(r.code, 409); assert.ok(/Refresh the dictionary/.test(r.body.error));
  t = setup({ scope: 'batch group b', scope_key: 'group:b' });
  r = await t.call('POST /api/snomed/expand', { domain: 'dx', codes: ['1'], mode: 'exact', batchGroup: 'a' });
  assert.strictEqual(r.code, 409);

  // 3. same population -> allowed through to the real work (the fake database then has no dictionary rows: 0 codes)
  t = setup({ scope: 'batch group a (a_1, a_2)', scope_key: 'group:a' });
  r = await t.call('POST /api/snomed/expand', { domain: 'dx', codes: ['1'], mode: 'exact', batchGroup: 'a' });
  assert.strictEqual(r.code, 200); assert.strictEqual(r.body.total, 0);

  // 4. unknown population
  r = await t.call('POST /api/snomed/expand', { domain: 'dx', codes: ['1'], mode: 'exact', batchGroup: 'zzz' });
  assert.strictEqual(r.code, 400); assert.ok(/No imported data/.test(r.body.error));

  // 5. the query is generated and counted for exactly the chosen batches: group "a" = a_1 + a_2, never ab_1 or b
  r = await t.call('POST /api/snomed/query/build', { rules: [{ domain: 'dx', op: 'include', mode: 'exact', codes: ['1'] }], batchGroup: 'a' });
  assert.strictEqual(r.code, 200);
  assert.ok(r.body.fullSql.includes('fhir_patient_a_1') && r.body.fullSql.includes('fhir_patient_a_2'));
  assert.ok(!r.body.fullSql.includes('fhir_patient_ab_1') && !/fhir_patient_b\b/.test(r.body.fullSql));
  assert.ok(/batch group a/.test(r.body.scope));
  t = setup({ scope: 'batch b', scope_key: 'batch:b' });
  r = await t.call('POST /api/snomed/query/build', { rules: [{ domain: 'dx', op: 'include', mode: 'exact', codes: ['1'] }], batchId: 'b' });
  assert.strictEqual(r.code, 200); assert.ok(r.body.fullSql.includes('fhir_patient_b') && !r.body.fullSql.includes('fhir_patient_a_1'));
  console.log('snomed-scope.test.js: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
