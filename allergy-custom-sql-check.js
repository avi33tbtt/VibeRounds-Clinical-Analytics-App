/*
 * allergy-custom-sql-check.js - OPTIONAL real-Postgres check of "Your own allergen and drugs" in Allergy profile (tracker task U5). Not part of `npm test`.
 *   npm install --no-save @electric-sql/pglite
 *   node allergy-custom-sql-check.js
 * Plants patients with penicillin and peanut allergies and amoxicillin / other prescriptions (before and after the allergy was recorded), checks that
 * the custom form with the built-in penicillin and amoxicillin codes gives the built-in numbers (V2 and V4), that another allergen / drug pair works,
 * that built-in sections are unchanged, that unknown codes say so and never fall back, and that bad input is refused. Synthetic data only.
 */
'use strict';
process.env.PATHWAY_MIN_CELL = '1';
const assert = require('assert');
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('allergy-custom-sql-check.js skipped: run  npm install --no-save @electric-sql/pglite'); process.exit(0); }
const { Q, CATALOG } = require('./analytics'), T = require('./knowledge').terminology;
const PEN = T.ALLERGENS.penicillin.code, PEA = T.ALLERGENS.peanut.code, AMOX = T.MEDICATIONS.amoxicillin.code, OTHER = '999001';
const view = `WITH p AS (SELECT patient_id FROM t_p),
  al AS (SELECT patient_id, substance, severity, reaction, j FROM t_al),
  rx AS (SELECT patient_id, code, prescribed_date, j FROM t_rx)`;
(async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE t_p (patient_id text); CREATE TABLE t_al (patient_id text, substance text, severity text, reaction text, j jsonb);
    CREATE TABLE t_rx (patient_id text, code text, prescribed_date timestamp, j jsonb);`);
  const al = (id, code, name, rec) => db.query(`INSERT INTO t_al VALUES ($1,$2,'mild','rash',$3)`, [id, name, JSON.stringify({ code: { coding: [{ code }] }, recordedDate: rec })]);
  const rx = (id, code, d) => db.query(`INSERT INTO t_rx VALUES ($1,$2,$3,'{}')`, [id, code, d]);
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) await db.query(`INSERT INTO t_p VALUES ($1)`, [id]);
  await al('a', PEN, 'Penicillin', '2022-01-01'); await rx('a', AMOX, '2023-01-01');          // conflict (after)
  await al('b', PEN, 'Penicillin', '2022-01-01'); await rx('b', AMOX, '2021-01-01');          // ever, but before the allergy: not a true conflict
  await al('c', PEN, 'Penicillin', '2022-01-01');                                              // allergic, no drug
  await al('d', PEA, 'Peanut', '2022-01-01'); await rx('d', OTHER, '2023-01-01');              // other pair: conflict
  await al('e', PEA, 'Peanut', '2022-01-01'); await rx('e', OTHER, '2020-01-01');              // before
  await rx('f', AMOX, '2023-01-01');                                                           // no allergy
  const ap = CATALOG.find(x => x.id === 'allergy_profile');
  const run = async (fn, args) => { const out = {}; for (const s of ap[fn](args, { with: view })) { const q = new Q(); out[s.name] = (await db.query(s.sql(q), q.params)).rows; } return out; };
  const b3 = await run('v3', {}), b4 = await run('v4', {});
  assert.deepStrictEqual(Object.keys(b3), ['allergens', 'reactions', 'conflicts']); assert.deepStrictEqual(Object.keys(b4), ['by_year', 'conflicts']);
  assert.strictEqual(b3.conflicts[0].penicillin_allergic_patients, 3); assert.strictEqual(b3.conflicts[0].also_on_amoxicillin, 2); assert.strictEqual(b4.conflicts[0].true_conflicts, 1);
  const c3 = await run('v3', { alitem: PEN, aldrugs: AMOX }), c4 = await run('v4', { alcodes: PEN, aldrugs: AMOX });
  assert.deepStrictEqual(c3.conflicts, b3.conflicts, 'built-in V2 section unchanged'); assert.deepStrictEqual(c4.conflicts, b4.conflicts, 'built-in V4 section unchanged');
  assert.strictEqual(c3.custom[0].allergic_patients, b3.conflicts[0].penicillin_allergic_patients); assert.strictEqual(c3.custom[0].also_on_drug, b3.conflicts[0].also_on_amoxicillin);
  assert.strictEqual(c4.custom[0].allergic_patients, b4.conflicts[0].penicillin_allergic_patients); assert.strictEqual(c4.custom[0].true_conflicts, b4.conflicts[0].true_conflicts); assert.strictEqual(c4.custom[0].pct_conflict, b4.conflicts[0].pct_conflict);
  assert.strictEqual(c4.custom[0].ever_on_drug, 2); assert.strictEqual(c3.check[0].note, '');
  // another allergen and drug (two drug codes, one unused)
  const o3 = await run('v3', { alitem: PEA, aldrugs: `${OTHER},123` }), o4 = await run('v4', { alitem: PEA, aldrugs: OTHER });
  assert.strictEqual(o3.custom[0].allergic_patients, 2); assert.strictEqual(o3.custom[0].also_on_drug, 2); assert.strictEqual(o4.custom[0].true_conflicts, 1); assert.strictEqual(o4.custom[0].pct_conflict, 50);
  // typed wins over the picked one
  assert.strictEqual((await run('v3', { alitem: PEN, alcodes: PEA, aldrugs: OTHER })).custom[0].allergic_patients, 2);
  // unknown codes: say so, never fall back
  const ua = await run('v3', { alcodes: '0000', aldrugs: AMOX }); assert.strictEqual(ua.check[0].note, 'No results for this allergen code'); assert.strictEqual(ua.custom.length, 0);
  const ud = await run('v4', { alcodes: PEN, aldrugs: '0000' }); assert.strictEqual(ud.check[0].note, 'No results for this drug code'); assert.strictEqual(ud.custom[0].true_conflicts, 0);
  for (const bad of [{ alcodes: PEN }, { aldrugs: AMOX }, { alcodes: "1'; DROP", aldrugs: '1' }, { alcodes: PEN, aldrugs: 'a b' }]) assert.throws(() => ap.v3(bad, { with: view }), e => e.status === 400, JSON.stringify(bad));
  assert.throws(() => ap.v1({ alcodes: PEN, aldrugs: AMOX }, { with: view }), e => e.status === 400);
  console.log('allergy-custom-sql-check OK'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
