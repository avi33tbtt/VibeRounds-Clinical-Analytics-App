// Pattern Builder checks on a real SQL engine (PGlite = Postgres in memory; nothing to set up):
//   npm install --no-save @electric-sql/pglite && node pattern-builder-check.js
// P2: the dictionary status route reads the real table shapes and flags stale dictionaries correctly.
'use strict';
const assert = require('assert');
(async () => {
  let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('pattern-builder-check.js skipped: run  npm install --no-save @electric-sql/pglite'); return; }
  const db = new PGlite();
  const pool = { query: async (sql, p) => db.query(sql, p) };
  await db.exec(`
    CREATE TABLE cohorts (id serial PRIMARY KEY, name text, updated_at timestamptz DEFAULT now());
    CREATE TABLE snomed_isa (child_code text, parent_code text, source text);
    CREATE TABLE snomed_hier_meta (id int PRIMARY KEY, version bigint, updated_at timestamptz);
    CREATE TABLE snomed_dictionary_meta (domain TEXT PRIMARY KEY, scope TEXT, concepts INT, in_data INT, built_at TIMESTAMPTZ DEFAULT NOW(), hier_version BIGINT, scope_key TEXT);
    INSERT INTO cohorts (name, updated_at) VALUES ('HF', '2026-12-10T00:00:00Z');
    INSERT INTO snomed_hier_meta VALUES (1, 7, now());
    INSERT INTO snomed_isa VALUES ('a', 'b', 'demo');
    INSERT INTO snomed_dictionary_meta VALUES ('dx', 'batch a', 12, 5, '2026-12-11T00:00:00Z', 7, 'batch:a');`);
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  let scope = { cohort: { id: 1, name: 'HF' }, population: 'batch:a', patients: 3 };
  require('./pattern-builder')(app, pool, { resolveScope: async () => scope }, { fail: (res, w, e) => res.status(500).json({ error: e.message }) });
  const get = async () => { let o; await routes['/api/pbuilder/dictionary']({}, { set() {}, status() { return this; }, json(b) { o = b; return this; } }); return o; };
  let r = await get(); const dx = () => r.domains.find(d => d.key === 'dx');
  assert.ok(r.success && r.hasHierarchy && r.canBuild && r.build.batchId === 'a');
  assert.ok(dx().built && dx().concepts === 12 && dx().inData === 5 && !dx().stale, 'fresh dictionary is not stale');
  assert.ok(r.domains.filter(d => d.key !== 'dx').every(d => !d.built && !d.stale));
  await db.exec(`UPDATE cohorts SET updated_at = '2026-12-12T00:00:00Z'`);
  r = await get(); assert.strictEqual(dx().staleReason, 'the cohort changed after the build');
  await db.exec(`UPDATE snomed_dictionary_meta SET built_at = now()`);   // a refresh clears it
  r = await get(); assert.ok(!dx().stale, 'after a rebuild the stale flag is gone');
  await db.exec(`UPDATE snomed_hier_meta SET version = 8`);
  r = await get(); assert.strictEqual(dx().staleReason, 'the hierarchy changed after the build');
  await db.exec(`UPDATE snomed_hier_meta SET version = 7; DELETE FROM snomed_isa`);
  r = await get(); assert.ok(!r.hasHierarchy, 'no links loaded');
  scope = { cohort: { id: 1, name: 'HF' }, population: 'batch:b', patients: 3 };
  r = await get(); assert.strictEqual(dx().staleReason, 'built for another population');
  console.log('pattern-builder-check.js: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
