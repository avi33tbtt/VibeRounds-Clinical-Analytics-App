// Pattern Builder, server side (task P1: the "Selected cohort" context route).
// GET /api/pbuilder/context  ->  the active cohort (id, name, population, patient count, last updated), found the same way as
// analytics.js resolveScope (engine.resolveScope). No cohort active is not an error: { cohort: null, patients: <all in scope> }.
// Later tasks add routes here (dictionary, blocks, run). Self-test, no database:  node pattern-builder.js --selftest
'use strict';
const POPK = require('./population');
const DOMAIN_ORDER = ['dx', 'rx', 'ob', 'pr', 'al', 'im'];   // checklist order; labels come from knowledge.js DOMAINS

// Pure: how to call the existing dictionary build for a population key ('batch:x', 'group:x', or none).
// knowledge.js builds one population at a time and refuses "all", so no key means building is blocked with a clear reason.
function buildArgs(populationKey) {
  const p = POPK.parse(populationKey);
  if (!p) return { canBuild: false, build: null, blockedReason: 'The dictionary is built for one population (a batch or a group of batches). Select an active cohort that is bound to a population on the Analytics tab first.' };
  return { canBuild: true, build: p.type === 'group' ? { batchGroup: p.name } : { batchId: p.name }, blockedReason: null };
}

// Pure: one row per domain from snomed_dictionary_meta rows. stale says why (or null).
function dictionaryRows(labels, meta, hierVersion, scopeKey, cohortUpdatedAt, enrichVersions) {
  const cu = cohortUpdatedAt ? new Date(cohortUpdatedAt).getTime() : null;
  return DOMAIN_ORDER.filter(k => labels[k]).map(k => {
    const m = (meta || []).find(x => x.domain === k);
    const built = !!(m && Number(m.concepts) > 0);
    let staleReason = null;
    if (m) {
      if (scopeKey && m.scope_key !== scopeKey) staleReason = 'built for another population';
      else if (hierVersion != null && m.hier_version != null && Number(m.hier_version) !== Number(hierVersion)) staleReason = 'the hierarchy changed after the build';
      else if (enrichVersions && enrichVersions[k] !== undefined && (enrichVersions[k] ? new Date(enrichVersions[k]).getTime() : 0) !== (m.enrich_version ? new Date(m.enrich_version).getTime() : 0)) staleReason = 'enrichment decisions changed';
      else if (cu !== null && m.built_at && new Date(m.built_at).getTime() < cu) staleReason = 'the cohort changed after the build';
    }
    return { key: k, label: labels[k], built, concepts: m ? Number(m.concepts) || 0 : 0, inData: m ? Number(m.in_data) || 0 : 0,
      builtAt: m && m.built_at ? (m.built_at instanceof Date ? m.built_at.toISOString() : String(m.built_at)) : null,
      scope: m ? m.scope || null : null, stale: staleReason !== null, staleReason };
  });
}

// Pure: hierarchy status per system from counts. names = codes with a name loaded, links = parent links loaded.
// SNOMED CT counts come from snomed_concept / snomed_isa; the others from code_dict / code_dict_isa.
const TERM_SYSTEMS = ['snomed', 'icd10', 'rxnorm', 'loinc', 'cvx'];
function terminologyRows(labels, counts) {
  return TERM_SYSTEMS.map(sys => {
    const c = (counts && counts[sys]) || {};
    const names = Number(c.names) || 0, links = Number(c.links) || 0;
    return { sys, label: labels[sys] || sys, names, links, sources: c.sources || [], hierarchy: links > 0,
      hierarchyText: links > 0 ? 'hierarchy: yes' : 'no (exact only)' };
  });
}

// Pure: turn what resolveScope returned (and the cohort row, for the time stamp) into the shape the page shows.
function contextShape(scope, row) {
  const c = scope && scope.cohort;
  if (!c) return { cohort: null, patients: Number((scope && scope.patients) || 0), population: (scope && scope.population) || null };
  const u = row && row.updated_at;
  return {
    cohort: { id: c.id, name: c.name, updated_at: u ? (u instanceof Date ? u.toISOString() : String(u)) : null },
    population: scope.population || null,
    patients: Number(scope.patients || 0)
  };
}

// ---- P3: modes V1 to V5 -----------------------------------------------------------------------------------------
// The builder uses the Analytics tab's own mode and enrichment rules (analytics.js `modes`): V3 / V5 join approved code_enrichment rows
// for the ticked domains (default dx), V1 / V2 / V4 never do. No second enrichment implementation: runs call engine.resolveScope({ enrich }).
const modesApi = () => require('./analytics').modes;
const httpBad = msg => Object.assign(new Error(msg), { status: 400 });

// Pure: { mode, enriched, enrich } from what the page sent. Unknown mode or domain -> 400 with a plain message. enrich is [] unless the mode is V3 / V5.
function modeArgs(modeIn, enrichIn) {
  const M = modesApi(), mode = String(modeIn || 'v1').toLowerCase();
  const msg = M.badMode(mode); if (msg) throw httpBad(msg);
  if (!M.ENRICHED.has(mode)) return { mode, enriched: false, enrich: [] };
  // Same rule as the Analytics run: nothing sent -> default domains (dx); an empty list (no box ticked) -> no domain joined, so V3 gives V2's result.
  // In a query string an empty list is written 'none' (an empty value means "nothing sent").
  let list; try { list = enrichIn === 'none' ? [] : M.normalizeEnrich(enrichIn); } catch (e) { throw httpBad(e.message); }
  return { mode, enriched: true, enrich: list === null || list === undefined ? [...M.DEFAULT_ENRICH] : list };
}

// The scope for a pattern run: the same enriched CTEs the Analytics runs use. P8 calls this for every run.
function resolveForMode(engine, { mode, enrich, cohortId, population } = {}) {
  const a = modeArgs(mode, enrich), opts = {};
  if (cohortId) opts.cohortId = cohortId;
  if (population) Object.assign(opts, { useCohort: false }, buildArgs(population).build);   // P8b: the whole population, no cohort
  if (a.enriched) opts.enrich = a.enrich;
  return engine.resolveScope(opts);
}

// Pure: the "N of M uncoded records recovered" hint from per-domain coverage totals ({ domain, totals }).
// uncoded = records that have no source code (recovered by an approved code + still uncoded).
function enrichHint(parts, labels) {
  const domains = (parts || []).map(p => {
    const t = (p && p.totals) || {}, rec = Number(t.coded_by_enrichment) || 0, uncoded = rec + (Number(t.still_uncoded) || 0);
    return { domain: p.domain, label: (labels && labels[p.domain]) || p.domain, uncoded, recovered: rec };
  });
  const uncoded = domains.reduce((a, d) => a + d.uncoded, 0), recovered = domains.reduce((a, d) => a + d.recovered, 0);
  const text = !domains.length ? '' : !uncoded ? 'No uncoded records in the ticked domains.'
    : recovered + ' of ' + uncoded.toLocaleString('en-US') + ' uncoded record' + (uncoded === 1 ? '' : 's') + ' recovered by enrichment' + (recovered ? '' : ' (no approved codes yet: V3 gives the same result as V2, V5 the same as V4)') + '.';
  return { domains, uncoded, recovered, text };
}

// P5b: row counts that decide whether a block has data in the cohort (P4a). `withSql` is the scope's WITH clause (views p, en, cv, cl ...).
// Inpatient detail = a discharge disposition on a stay, or an ICU child encounter (the same tests as pathways.js and the trajectory analytic).
const FACT_SQL = {
  coverage: 'SELECT count(*)::int AS n FROM cv',
  claims: 'SELECT count(*)::int AS n FROM cl',
  inpatient: "SELECT count(*)::int AS n FROM en WHERE (en.cls = 'IMP' AND en.j->'hospitalization'->'dischargeDisposition' IS NOT NULL) OR (en.cls = 'ACUTE' AND en.j->'type'->0->>'text' = 'Intensive care unit stay')"
};
async function countFacts(pool, withSql) {
  const facts = { coverage: 0, claims: 0, inpatient: 0 };
  if (!withSql) return facts;
  for (const k of Object.keys(FACT_SQL)) {
    try { facts[k] = Number(((await pool.query(`${withSql} ${FACT_SQL[k]}`)).rows[0] || {}).n) || 0; } catch (e) { facts[k] = 0; }
  }
  return facts;
}

// ---- P7: compile a query model to SQL ------------------------------------------------------------------------------
const PLAN_DOMAINS = { condition: ['dx', 'conditions'], lab: ['ob', 'lab results'], medication: ['rx', 'prescriptions'], procedure: ['pr', 'procedures'], allergy: ['al', 'allergies'], immunization: ['im', 'immunizations'] };
const leavesOf = (n, out = []) => { if (n.children) n.children.forEach(c => leavesOf(c, out)); else out.push(n); return out; };

// Plan check: does each coded domain the query uses have enough records it can match on (a code, or in V1 a name)?
async function planCheck(pool, withSql, mode, used) {
  const warnings = [];
  for (const block of used) {
    if (!PLAN_DOMAINS[block]) continue;
    const [view, noun] = PLAN_DOMAINS[block], path = { rx: 'medicationCodeableConcept', im: 'vaccineCode' }[view] || 'code';
    const key = mode === 'v1' ? `COALESCE(j->'${path}'->'coding'->0->>'display', j->'${path}'->>'text')` : view === 'al' ? `j->'code'->'coding'->0->>'code'` : 'code';
    const r = (await pool.query(`${withSql} SELECT count(*)::int AS n, count(${key})::int AS k FROM ${view}`)).rows[0];
    if (!r.n) warnings.push(`This cohort has no ${noun}, so those blocks match nobody.`);
    else if (r.k < r.n * 0.8) warnings.push(`${r.n - r.k} of ${r.n} ${noun} have no ${mode === 'v1' ? 'name' : 'code'} and cannot match in ${mode.toUpperCase()}.`);
  }
  return warnings;
}

// model (from the page) -> { sql, params, explain, warnings }. The model is validated here again; SQL from the browser is never used.
async function compileModel({ pool, engine, expand }, body, opts) {
  const target = (opts && opts.target) || 'views';
  const Q = require('./pattern-query'), checked = Q.validate(body);
  if (!checked.ok) throw Object.assign(httpBad(checked.errors.map(e => e.message).join(' ')), { errors: checked.errors });
  const model = checked.model, scope = await resolveForMode(engine, { mode: model.mode, enrich: model.enrich, cohortId: model.cohortId, population: opts && opts.population });
  const leaves = leavesOf(model.root), codes = {}, warnings = [];
  const build = buildArgs(scope.population).build || {};
  const blocks = require('./pattern-blocks').describeCatalog(await countFacts(pool, scope.with)).groups.flatMap(g => g.blocks);
  for (const n of leaves) {
    const b = blocks.find(x => x.id === n.block);
    if (!b.available) warnings.push(`"${b.label}" needs data this cohort does not have (${b.needsText}).`);
    if (!n.codes || !n.match || n.match === 'exact') continue;
    if (!expand) throw httpBad('Descendants and ancestors need the code query builder, which is not loaded.');
    const domain = PLAN_DOMAINS[n.block][0];
    const x = await expand({ ...build, domain, mode: n.match, enrich: model.enrich.includes(domain), codes: n.codes.map(c => ({ code: c.code, system: c.sys })) });
    // what was picked, plus everything the hierarchy adds that is in the data
    const all = new Map(n.codes.map(c => [c.sys + '|' + c.code, c]));
    for (const h of x.codes) all.set(h.sys + '|' + h.code, { sys: h.sys, code: h.code, display: h.display || '' });
    codes[n.id] = [...all.values()];
    if (!x.total) warnings.push(`A "${b.label}" block matches no code in your data.`);
    if (x.noHierarchy.length) warnings.push(x.noHierarchy.map(s => s.label).join(', ') + ' has no hierarchy loaded, so its codes are matched exactly.');
  }
  if (target === 'criteria') {
    // a list that is too long: write ICD-10 codes as one LIKE per category, only for categories where every code in the data is in the list
    const prefixes = {}, enrichTable0 = !!(scope.enrich && scope.enrich.table), tryIt = pf => { const c = Q.compileCriteria(model, { codes, asOf: scope.asOf, enrichTable: enrichTable0, prefixes: pf }); return { c, r: require('./security').sqlGuard.prepareCriteria(c.criteria) }; };
    let t = tryIt(null);
    if (!t.r.ok && /too long/.test(t.r.error)) {
      for (const n of leaves) {
        const list = codes[n.id] || n.codes; if (!list || !PLAN_DOMAINS[n.block] || model.mode === 'v1') continue;
        const cats = [...new Set(list.filter(c => c.sys === 'icd10').map(c => Q.icdCat(c.code)).filter(Boolean))]; if (!cats.length) continue;
        const have = new Set(list.filter(c => c.sys === 'icd10').map(c => c.code)), ok = [];
        for (const cat of cats) {
          const view = PLAN_DOMAINS[n.block][0], rows = (await pool.query(`${scope.with} SELECT DISTINCT code FROM ${view} WHERE code LIKE '${cat}%'`)).rows;
          if (rows.every(r => have.has(r.code))) ok.push(cat);
        }
        if (ok.length) prefixes[n.id] = ok;
      }
      if (Object.keys(prefixes).length) t = tryIt(prefixes);
    }
    const c = t.c, r = t.r;   // P7b: the same model as one WHERE expression for a cohort (fhir_* tables, literal code lists, no views)
    if (!r.ok) throw httpBad('These cohort criteria cannot be saved: ' + r.error + (/too long/.test(r.error) ? ' Use fewer codes, or "exact" instead of "descendants" on the blocks with long code lists.' : ''));
    return { model, scope, criteria: r.sql, out: { criteria: r.sql, explain: c.explain, warnings: [...new Set(warnings)], mode: model.mode, asOf: scope.asOf, cohort: scope.cohort, patientsInScope: scope.patients } };
  }
  const c = Q.compile(model, { codes });
  const labCtes = c.labFlags ? await engine.labFlagSql(c.q, scope) : '';
  const body_ = (labCtes ? labCtes + ',\n' : '') + c.sql.ctes;
  warnings.push(...await planCheck(pool, scope.with, model.mode, [...new Set(leaves.map(n => n.block))]));
  return { model, scope, full: `${scope.with},\n${body_}\n${c.sql.select}`, head: `${scope.with},\n${body_}`, select: c.sql.select, order: c.order, params: c.params,
    out: { sql: `WITH ${body_}\n${c.sql.select}`, params: c.params, explain: c.explain, warnings: [...new Set(warnings)], mode: model.mode, cohort: scope.cohort, patientsInScope: scope.patients } };
}

// ---- P8: run -------------------------------------------------------------------------------------------------------
// runModel(deps, body) -> the patients the query matches in the active cohort: total, percent, one page of ids, how many patients each block alone matched
// (a simple funnel), the SQL, timing. Read-only transaction with a timeout; counts under the small-cell floor are hidden (total, ids and block counts).
const RUN = { timeoutMs: 60000, maxOffset: 10000, maxPage: 100 };
async function runModel(deps, body) {
  const { pool, readPool, engine } = deps, Q = require('./pattern-query'), t0 = Date.now();
  body = body || {};
  const asked = body.model && body.model.cohortId;
  const active = (await pool.query('SELECT id, updated_at FROM cohorts WHERE is_active = TRUE ORDER BY updated_at DESC, id DESC LIMIT 1')).rows[0] || null;
  if (asked !== undefined && asked !== null && asked !== '' && (!active || String(active.id) !== String(asked))) throw Object.assign(httpBad('The active cohort changed since this query was created. Open the Pattern Builder again so the query uses the current cohort.'), { status: 409 });
  if (body.cohortStamp && active && active.updated_at && new Date(body.cohortStamp).getTime() !== new Date(active.updated_at).getTime()) throw Object.assign(httpBad('The active cohort was edited since this query was created. Create the query again.'), { status: 409 });
  const r = await compileModel({ pool, engine, expand: deps.expand }, body.model);
  const int = (v, d, lo, hi) => { const x = v === undefined || v === null || v === '' ? d : Number(v); if (!Number.isInteger(x) || x < lo || x > hi) throw httpBad('Page values must be whole numbers in range.'); return x; };
  const size = int(body.pageSize, 25, 1, RUN.maxPage), page = int(body.page, 0, 0, Math.floor(RUN.maxOffset / size)), offset = page * size;
  if (r.order.length > 40) throw httpBad('Too many blocks.');
  const names = r.order.map((_, i) => 'blk' + (i + 1));
  const sql = `${r.head}, res AS (${r.select})
SELECT (SELECT count(*)::int FROM res) AS total, (SELECT count(*)::int FROM p) AS cohort_size,
  (SELECT COALESCE(json_agg(patient_id ORDER BY patient_id), '[]'::json) FROM (SELECT patient_id FROM res ORDER BY patient_id LIMIT ${size} OFFSET ${offset}) pg) AS ids${names.map((n, i) => `,
  (SELECT count(*)::int FROM ${n}) AS b${i + 1}`).join('')}`;
  const client = await (readPool || pool).connect();
  let row;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${RUN.timeoutMs}`);
    row = (await client.query(sql, r.params)).rows[0];
  } catch (e) {
    if (e && e.code === '57014') throw httpBad('The query took too long and was stopped. Narrow it (fewer or more specific blocks) and run again.');
    throw e;
  } finally { await client.query('ROLLBACK').catch(() => {}); client.release(); }
  const floor = deps.minCell || require('./pathways').MIN_CELL_FLOOR, small = n => n > 0 && n < floor;
  const total = Number(row.total), cohortSize = Number(row.cohort_size), blocks = require('./pattern-blocks').BLOCKS;
  const hide = small(total);
  return {
    mode: r.model.mode, enrich: r.model.enrich, asOf: r.scope.asOf, cohort: r.scope.cohort, cohortSize,
    population: (r.scope && r.scope.population) || null, caseApp: !!require('./case-handoff-link').baseUrl(process.env),   // L3c: scope key for the Open in Case app link; caseApp = the address is set
    total: hide ? null : total, percent: hide || !cohortSize ? null : Math.round(1000 * total / cohortSize) / 10,
    hidden: hide ? `Fewer than ${floor} patients match, so the count and the patient ids are not shown.` : null,
    page, pageSize: size, hasMore: !hide && offset + size < Math.min(total, RUN.maxOffset + size), ids: hide ? [] : (typeof row.ids === 'string' ? JSON.parse(row.ids) : row.ids),
    blocks: r.order.map((n, i) => { const c = Number(row['b' + (i + 1)]), b = blocks.find(x => x.id === n.block); return { id: n.id, block: n.block, label: b ? b.label : n.block, count: small(c) ? null : c, hidden: small(c) }; }),
    sql: r.out.sql, params: r.out.params, explain: r.out.explain, warnings: r.out.warnings, elapsedMs: Date.now() - t0
  };
}

// P13: what the audit log keeps about a Pattern Builder request: counts, modes and cohort ids only (req.auditDetails, set on success). Never the
// question, SQL text, code lists, block settings or patient ids. A count under the minimum cell size is not logged either (only that it was hidden).
const audit = (req, d) => { if (req) req.auditDetails = d; };
const blocksIn = model => { try { return leavesOf(model.root).length; } catch (e) { return undefined; } };
const cohortIdOf = r => (r && r.cohort && r.cohort.id !== undefined ? Number(r.cohort.id) : undefined);
function auditRun(req, body, r) {
  audit(req, { mode: r.mode, enrich: r.enrich, cohort_id: cohortIdOf(r), blocks: blocksIn(body && body.model), page: r.page, ids_returned: (r.ids || []).length, cohort_size: r.cohortSize, hidden: !!r.hidden, total: r.total === null ? undefined : r.total, warnings: (r.warnings || []).length, elapsed_ms: r.elapsedMs });
}

// ---- P12: compare modes -----------------------------------------------------------------------------------------------
// The same blocks run twice: V2 and V3 (no dates) or V4 and V5 (with dates). The first run has no enrichment, the second uses the approved
// enrichment codes of the ticked domains (none ticked: all six, and the answer says so). Counts only; small cells are hidden as in a run,
// and then the difference is not shown either. Two reads of the same cohort, nothing is written.
const COMPARE_PAIRS = { v2v3: ['v2', 'v3'], v4v5: ['v4', 'v5'] };
async function compareModes(deps, body) {
  body = body || {};
  const pair = COMPARE_PAIRS[body.pair];
  if (!pair) throw httpBad('Choose V2 and V3, or V4 and V5.');
  const m = body.model;
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw httpBad('The query must be an object.');
  if (m.enrich !== undefined && !Array.isArray(m.enrich)) throw httpBad('Enrich must list domains.');
  const defaulted = !(m.enrich && m.enrich.length), enrichUsed = defaulted ? DOMAIN_ORDER.slice() : m.enrich;
  const one = async (mode, enrich) => runModel(deps, { model: Object.assign({}, m, { mode, enrich }), page: 0, pageSize: 1, cohortStamp: body.cohortStamp });
  const low = await one(pair[0], []), high = await one(pair[1], enrichUsed);
  const side = r => ({ mode: r.mode, total: r.total, percent: r.percent, hidden: r.hidden });
  const diff = low.total === null || high.total === null ? null : high.total - low.total;
  const n = x => Math.abs(x) + ' patient' + (Math.abs(x) === 1 ? '' : 's');
  const summary = diff === null ? 'One of the counts is under the minimum cell size, so the difference is not shown.'
    : diff > 0 ? `Enrichment added ${n(diff)}.` : diff < 0 ? `Enrichment removed ${n(diff)} (a NOT block can lose patients when records gain codes).` : `Enrichment changed nothing: both runs give ${n(low.total)}.`;
  const warnings = [...new Set([...(low.warnings || []), ...(high.warnings || [])])];
  if (defaulted) warnings.push('No enrichment domain was ticked, so all six were used for the second run.');
  return { pair: body.pair, enrichUsed, enrichDefaulted: defaulted, low: side(low), high: side(high), difference: diff, summary, cohort: high.cohort, cohortSize: high.cohortSize, asOf: high.asOf, warnings };
}

// ---- P8b: create a cohort from the query ---------------------------------------------------------------------------
// The SQL is always compiled here from the model (nothing from the browser). scope 'narrow' = the selected cohort's criteria AND the pattern;
// 'whole' = the pattern on the whole population. Before anything is saved, the patients the criteria select on the tables (how the Analytics tab reads a
// cohort) are compared with a fresh run of the same query; a difference refuses the save.
const COHORT_SCOPES = ['narrow', 'whole'];
const TABLE_REF = /\bfhir_(patient|encounter|observation|diagnosis|procedure|medication|allergy|immunization|coverage|eob)\b(?!_)/g;
async function readOnly(deps, fn) {
  const client = await (deps.readPool || deps.pool).connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${RUN.timeoutMs}`);
    return await fn(client);
  } catch (e) {
    if (e && e.code === '57014') throw httpBad('The query took too long and was stopped. Narrow it (fewer or more specific blocks) and try again.');
    throw e;
  } finally { await client.query('ROLLBACK').catch(() => {}); client.release(); }
}

async function cohortFromModel(deps, body) {
  const { pool, engine, expand } = deps, sqlGuard = require('./security').sqlGuard;
  body = body || {};
  const scopeKind = body.scope || 'narrow';
  if (!COHORT_SCOPES.includes(scopeKind)) throw httpBad('Choose "narrow the selected cohort" or "whole population".');
  const conflict = msg => Object.assign(new Error(msg), { status: 409 });
  const active = (await pool.query('SELECT id, name, criteria_sql, population_scope, updated_at FROM cohorts WHERE is_active = TRUE ORDER BY updated_at DESC, id DESC LIMIT 1')).rows[0] || null;
  const asked = body.model && body.model.cohortId;
  if (asked !== undefined && asked !== null && asked !== '' && (!active || String(active.id) !== String(asked))) throw conflict('The active cohort changed since this query was run. Run the query again.');
  if (body.cohortStamp && active && active.updated_at && new Date(body.cohortStamp).getTime() !== new Date(active.updated_at).getTime()) throw conflict('The active cohort was edited since this query was run. Run the query again.');
  const selected = await resolveForMode(engine, { mode: 'v2', cohortId: active && active.id });
  const population = selected.population;
  if (!population) throw httpBad('A cohort belongs to one population (a batch or a group of batches). Select an active cohort that is bound to a population on the Analytics tab first.');
  const whole = scopeKind === 'whole', deps_ = { pool, engine, expand };
  const where = whole ? { population } : {};
  const model = whole && body.model ? Object.assign({}, body.model, { cohortId: undefined }) : body.model;
  if (model && model.cohortId === undefined) delete model.cohortId;
  const run = await compileModel(deps_, model, where);
  const crit = await compileModel(deps_, model, Object.assign({ target: 'criteria' }, where));
  const base = whole ? '' : sqlGuard.assertCriteria((active && active.criteria_sql) || '');
  const prepared = sqlGuard.prepareCriteria(base ? `(${base}) AND (${crit.criteria})` : crit.criteria);
  if (!prepared.ok) throw httpBad('These cohort criteria cannot be saved: ' + prepared.error + (/too long/.test(prepared.error) ? ' Choose "whole population", or use fewer codes.' : ''));
  const suffixes = run.scope.suffixes;
  const onTables = 'SELECT DISTINCT patient_id FROM (' + suffixes.map(s => `SELECT patient_id FROM fhir_patient${s ? '_' + s : ''} WHERE (${prepared.sql.replace(TABLE_REF, (m, t) => `fhir_${t}${s ? '_' + s : ''}`)})`).join(' UNION ALL ') + ') u';
  const [want, got] = await readOnly(deps, async client => [
    (await client.query(run.full, run.params)).rows.map(r => r.patient_id),
    (await client.query(onTables)).rows.map(r => r.patient_id)]);
  const wanted = new Set(want);
  if (got.length !== wanted.size || got.some(id => !wanted.has(id))) throw conflict(`The saved criteria would not select the same patients as the run (${got.length} instead of ${wanted.size}), so no cohort was created. This can happen when one patient's records are spread over several batches.`);
  return { model: run.model, criteria: prepared.sql, explain: run.out.explain, warnings: run.out.warnings, population, count: got.length, scope: scopeKind, base: whole || !active ? null : active.name };
}

// Preview (nothing saved): how many patients the cohort would have, and the default description.
async function previewCohort(deps, body) {
  const c = await cohortFromModel(deps, body);
  const floor = deps.minCell || require('./pathways').MIN_CELL_FLOOR, hide = c.count > 0 && c.count < floor;
  const description = (c.base ? `Within cohort "${c.base}": ` : '') + c.explain;
  return { count: hide ? null : c.count, hidden: hide ? `Fewer than ${floor} patients match, so the count is not shown.` : null, description, warnings: c.warnings, scope: c.scope, base: c.base, mode: c.model.mode };
}

// Save: recompiled and checked again, then the same code path as POST /api/cohorts. `expected` is the count the preview showed.
async function saveCohort(deps, body) {
  body = body || {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw httpBad('Cohort name is required.');
  if (name.length > 200) throw httpBad('The cohort name is too long (limit 200 characters).');
  if (!deps.createCohort) throw new Error('Cohort creation is not available.');
  const c = await cohortFromModel(deps, body);
  if (Number.isInteger(body.expected) && body.expected !== c.count) throw Object.assign(new Error('The number of matching patients changed since the preview. Check the preview again.'), { status: 409 });
  const source = Object.assign({}, c.model); delete source.cohortId;
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 4000) : '';
  const out = await deps.createCohort({ name, description, criteria_sql: c.criteria, population_scope: c.population }, source);
  if (out.status !== 200) throw Object.assign(new Error(out.body.error), { status: out.status });
  return { cohort: out.body.cohort };
}

function register(app, pool, engine, { fail, readPool, askModel, getConfig, fetchImpl }) {
  require('./pattern-saved')(app, pool, engine, { fail });   // P11: save, load, delete, export and import queries
  // POST /api/pbuilder/ask { question, mode, enrich } -> a query model built from English (P9, pattern-ask.js). Nothing is run.
  if (app.post) app.post('/api/pbuilder/ask', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const evidence = () => require('./evidence');
      const out = await require('./pattern-ask').askPatterns({ pool, engine, askModel: askModel || evidence().askModel, getConfig: getConfig || evidence().getConfig, fetchImpl,
        cleanQuestion: require('./analytics').sections.customAnalytic.cleanQuestion, modeArgs, countFacts,
        compile: async model => (await compileModel({ pool, engine, expand: app.locals && app.locals.vrExpand }, model)).out }, req.body || {});
      { const q = (req.body || {}).question; audit(req, { mode: out.model && out.model.mode, question_chars: typeof q === 'string' ? q.length : undefined, blocks: blocksIn(out.model), unmatched: (out.unmatched || []).length, ai_model: out.aiModel }); }
      res.json({ success: true, ...out });
    } catch (err) {
      if (err && err.status) return res.status(err.status).json({ success: false, error: err.message });
      console.error('Pattern Builder ask failed:', err && (err.code || 'error'));   // never the key or the question
      res.status(500).json({ success: false, error: 'Building the query from English failed' });
    }
  });

  // POST /api/pbuilder/cohort/preview { model, scope, cohortStamp? } and POST /api/pbuilder/cohort { model, scope, name, description, expected? } (P8b)
  const cohortRoute = (path, fn, what) => { if (app.post) app.post(path, async (req, res) => {
    try {
      const out = await fn({ pool, readPool, engine, expand: app.locals && app.locals.vrExpand, createCohort: app.locals && app.locals.vrCreateCohort }, req.body || {});
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, ...out });
    } catch (err) {
      if (err && (err.status === 400 || err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message, errors: err.errors });
      fail(res, what, err);
    }
  }); };
  cohortRoute('/api/pbuilder/cohort/preview', previewCohort, 'Pattern Builder cohort preview');
  cohortRoute('/api/pbuilder/cohort', saveCohort, 'Pattern Builder create cohort');

  // POST /api/pbuilder/run { model, page?, pageSize?, cohortStamp? } -> runModel (P8)
  if (app.post) app.post('/api/pbuilder/run', async (req, res) => {
    try {
      const out = await runModel({ pool, readPool, engine, expand: app.locals && app.locals.vrExpand }, req.body || {});
      auditRun(req, req.body, out);
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, ...out });
    } catch (err) {
      if (err && (err.status === 400 || err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message, errors: err.errors });
      fail(res, 'Pattern Builder run', err);
    }
  });

  // POST /api/pbuilder/compare { model, pair: 'v2v3' | 'v4v5', cohortStamp? } -> two counts side by side and the difference (P12)
  if (app.post) app.post('/api/pbuilder/compare', async (req, res) => {
    try {
      const out = await compareModes({ pool, readPool, engine, expand: app.locals && app.locals.vrExpand }, req.body || {});
      audit(req, { pair: out.pair, cohort_id: cohortIdOf(out), blocks: blocksIn((req.body || {}).model), cohort_size: out.cohortSize, hidden: out.difference === null, low_total: out.low.total === null ? undefined : out.low.total, high_total: out.high.total === null ? undefined : out.high.total, difference: out.difference === null ? undefined : out.difference });
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, ...out });
    } catch (err) {
      if (err && (err.status === 400 || err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message, errors: err.errors });
      fail(res, 'Pattern Builder compare', err);
    }
  });

  // POST /api/pbuilder/compile { model } -> the SQL (shown, not run), its parameters, a plain English explanation and plan-check warnings.
  if (app.post) app.post('/api/pbuilder/compile', async (req, res) => {
    try {
      const r = await compileModel({ pool, engine, expand: app.locals && app.locals.vrExpand }, (req.body || {}).model);
      audit(req, { mode: r.out.mode, cohort_id: cohortIdOf(r.out), blocks: blocksIn((req.body || {}).model), warnings: (r.out.warnings || []).length, params: (r.out.params || []).length });
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, ...r.out });
    } catch (err) {
      if (err && (err.status === 400 || err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message, errors: err.errors });
      fail(res, 'Pattern Builder compile', err);
    }
  });

  // GET /api/pbuilder/mode?mode=v3&enrich=dx,rx -> the mode as the builder will run it and, for V3 / V5, how many uncoded records enrichment recovers
  // in the active cohort (reuses engine.enrichmentCoverage; no new enrichment logic). V1 / V2 / V4: no enrichment, no hint.
  app.get('/api/pbuilder/mode', async (req, res) => {
    try {
      const one = v => Array.isArray(v) ? v[0] : v, q = req.query || {};
      const a = modeArgs(one(q.mode), one(q.enrich));
      const info = modesApi().METHOD_INFO[a.mode];
      const out = { success: true, mode: a.mode, enriched: a.enriched, enrich: a.enrich, info: typeof info === 'string' ? info : (info && info.label) || null, hint: null };
      if (a.enriched && a.enrich.length) {
        const labels = {}; for (const [k, d] of Object.entries(require('./knowledge').snomedQuery.DOMAINS)) labels[k] = d.label;
        const parts = [];
        for (const d of a.enrich) parts.push({ domain: d, totals: (await engine.enrichmentCoverage({ domain: d, only: 'all', limit: 1, useCohort: true })).totals });
        out.hint = enrichHint(parts, labels);
      }
      res.set('Cache-Control', 'no-store');
      res.json(out);
    } catch (err) {
      if (err && (err.status === 400 || err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message });
      fail(res, 'Pattern Builder mode', err);
    }
  });

  // GET /api/pbuilder/blocks -> the block catalog (pattern-blocks.js) grouped for the palette, with availability counted in the active cohort (P5b).
  // Coverage, claims and inpatient detail are counted from the scoped views (cv, cl, en); a count that fails is treated as none, never as "yes".
  app.get('/api/pbuilder/blocks', async (req, res) => {
    try {
      const scope = await engine.resolveScope({});
      const facts = await countFacts(pool, scope && scope.with);
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, facts, ...require('./pattern-blocks').describeCatalog(facts) });
    } catch (err) {
      if (err && (err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message });
      fail(res, 'Pattern Builder blocks', err);
    }
  });

  app.get('/api/pbuilder/context', async (req, res) => {
    try {
      const scope = await engine.resolveScope({});
      let row = null;
      if (scope.cohort) row = (await pool.query('SELECT updated_at FROM cohorts WHERE id = $1', [scope.cohort.id])).rows[0] || null;
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, ...contextShape(scope, row) });
    } catch (err) {
      // resolveScope answers 404 (no data imported) or 409 (cohort not bound to a population) with a message meant for people.
      if (err && (err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message });
      fail(res, 'Pattern Builder context', err);
    }
  });

  // GET /api/pbuilder/terminology: what is loaded per code system (names, links, source) and whether the online servers are allowed.
  // Loading uses the existing gated routes (POST /api/snomed/hierarchy/load, POST /api/codedict/load); the server switch is VR_ONLINE_TERMINOLOGY=off.
  app.get('/api/pbuilder/terminology', async (req, res) => {
    try {
      const K = require('./knowledge').snomedQuery, counts = {};
      const safe = async (sql) => { try { return (await pool.query(sql)).rows; } catch (e) { return []; } };   // tables appear on first use of the SNOMED builder
      const nm = await safe('SELECT count(*)::int AS n FROM snomed_concept');
      const lk = await safe('SELECT source, count(*)::int AS n FROM snomed_isa GROUP BY 1');
      counts.snomed = { names: nm[0] ? nm[0].n : 0, links: lk.reduce((a, r) => a + r.n, 0), sources: lk.map(r => r.source) };
      for (const r of await safe('SELECT sys, source, count(*)::int AS n FROM code_dict GROUP BY 1, 2')) { const c = counts[r.sys] = counts[r.sys] || { names: 0, links: 0, sources: [] }; c.names += r.n; if (r.source && !c.sources.includes(r.source)) c.sources.push(r.source); }
      for (const r of await safe('SELECT sys, count(*)::int AS n FROM code_dict_isa GROUP BY 1')) { const c = counts[r.sys] = counts[r.sys] || { names: 0, links: 0, sources: [] }; c.links += r.n; }
      const formats = Object.entries(K.DICT_FORMATS).map(([k, f]) => ({ key: k, label: f.label, systems: f.systems }));
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, systems: terminologyRows(K.SYS_LABEL, counts), formats, onlineAllowed: K._test.onlineAllowed(),
        privacyNote: 'Only the words you type are sent, from the server, to tx.fhir.org and the NLM servers (NLM Clinical Tables, NLM RxNav). No patient data is sent. The online ICD-10 server only knows ICD-10-CM, not WHO ICD-10.' });
    } catch (err) { fail(res, 'Pattern Builder terminology', err); }
  });

  // GET /api/pbuilder/dictionary: read-only status of the six domain dictionaries for the active cohort's population, with stale flags.
  // Building and the demo hierarchy use the existing routes (POST /api/snomed/dictionary/build, POST /api/snomed/hierarchy/load).
  app.get('/api/pbuilder/dictionary', async (req, res) => {
    try {
      const scope = await engine.resolveScope({});
      const ba = buildArgs(scope.population);
      let cohortUpdated = null;
      if (scope.cohort) { const r = (await pool.query('SELECT updated_at FROM cohorts WHERE id = $1', [scope.cohort.id])).rows[0]; cohortUpdated = r && r.updated_at; }
      let meta = [], hier = null, links = 0;
      try {   // the dictionary tables are made on first use of the SNOMED builder: before that, nothing is built (not an error)
        meta = (await pool.query('SELECT * FROM snomed_dictionary_meta')).rows;
        const h = (await pool.query('SELECT version FROM snomed_hier_meta WHERE id = 1')).rows[0]; hier = h ? h.version : null;
        links = Number((await pool.query('SELECT count(*) AS n FROM snomed_isa')).rows[0].n);
      } catch (e) { meta = []; }
      // approved enrichment decisions per domain (V3 / V5): when they change, the dictionary's enrichment rows are out of date
      const enrichVersions = {};
      try { const ok = require('./analytics').enrich.ENRICH_OK;
        for (const r of (await pool.query(`SELECT domain, max(reviewed_at) AS v FROM code_enrichment WHERE ${ok} GROUP BY 1`)).rows) enrichVersions[r.domain] = r.v ? (r.v instanceof Date ? r.v.toISOString() : String(r.v)) : null;
        for (const k of DOMAIN_ORDER) if (enrichVersions[k] === undefined) enrichVersions[k] = null;
      } catch (e) { /* no code_enrichment table: nothing to compare */ }
      const labels = {}; for (const [k, d] of Object.entries(require('./knowledge').snomedQuery.DOMAINS)) labels[k] = d.label;
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, population: scope.population || null, cohort: scope.cohort ? { id: scope.cohort.id, name: scope.cohort.name } : null, hasHierarchy: links > 0, ...ba,
        domains: dictionaryRows(labels, meta, hier, scope.population ? POPK.toKey(scope.population) : null, cohortUpdated, Object.keys(enrichVersions).length ? enrichVersions : null) });
    } catch (err) {
      if (err && (err.status === 404 || err.status === 409)) return res.status(err.status).json({ success: false, error: err.message });
      fail(res, 'Pattern Builder dictionary', err);
    }
  });
}

module.exports = register;
module.exports.__register = register;
module.exports.contextShape = contextShape;
module.exports.buildArgs = buildArgs;
module.exports.terminologyRows = terminologyRows;
module.exports.dictionaryRows = dictionaryRows;
module.exports.modeArgs = modeArgs;
module.exports.resolveForMode = resolveForMode;
module.exports.enrichHint = enrichHint;
module.exports.countFacts = countFacts;
module.exports.compileModel = compileModel;
module.exports.compareModes = compareModes;
module.exports.runModel = runModel;
module.exports.previewCohort = previewCohort;
module.exports.saveCohort = saveCohort;

module.exports.selftest = async () => {
  const assert = require('assert');
  // P3: modes. V3 / V5 carry enrichment domains (default dx); V1 / V2 / V4 never do; bad input is a 400
  assert.deepStrictEqual(modeArgs('v1', 'dx,rx'), { mode: 'v1', enriched: false, enrich: [] });
  assert.deepStrictEqual(modeArgs(undefined), { mode: 'v1', enriched: false, enrich: [] });
  assert.deepStrictEqual(modeArgs('V4', ['dx']), { mode: 'v4', enriched: false, enrich: [] });
  assert.deepStrictEqual(modeArgs('v3'), { mode: 'v3', enriched: true, enrich: ['dx'] });
  assert.deepStrictEqual(modeArgs('v5', 'dx,rx'), { mode: 'v5', enriched: true, enrich: ['dx', 'rx'] });
  assert.strictEqual(modeArgs('v3', 'all').enrich.length, 6);
  assert.deepStrictEqual(modeArgs('v3', []).enrich, [], 'no box ticked: no domain joined (as on the Analytics tab)'); assert.deepStrictEqual(modeArgs('v5', 'none').enrich, []); assert.deepStrictEqual(modeArgs('v5', '').enrich, ['dx']);
  assert.throws(() => modeArgs('v9'), e => e.status === 400 && /mode must be/.test(e.message));
  assert.throws(() => modeArgs('v3', 'zz'), e => e.status === 400 && /unknown domain/.test(e.message));
  const seenScope = []; const eng = { resolveScope: async o => { seenScope.push(o); return {}; } };
  await resolveForMode(eng, { mode: 'v3', enrich: 'rx', cohortId: 4 }); assert.deepStrictEqual(seenScope.pop(), { cohortId: 4, enrich: ['rx'] });
  await resolveForMode(eng, { mode: 'v2', enrich: 'rx' }); assert.deepStrictEqual(seenScope.pop(), {}, 'V2 asks for no enrichment');
  // hint text
  let h = enrichHint([{ domain: 'dx', totals: { coded_by_enrichment: 3, still_uncoded: 9 } }, { domain: 'rx', totals: { coded_by_enrichment: 1, still_uncoded: 0 } }], { dx: 'Conditions', rx: 'Medications' });
  assert.strictEqual(h.recovered, 4); assert.strictEqual(h.uncoded, 13); assert.strictEqual(h.text, '4 of 13 uncoded records recovered by enrichment.');
  h = enrichHint([{ domain: 'dx', totals: { coded_by_enrichment: 0, still_uncoded: 5 } }]); assert.match(h.text, /^0 of 5 uncoded records recovered by enrichment \(no approved codes yet/);
  assert.strictEqual(enrichHint([{ domain: 'dx', totals: { coded_by_enrichment: 0, still_uncoded: 0 } }]).text, 'No uncoded records in the ticked domains.');
  assert.strictEqual(enrichHint([]).text, '');
  // the route, with a mock engine: V3 asks coverage for each ticked domain; V2 never does
  {
    const R = {}; const app = { get: (p, hd) => { R[p] = hd; } }; const asked = [];
    register(app, {}, { enrichmentCoverage: async o => { asked.push(o.domain); return { totals: { coded_by_enrichment: 2, still_uncoded: 3 } }; } }, { fail: (res, w, e) => res.status(500).json({ error: e.message }) });
    const call = async query => { let o, code = 200; await R['/api/pbuilder/mode']({ query }, { set() {}, status(c) { code = c; return this; }, json(b) { o = b; return this; } }); return { code, o }; };
    let r = await call({ mode: 'v3', enrich: 'dx,rx' }); assert.strictEqual(r.code, 200); assert.deepStrictEqual(asked, ['dx', 'rx']); assert.strictEqual(r.o.hint.text, '4 of 10 uncoded records recovered by enrichment.'); assert.ok(r.o.enriched);
    asked.length = 0; r = await call({ mode: 'v2', enrich: 'dx' }); assert.strictEqual(r.code, 200); assert.deepStrictEqual(asked, []); assert.strictEqual(r.o.hint, null); assert.ok(!r.o.enriched);
    r = await call({ mode: 'v7' }); assert.strictEqual(r.code, 400); r = await call({ mode: 'v5', enrich: 'zz' }); assert.strictEqual(r.code, 400);
  }
  // shape: active cohort
  const d = new Date('2026-12-13T10:00:00Z');
  assert.deepStrictEqual(contextShape({ cohort: { id: 3, name: 'HF', extra: 'x' }, population: 'group:base', patients: '42' }, { updated_at: d }),
    { cohort: { id: 3, name: 'HF', updated_at: d.toISOString() }, population: 'group:base', patients: 42 });
  // shape: no cohort, and a missing row
  assert.deepStrictEqual(contextShape({ cohort: null, patients: 7 }, null), { cohort: null, patients: 7, population: null });
  assert.strictEqual(contextShape({ cohort: { id: 1, name: 'A' }, patients: 0 }, null).cohort.updated_at, null);
  assert.deepStrictEqual(contextShape(null, null), { cohort: null, patients: 0, population: null });
  // route with a mock engine and pool
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  const mk = (engine, rows) => { Object.keys(routes).forEach(k => delete routes[k]); register(app, { query: async () => ({ rows }) }, engine, { fail: (res, w, e) => res.status(500).json({ error: w + ': ' + e.message }) }); };
  const call = async () => { let out = { status: 200 }; const res = { set() {}, status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; } }; await routes['/api/pbuilder/context']({}, res); return out; };
  mk({ resolveScope: async () => ({ cohort: { id: 9, name: 'C' }, population: 'all', patients: 5 }) }, [{ updated_at: d }]);
  let r = await call(); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.cohort.name, 'C'); assert.strictEqual(r.body.patients, 5);
  mk({ resolveScope: async () => ({ cohort: null, population: null, patients: 12 }) }, []);
  r = await call(); assert.strictEqual(r.body.cohort, null); assert.strictEqual(r.body.patients, 12);
  mk({ resolveScope: async () => { throw Object.assign(new Error('Cohort "X" is not bound'), { status: 409 }); } }, []);
  r = await call(); assert.strictEqual(r.status, 409); assert.ok(/not bound/.test(r.body.error));
  mk({ resolveScope: async () => { throw new Error('boom'); } }, []);
  r = await call(); assert.strictEqual(r.status, 500);
  // P5b: the blocks route counts availability in the cohort; a failing count is "none"
  {
    const seen = [];
    const pq = { query: async sql => { seen.push(sql); if (/FROM cl$/.test(sql)) throw new Error('no cl view'); return { rows: [{ n: /FROM cv$/.test(sql) ? 4 : 0 }] }; } };
    Object.keys(routes).forEach(k => delete routes[k]);
    register(app, pq, { resolveScope: async () => ({ with: 'WITH p AS (SELECT 1)' }) }, { fail: (res, w, e) => res.status(500).json({ error: e.message }) });
    let out; await routes['/api/pbuilder/blocks']({}, { set() {}, status() { return this; }, json(b) { out = b; return this; } });
    assert.deepStrictEqual(out.facts, { coverage: 4, claims: 0, inpatient: 0 });
    const flat = out.groups.flatMap(g => g.blocks), av = id => flat.find(b => b.id === id).available;
    assert.ok(av('condition') && av('payer') && !av('claim_amount') && !av('icu'), 'needs data comes from the counted facts');
    assert.ok(seen.every(q => q.startsWith('WITH p AS (SELECT 1) SELECT')), 'counts run against the scoped views');
    assert.deepStrictEqual(await countFacts(pq, null), { coverage: 0, claims: 0, inpatient: 0 });
  }
  // P2: build arguments
  assert.deepStrictEqual(buildArgs('batch:demo_1'), { canBuild: true, build: { batchId: 'demo_1' }, blockedReason: null });
  assert.deepStrictEqual(buildArgs('group:demo'), { canBuild: true, build: { batchGroup: 'demo' }, blockedReason: null });
  for (const k of [null, 'all', '']) { const b = buildArgs(k); assert.strictEqual(b.canBuild, false); assert.strictEqual(b.build, null); assert.ok(b.blockedReason); }
  // P2: dictionary rows and stale flags
  const L = { dx: 'Conditions', rx: 'Medications', ob: 'Labs', pr: 'Procedures', al: 'Allergies', im: 'Immunizations' };
  const t1 = '2026-12-13T10:00:00Z', t0 = '2026-12-12T10:00:00Z';
  const m = d => ({ domain: d, scope: 'x', scope_key: 'batch:a', concepts: 10, in_data: 4, built_at: new Date(t1), hier_version: 5 });
  let rows = dictionaryRows(L, [m('dx')], 5, 'batch:a', t0);
  assert.deepStrictEqual(rows.map(r => r.key), ['dx', 'rx', 'ob', 'pr', 'al', 'im']);
  assert.ok(rows[0].built && !rows[0].stale && rows[0].concepts === 10 && rows[0].inData === 4);
  assert.ok(!rows[1].built && !rows[1].stale && rows[1].builtAt === null);   // never built is not stale
  assert.strictEqual(dictionaryRows(L, [m('dx')], 5, 'batch:b', t0)[0].staleReason, 'built for another population');
  assert.strictEqual(dictionaryRows(L, [m('dx')], 6, 'batch:a', t0)[0].staleReason, 'the hierarchy changed after the build');
  assert.strictEqual(dictionaryRows(L, [m('dx')], 5, 'batch:a', '2026-12-14T00:00:00Z')[0].staleReason, 'the cohort changed after the build');
  assert.strictEqual(dictionaryRows(L, [m('dx')], 5, 'batch:a', null)[0].stale, false);   // no cohort: only population and hierarchy can make it stale
  // P2c: changed enrichment decisions make a dictionary stale; unchanged (or none, or no table) do not
  const me = { ...m('dx'), enrich_version: new Date(t1) };
  assert.ok(!dictionaryRows(L, [me], 5, 'batch:a', t0, { dx: t1 })[0].stale, 'same version');
  assert.strictEqual(dictionaryRows(L, [me], 5, 'batch:a', t0, { dx: '2026-12-15T00:00:00Z' })[0].staleReason, 'enrichment decisions changed');
  assert.strictEqual(dictionaryRows(L, [m('dx')], 5, 'batch:a', t0, { dx: t1 })[0].staleReason, 'enrichment decisions changed', 'a decision approved after a build without any');
  assert.ok(!dictionaryRows(L, [m('dx')], 5, 'batch:a', t0, { dx: null })[0].stale && !dictionaryRows(L, [m('dx')], 5, 'batch:a', t0, null)[0].stale);
  // P2: route with a mock pool (tables present, tables missing)
  const route2 = async (pool, scope) => { Object.keys(routes).forEach(k => delete routes[k]); register(app, pool, { resolveScope: async () => scope }, { fail: (res, w, e) => res.status(500).json({ error: e.message }) });
    let out = {}; await routes['/api/pbuilder/dictionary']({}, { set() {}, status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } }); return out; };
  const q = (map) => ({ query: async sql => { for (const [k, v] of Object.entries(map)) if (sql.includes(k)) { if (v instanceof Error) throw v; return { rows: v }; } return { rows: [] }; } });
  let o = await route2(q({ 'FROM cohorts': [{ updated_at: new Date(t0) }], snomed_dictionary_meta: [m('dx')], snomed_hier_meta: [{ version: 5 }], 'count(*)': [{ n: 3 }] }), { cohort: { id: 1, name: 'C' }, population: 'batch:a', patients: 9 });
  assert.ok(o.body.success && o.body.canBuild && o.body.hasHierarchy && o.body.build.batchId === 'a' && o.body.domains[0].built && !o.body.domains[0].stale);
  o = await route2(q({ snomed_dictionary_meta: new Error('relation does not exist') }), { cohort: null, population: null, patients: 4 });
  assert.ok(o.body.success && !o.body.canBuild && !o.body.hasHierarchy && o.body.domains.every(d => !d.built && !d.stale), 'missing tables: nothing built, no error');
  // P2b: hierarchy status per system
  const SL = { snomed: 'SNOMED CT', icd10: 'ICD-10', rxnorm: 'RxNorm', loinc: 'LOINC', cvx: 'CVX' };
  let tr = terminologyRows(SL, { snomed: { names: 5, links: 9, sources: ['demo'] }, icd10: { names: 100, links: 40, sources: ['icd10cm-order'] }, loinc: { names: 30, links: 0, sources: ['loinc-csv'] } });
  assert.deepStrictEqual(tr.map(r => r.sys), ['snomed', 'icd10', 'rxnorm', 'loinc', 'cvx']);
  assert.ok(tr[0].hierarchy && tr[1].hierarchy && tr[1].hierarchyText === 'hierarchy: yes');
  assert.ok(!tr[3].hierarchy && tr[3].hierarchyText === 'no (exact only)' && tr[3].names === 30, 'LOINC without links is exact only');
  assert.ok(!tr[2].hierarchy && tr[2].names === 0 && tr[4].names === 0, 'nothing loaded');
  assert.ok(terminologyRows(SL, null).every(r => !r.hierarchy));
  // P2b: terminology route with a mock pool (and missing tables)
  { Object.keys(routes).forEach(k => delete routes[k]); const keep = process.env.VR_ONLINE_TERMINOLOGY;
    const rowsFor = sql => /FROM snomed_concept/.test(sql) ? [{ n: 4 }] : /FROM snomed_isa/.test(sql) ? [{ source: 'demo', n: 6 }] : /FROM code_dict_isa/.test(sql) ? [{ sys: 'rxnorm', n: 8 }] : /FROM code_dict/.test(sql) ? [{ sys: 'rxnorm', source: 'rxnorm-rrf', n: 20 }] : [];
    register(app, { query: async sql => ({ rows: rowsFor(sql) }) }, {}, { fail: (res, w, e) => res.status(500).json({ error: e.message }) });
    const get = async () => { let o; await routes['/api/pbuilder/terminology']({}, { set() {}, status() { return this; }, json(b) { o = b; return this; } }); return o; };
    process.env.VR_ONLINE_TERMINOLOGY = 'off'; let o2 = await get();
    assert.ok(o2.success && o2.onlineAllowed === false && /No patient data/.test(o2.privacyNote));
    const rx = o2.systems.find(x => x.sys === 'rxnorm'); assert.ok(rx.hierarchy && rx.names === 20 && rx.links === 8 && rx.sources[0] === 'rxnorm-rrf');
    assert.ok(o2.systems.find(x => x.sys === 'snomed').hierarchy && o2.formats.some(f => f.key === 'icd10cm-order'));
    delete process.env.VR_ONLINE_TERMINOLOGY; assert.strictEqual((await get()).onlineAllowed, true);
    Object.keys(routes).forEach(k => delete routes[k]);
    register(app, { query: async () => { throw new Error('relation does not exist'); } }, {}, { fail: (res, w, e) => res.status(500).json({ error: e.message }) });
    o2 = await get(); assert.ok(o2.success && o2.systems.every(x => !x.hierarchy && x.names === 0), 'missing tables: nothing loaded, no error');
    if (keep !== undefined) process.env.VR_ONLINE_TERMINOLOGY = keep; }
  await require('./pattern-ask').selftest();
  console.log('pattern-builder.js self-test: all checks passed');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest().catch(e => { console.error(e); process.exit(1); });
