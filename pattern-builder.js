// Pattern Builder, server side (task P1: the "Selected cohort" context route).
// GET /api/pbuilder/context  ->  the active cohort (id, name, population, patient count, last updated), found the same way as
// analytics.js resolveScope (engine.resolveScope). No cohort active is not an error: { cohort: null, patients: <all in scope> }.
// Later tasks add routes here (dictionary, blocks, run). Self-test, no database:  node pattern-builder.js --selftest
'use strict';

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

function register(app, pool, engine, { fail }) {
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
}

module.exports = register;
module.exports.contextShape = contextShape;

module.exports.selftest = async () => {
  const assert = require('assert');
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
  console.log('pattern-builder.js self-test: all checks passed');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest().catch(e => { console.error(e); process.exit(1); });
