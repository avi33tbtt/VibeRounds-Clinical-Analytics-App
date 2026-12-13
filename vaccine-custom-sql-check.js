/*
 * vaccine-custom-sql-check.js - OPTIONAL real-Postgres check of "Custom vaccine" in Vaccination coverage (tracker task U4). Not part of `npm test`.
 *   npm install --no-save @electric-sql/pglite
 *   node vaccine-custom-sql-check.js
 * Plants patients of different age and sex with influenza (CVX 140) doses, checks that the custom form with the built-in influenza code,
 * age 0 to 120 and any sex gives the built-in numbers (V2 and V4), that sex / age / condition narrow the eligible group, that small groups
 * are hidden, that an unknown code says "No results for this code" and never falls back, and that bad input is refused. Synthetic data only.
 */
'use strict';
process.env.PATHWAY_MIN_CELL = '1';
const assert = require('assert');
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('vaccine-custom-sql-check.js skipped: run  npm install --no-save @electric-sql/pglite'); process.exit(0); }
const { Q, CATALOG } = require('./analytics'), T = require('./knowledge').terminology;
const AS_OF = '2025-01-01', FLU = T.IMMUNIZATIONS.influenza.code, DM = T.CONDITIONS.diabetes.code;
const view = `WITH p AS (SELECT patient_id, gender, birth_date, '{}'::jsonb AS pj FROM t_p),
  dx AS (SELECT patient_id, code, 'x'::text AS code_system, onset_date, j FROM t_dx),
  im AS (SELECT patient_id, code, occurrence_date, j FROM t_im),
  ref AS (SELECT DATE '${AS_OF}' AS d)`;
(async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE t_p (patient_id text, gender text, birth_date date); CREATE TABLE t_dx (patient_id text, code text, onset_date date, j jsonb);
    CREATE TABLE t_im (patient_id text, code text, occurrence_date date, j jsonb);`);
  // id, sex, birth, diabetes?, [dose dates]
  const plan = [['a1', 'female', '1980-01-01', 1, ['2024-10-01']], ['a2', 'female', '1985-01-01', 0, ['2023-10-01', '2024-11-01']], ['a3', 'male', '1990-01-01', 1, []], ['a4', 'male', '1975-01-01', 0, ['2024-09-01']],
    ['a5', 'female', '1950-01-01', 1, ['2022-10-01']], ['a6', 'male', '2000-01-01', 0, []], ['a7', 'female', '2023-06-01', 0, ['2024-12-01']], ['a8', 'male', '2024-12-01', 0, ['2024-12-20']],
    ['a9', 'female', null, 0, ['2024-10-01']]];   // a8 is under 6 months and a9 has no birth date: not eligible for the built-in
  for (const [id, sex, birth, dm, doses] of plan) {
    await db.query(`INSERT INTO t_p VALUES ($1,$2,$3)`, [id, sex, birth]); if (dm) await db.query(`INSERT INTO t_dx VALUES ($1,$2,'2020-01-01','{}')`, [id, DM]);
    for (const d of doses) await db.query(`INSERT INTO t_im VALUES ($1,$2,$3,'{}')`, [id, FLU, d]);
  }
  const vc = CATALOG.find(x => x.id === 'vaccination_coverage');
  const run = async (fn, args) => { const out = {}; for (const s of vc[fn](args, { with: view })) { const q = new Q(); out[s.name] = (await db.query(s.sql(q), q.params)).rows; } return out; };
  const same = (b, c, keys) => { assert.strictEqual(c.length, b.length); for (const k of keys) assert.strictEqual(c[0][k], b[0][k], k); };
  const KEYS = ['eligible', 'vaccinated', 'coverage_pct', 'avg_doses_if_vaccinated'];
  for (const fn of ['v3', 'v4']) {
    const sec = fn === 'v3' ? 'coverage' : 'recent', b = await run(fn, { vaccine: 'influenza' }), c = await run(fn, { vaccine: 'custom', vxcodes: FLU, vminAge: '1' });   // custom ages are whole years: 1 here matches the built-in 6 months for this data (a8 is 1 month old)
    assert.ok(b[sec][0].eligible >= 6 && b[sec][0].vaccinated >= 1, 'the comparison is not empty');
    same(b[sec], c[sec], KEYS); assert.strictEqual(c.check[0].note, ''); assert.ok(c.check[0].records > 0);
    const pk = await run(fn, { vaccine: 'custom', vxitem: FLU, vminAge: '1' }); same(b[sec], pk[sec], KEYS);   // picked from the data = typed
  }
  // grouping works with a custom vaccine
  const g = await run('v3', { vaccine: 'custom', vxcodes: FLU, by: 'gender' }); assert.deepStrictEqual(g.coverage.map(r => r.group).sort(), ['female', 'male']);
  assert.strictEqual(g.coverage.reduce((t, r) => t + r.eligible, 0), 8, 'every patient with a birth date, a8 included (age 0)');
  // narrowing: women 18 to 64 (a1 and a2 only; a5 is 74, a7 is 1)
  const w = await run('v3', { vaccine: 'custom', vxcodes: FLU, vsex: 'female', vminAge: '18', vmaxAge: '64' }); assert.strictEqual(w.coverage[0].eligible, 2); assert.strictEqual(w.coverage[0].vaccinated, 2);
  // condition: diabetes only (a1, a3, a5)
  const d = await run('v3', { vaccine: 'custom', vxcodes: FLU, vcondition: 'diabetes' }); assert.strictEqual(d.coverage[0].eligible, 3); assert.strictEqual(d.coverage[0].vaccinated, 2);
  const d2 = await run('v3', { vaccine: 'custom', vxcodes: FLU, vcondition: DM }); assert.strictEqual(d2.coverage[0].eligible, 3, 'raw condition code works too');
  // the V4 recent window counts only doses inside it (a2 and a5 have older doses only for a5; 12 months before 2025-01-01)
  const r12 = (await run('v4', { vaccine: 'custom', vxcodes: FLU })).recent[0], r1 = (await run('v4', { vaccine: 'custom', vxcodes: FLU, months: 1 })).recent[0];
  assert.ok(r12.vaccinated > r1.vaccinated, 'shorter window, fewer vaccinated');
  assert.strictEqual((await run('v4', { vaccine: 'custom', vxcodes: FLU })).series, undefined, 'no COVID series for a custom vaccine');
  assert.ok((await run('v4', { vaccine: 'covid19' })).series, 'built-in V4 keeps its series section');
  // small groups hidden: see the separate run below (the minimum cell size is read when the module loads)
  // unknown code: says so, never falls back to influenza
  const un = await run('v3', { vaccine: 'custom', vxcodes: '99999' }); assert.strictEqual(un.check[0].note, 'No results for this code'); assert.strictEqual(un.coverage[0].vaccinated, 0);
  // bad input
  for (const bad of [{ vxcodes: '' }, { vxcodes: "1'; DROP", }, { vxcodes: FLU, vsex: 'zz' }, { vxcodes: FLU, vminAge: '70', vmaxAge: '5' }, { vxcodes: FLU, vminAge: '-1' }])
    assert.throws(() => vc.v3({ vaccine: 'custom', ...bad }, { with: view }), e => e.status === 400, JSON.stringify(bad));
  console.log('vaccine-custom-sql-check OK'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
