// Pattern Builder, save / load / export / import of queries (task P11). PROTOTYPE. Synthetic data only. Not for clinical use.
//   GET    /api/pbuilder/queries              -> my saved queries (no model), newest first
//   POST   /api/pbuilder/queries              { name, model, id? }  save (id = overwrite one of mine). The model is checked again here.
//   GET    /api/pbuilder/queries/:id          -> { query, cohortChanged } (cohortChanged says why the saved cohort differs from the one selected now)
//   DELETE /api/pbuilder/queries/:id
//   GET    /api/pbuilder/queries/:id/export   -> a JSON file (kind, version, name, model)
//   POST   /api/pbuilder/queries/import       { data, name? }  data = an exported file (object or JSON text) or a bare query model; checked again, saved as new
// The table is made on first use (CREATE TABLE IF NOT EXISTS). Each person sees and changes only their own rows (owner_id), as with saved sessions.
// The stored model never carries a cohort id: a loaded query runs in the cohort selected now. The cohort it was saved with is kept beside it
// (cohort_id, cohort_stamp = that cohort's updated_at) so a load can say "cohort changed since saved". Never stores patient rows.
// Self-test, no database:  node pattern-saved.js --selftest
'use strict';
const MAX_NAME = 200, MAX_PER_PERSON = 200, MAX_BYTES = 256 * 1024;
const KIND = 'vibe-rounds-pattern-query';

const bad = (message, status, extra) => Object.assign(new Error(message), { status: status || 400 }, extra || {});
const iso = v => (v ? (v instanceof Date ? v : new Date(v)).toISOString() : null);

const DDL = [
  `CREATE TABLE IF NOT EXISTS pattern_queries (
     id SERIAL PRIMARY KEY,
     name VARCHAR(200) NOT NULL,
     model JSONB NOT NULL,
     mode VARCHAR(8) NOT NULL,
     enrich TEXT NOT NULL DEFAULT '',
     cohort_id INTEGER,
     cohort_stamp TIMESTAMPTZ,
     owner_id TEXT NOT NULL,
     created_by VARCHAR(255),
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  'CREATE INDEX IF NOT EXISTS idx_pattern_queries_owner ON pattern_queries(owner_id, updated_at DESC)'
];
const ready = new WeakMap();
function ensureTable(pool) {
  if (!ready.has(pool)) {
    // the read-only role gets SELECT on every new table by default; saved queries are one person's work, so close them again at once (as server.js does at start-up)
    const p = (async () => { for (const sql of DDL) await pool.query(sql); await pool.query(require('./readonly-lock').LOCK_READONLY_SQL); })();
    ready.set(pool, p); p.catch(() => ready.delete(pool));   // a failure is tried again next time
  }
  return ready.get(pool);
}

// Pure: the one checked copy of a model that is stored: validated, without a cohort id.
function checkModel(model) {
  const checked = require('./pattern-query').validate(model);
  if (!checked.ok) throw bad(checked.errors.map(e => e.message).join(' '), 400, { errors: checked.errors });
  const m = Object.assign({}, checked.model); delete m.cohortId;
  if (Buffer.byteLength(JSON.stringify(m)) > MAX_BYTES) throw bad('The query is too large to save.');
  return m;
}
function cleanName(name) {
  const n = typeof name === 'string' ? name.replace(/[\u0000-\u001f]/g, ' ').trim() : '';
  if (!n) throw bad('Give the query a name.');
  if (n.length > MAX_NAME) throw bad('The name is too long (limit ' + MAX_NAME + ' characters).');
  return n;
}
const who = req => { const u = req && req.user; return u && u.id !== undefined && u.id !== null ? { owner: String(u.id), by: u.email || null } : { owner: 'local', by: null }; };

// Pure: why a saved query's cohort differs from the cohort selected now (or { changed: false }).
// saved = { id, stamp, name? } from the row; saved cohort row (or null when it is gone); current = { id, name, updated_at } or null.
function cohortChange(row, savedCohort, current) {
  if (row.cohort_id === null || row.cohort_id === undefined) return { changed: false, reason: null, savedCohortId: null };
  const base = { savedCohortId: row.cohort_id, savedCohortName: savedCohort ? savedCohort.name : null, currentCohortId: current ? current.id : null, currentCohortName: current ? current.name : null };
  if (!savedCohort) return Object.assign(base, { changed: true, reason: 'The cohort this query was saved with no longer exists.' });
  if (!current) return Object.assign(base, { changed: true, reason: 'The query was saved with cohort "' + savedCohort.name + '"; no cohort is selected now.' });
  if (current.id !== row.cohort_id) return Object.assign(base, { changed: true, reason: 'The query was saved with cohort "' + savedCohort.name + '"; the selected cohort is "' + current.name + '".' });
  const a = row.cohort_stamp ? new Date(row.cohort_stamp).getTime() : null, b = savedCohort.updated_at ? new Date(savedCohort.updated_at).getTime() : null;
  if (a !== null && b !== null && a !== b) return Object.assign(base, { changed: true, reason: 'Cohort "' + savedCohort.name + '" changed after this query was saved, so the numbers can differ.' });
  return Object.assign(base, { changed: false, reason: null });
}

const publicRow = (r, withModel) => {
  const o = { id: Number(r.id), name: r.name, mode: r.mode, enrich: r.enrich ? String(r.enrich).split(',').filter(Boolean) : [], cohortId: r.cohort_id === null || r.cohort_id === undefined ? null : Number(r.cohort_id),
    createdBy: r.created_by || null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) };
  if (withModel) o.model = typeof r.model === 'string' ? JSON.parse(r.model) : r.model;
  return o;
};

async function currentCohort(engine) {
  try { const s = await engine.resolveScope({}); return s && s.cohort ? { id: Number(s.cohort.id), name: s.cohort.name } : null; } catch (e) { return null; }   // no data or no population: nothing selected
}
async function cohortRow(pool, id) {
  if (id === null || id === undefined) return null;
  const r = (await pool.query('SELECT id, name, updated_at FROM cohorts WHERE id = $1', [id])).rows[0];
  return r ? { id: Number(r.id), name: r.name, updated_at: r.updated_at } : null;
}

async function saveQuery({ pool, engine, owner, by }, body, opts) {
  body = body || {};
  const name = cleanName(body.name), model = checkModel(body.model);
  await ensureTable(pool);
  let cohortId = null, stamp = null;
  if (!(opts && opts.noCohort)) {
    const cur = await currentCohort(engine);
    if (cur) { const row = await cohortRow(pool, cur.id); if (row) { cohortId = row.id; stamp = row.updated_at; } }
  }
  const enrich = model.enrich.join(',');
  if (body.id !== undefined && body.id !== null) {
    const id = Number(body.id); if (!Number.isInteger(id) || id < 1) throw bad('Unknown saved query.', 404);
    const r = await pool.query('UPDATE pattern_queries SET name = $1, model = $2::jsonb, mode = $3, enrich = $4, cohort_id = $5, cohort_stamp = $6, updated_at = now() WHERE id = $7 AND owner_id = $8 RETURNING *',
      [name, JSON.stringify(model), model.mode, enrich, cohortId, stamp, id, owner]);
    if (!r.rows[0]) throw bad('Saved query not found.', 404);
    return { query: publicRow(r.rows[0]), replaced: true };
  }
  const n = Number((await pool.query('SELECT count(*)::int AS n FROM pattern_queries WHERE owner_id = $1', [owner])).rows[0].n);
  if (n >= MAX_PER_PERSON) throw bad('You have ' + MAX_PER_PERSON + ' saved queries, the limit. Delete one first.', 409);
  const r = await pool.query('INSERT INTO pattern_queries (name, model, mode, enrich, cohort_id, cohort_stamp, owner_id, created_by) VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8) RETURNING *',
    [name, JSON.stringify(model), model.mode, enrich, cohortId, stamp, owner, by]);
  return { query: publicRow(r.rows[0]), replaced: false };
}

async function listQueries({ pool, owner }) {
  await ensureTable(pool);
  const r = await pool.query('SELECT id, name, mode, enrich, cohort_id, created_by, created_at, updated_at FROM pattern_queries WHERE owner_id = $1 ORDER BY updated_at DESC, id DESC', [owner]);
  return { queries: r.rows.map(x => publicRow(x)) };
}

async function getRow({ pool, owner }, id) {
  await ensureTable(pool);
  const n = Number(id); if (!Number.isInteger(n) || n < 1) throw bad('Saved query not found.', 404);
  const r = (await pool.query('SELECT * FROM pattern_queries WHERE id = $1 AND owner_id = $2', [n, owner])).rows[0];
  if (!r) throw bad('Saved query not found.', 404);
  return r;
}

async function loadQuery(deps, id) {
  const r = await getRow(deps, id);
  const out = publicRow(r, true);
  // the stored model is checked again: a query saved by an older version may no longer be valid
  const checked = require('./pattern-query').validate(out.model);
  if (!checked.ok) throw bad('This saved query is no longer valid: ' + checked.errors.map(e => e.message).join(' '), 409, { errors: checked.errors });
  out.model = checked.model;
  const change = cohortChange(r, await cohortRow(deps.pool, r.cohort_id), await (async () => { const c = await currentCohort(deps.engine); return c ? Object.assign(c, { updated_at: (await cohortRow(deps.pool, c.id) || {}).updated_at }) : null; })());
  return { query: out, cohortChanged: change };
}

async function deleteQuery(deps, id) {
  const r = await getRow(deps, id);
  await deps.pool.query('DELETE FROM pattern_queries WHERE id = $1 AND owner_id = $2', [r.id, deps.owner]);
  return { deleted: Number(r.id) };
}

async function exportQuery(deps, id) {
  const r = await getRow(deps, id), q = publicRow(r, true);
  const model = Object.assign({}, q.model); delete model.cohortId;
  return { kind: KIND, version: 1, name: q.name, exportedAt: new Date().toISOString(),
    note: 'A Vibe Rounds Pattern Builder query. It holds blocks and settings only, no patient data. Code lists are demo values until a named clinician reviews them. Import it from the Patterns tab; it is checked again there.', model };
}

// Import: an exported file (object or JSON text) or a bare query model. Everything is re-validated; nothing from the file is trusted.
async function importQuery(deps, body) {
  body = body || {};
  let data = body.data;
  if (typeof data === 'string') {
    if (Buffer.byteLength(data) > MAX_BYTES) throw bad('The file is too large (limit ' + (MAX_BYTES / 1024) + ' KB).');
    try { data = JSON.parse(data); } catch (e) { throw bad('The file is not valid JSON.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad('Choose a query file exported from the Patterns tab.');
  if (Buffer.byteLength(JSON.stringify(data)) > MAX_BYTES) throw bad('The file is too large (limit ' + (MAX_BYTES / 1024) + ' KB).');
  let model = data, name = body.name;
  if (data.kind !== undefined || data.model !== undefined) {
    if (data.kind !== KIND) throw bad('This file is not a Pattern Builder query.');
    if (data.version !== 1) throw bad('This file is from a newer version of the Pattern Builder.');
    model = data.model; if (name === undefined || name === null || name === '') name = data.name;
  }
  if (typeof name !== 'string' || !name.trim()) name = 'Imported query';
  return saveQuery(deps, { name, model }, { noCohort: true });   // no cohort comes with a file, so nothing to compare on load
}

function register(app, pool, engine, { fail }) {
  const route = (method, path, fn, what, okStatus) => { if (!app[method]) return; app[method](path, async (req, res) => {
    try {
      const w = who(req), out = await fn({ pool, engine, owner: w.owner, by: w.by }, req);
      res.set('Cache-Control', 'no-store');
      if (out && out.__file) { res.set('Content-Type', 'application/json; charset=utf-8'); res.set('Content-Disposition', 'attachment; filename="' + out.__file + '"'); return res.send(JSON.stringify(out.body, null, 2)); }
      res.status(okStatus || 200).json({ success: true, ...out });
    } catch (err) {
      if (err && [400, 404, 409].includes(err.status)) return res.status(err.status).json({ success: false, error: err.message, errors: err.errors });
      fail(res, what, err);
    }
  }); };
  route('get', '/api/pbuilder/queries', d => listQueries(d), 'Pattern Builder saved queries');
  route('post', '/api/pbuilder/queries/import', (d, req) => importQuery(d, req.body || {}), 'Pattern Builder import');
  route('post', '/api/pbuilder/queries', (d, req) => saveQuery(d, req.body || {}), 'Pattern Builder save');
  route('get', '/api/pbuilder/queries/:id/export', async (d, req) => { const body = await exportQuery(d, req.params.id); return { __file: fileName(body.name), body }; }, 'Pattern Builder export');
  route('get', '/api/pbuilder/queries/:id', (d, req) => loadQuery(d, req.params.id), 'Pattern Builder load');
  route('delete', '/api/pbuilder/queries/:id', (d, req) => deleteQuery(d, req.params.id), 'Pattern Builder delete');
}
const fileName = name => (String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'query') + '.pattern-query.json';

function selftest() {
  const assert = require('assert');
  const good = { version: 1, mode: 'v2', enrich: [], output: 'patients', root: { id: 'root', op: 'and', children: [{ id: 'n1', block: 'demographic', sex: 'female' }] } };
  const m = checkModel(Object.assign({}, good, { cohortId: 5 }));
  assert.ok(!('cohortId' in m) && m.mode === 'v2' && m.root.children.length === 1, 'cohort id is not stored');
  assert.throws(() => checkModel({ mode: 'v9', root: null }), e => e.status === 400);
  assert.throws(() => checkModel('x'), e => e.status === 400);
  assert.strictEqual(cleanName('  HF\u0000 plan '), 'HF  plan'); assert.throws(() => cleanName('  '), e => e.status === 400); assert.throws(() => cleanName('x'.repeat(201)), e => e.status === 400);
  assert.deepStrictEqual(who({}), { owner: 'local', by: null }); assert.deepStrictEqual(who({ user: { id: 4, email: 'a@b' } }), { owner: '4', by: 'a@b' });
  const d1 = '2026-12-10T00:00:00Z', row = { cohort_id: 1, cohort_stamp: d1 };
  assert.strictEqual(cohortChange({ cohort_id: null }, null, null).changed, false);
  assert.match(cohortChange(row, null, { id: 1, name: 'A' }).reason, /no longer exists/);
  assert.match(cohortChange(row, { id: 1, name: 'A', updated_at: d1 }, null).reason, /no cohort is selected/);
  assert.match(cohortChange(row, { id: 1, name: 'A', updated_at: d1 }, { id: 2, name: 'B' }).reason, /selected cohort is "B"/);
  assert.match(cohortChange(row, { id: 1, name: 'A', updated_at: '2026-12-11T00:00:00Z' }, { id: 1, name: 'A' }).reason, /changed after/);
  assert.strictEqual(cohortChange(row, { id: 1, name: 'A', updated_at: new Date(d1) }, { id: 1, name: 'A' }).changed, false, 'same time, Date or text');
  assert.strictEqual(fileName('HF: 30-day plan!'), 'hf-30-day-plan.pattern-query.json');
  console.log('pattern-saved selftest OK');
}

module.exports = register;
Object.assign(module.exports, { saveQuery, listQueries, loadQuery, deleteQuery, exportQuery, importQuery, cohortChange, checkModel, cleanName, ensureTable, KIND, MAX_PER_PERSON });
if (require.main === module && process.argv.includes('--selftest')) selftest();
