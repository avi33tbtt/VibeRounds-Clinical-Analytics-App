/*
 * polypharmacy-pair-sql-check.js - OPTIONAL real-Postgres check of "your own pair" in Polypharmacy (tracker task U7). Not part of `npm test`.
 *   npm install --no-save @electric-sql/pglite
 *   node polypharmacy-pair-sql-check.js
 * Plants patients on a built-in risky pair (ever and within 90 days, or further apart), checks that the custom pair built from that pair's own codes gives the
 * built-in numbers (V2 and V4), that built-in sections are unchanged, that multi-code sides, small counts, unknown codes and bad input behave. Synthetic data only.
 */
'use strict';
process.env.PATHWAY_MIN_CELL = '1';
const assert = require('assert');
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('polypharmacy-pair-sql-check.js skipped: run  npm install --no-save @electric-sql/pglite'); process.exit(0); }
const A = require('./analytics'), { Q, CATALOG } = A, T = require('./knowledge').terminology;
const rp = A.riskyList([])[0], CA = rp.a, CB = rp.b, EXTRA = '999888';
const view = `WITH p AS (SELECT patient_id FROM t_p), rx AS (SELECT patient_id, code, prescribed_date, j FROM t_rx), ref AS (SELECT DATE '2025-01-01' AS d)`;
(async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE t_p (patient_id text); CREATE TABLE t_rx (patient_id text, code text, prescribed_date timestamp, j jsonb);`);
  const RX = (id, code, d) => db.query(`INSERT INTO t_rx VALUES ($1,$2,$3,'{}')`, [id, code, d]);
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) await db.query(`INSERT INTO t_p VALUES ($1)`, [id]);
  await RX('a', CA, '2024-01-01'); await RX('a', CB, '2024-02-01');   // within 90 days
  await RX('b', CA, '2024-01-01'); await RX('b', CB, '2024-06-01');   // ever, not within 90
  await RX('c', CA, '2024-01-01');                                      // A only
  await RX('d', CB, '2024-03-01'); await RX('d', EXTRA, '2024-03-10'); await RX('d', CA, '2024-03-20');   // within 90, A via a second code on side B? no: d has A and B
  await RX('e', EXTRA, '2024-01-01'); await RX('e', CB, '2024-01-15');   // EXTRA acts as another A code
  const poly = CATALOG.find(x => x.id === 'polypharmacy');
  const run = async (fn, args) => { const out = {}; for (const s of poly[fn](args, { with: view })) { const q = new Q(); out[s.name] = (await db.query(s.sql(q), q.params)).rows; } return out; };
  const b3 = await run('v3', {}), b4 = await run('v4', {});
  const row = (r) => r.risky_pairs.find(x => x.note === rp.note);
  assert.ok(row(b3) && row(b4), 'built-in pair found'); assert.deepStrictEqual(Object.keys(b3), ['distribution', 'summary', 'risky_pairs']); assert.deepStrictEqual(Object.keys(b4), ['summary', 'risky_pairs']);
  const c3 = await run('v3', { pairA: CA, pairBcodes: CB }), c4 = await run('v4', { pairAcodes: CA, pairB: CB });
  assert.deepStrictEqual(c3.risky_pairs, b3.risky_pairs, 'built-in V2 section unchanged'); assert.deepStrictEqual(c4.risky_pairs, b4.risky_pairs, 'built-in V4 section unchanged');
  assert.strictEqual(c3.pair[0].patients_on_both_ever, row(b3).patients); assert.strictEqual(c4.pair[0].patients_within_90_days, row(b4).patients);
  assert.ok(row(b3).patients >= 3 && row(b4).patients >= 2 && row(b3).patients > row(b4).patients, 'the comparison is not empty and ever > within 90 days');
  assert.strictEqual(c3.pair_check[0].note, '');
  // two codes on side A
  const m = await run('v3', { pairAcodes: `${CA},${EXTRA}`, pairBcodes: CB }); assert.strictEqual(m.pair[0].patients_on_both_ever, row(b3).patients + 1, 'e joins through the second A code');
  // typed wins over picked
  assert.strictEqual((await run('v3', { pairA: EXTRA, pairAcodes: CA, pairB: CB })).pair[0].patients_on_both_ever, row(b3).patients);
  // unknown codes: say so
  const ua = await run('v3', { pairAcodes: '0000', pairBcodes: CB }); assert.strictEqual(ua.pair_check[0].note, 'No results for drug A code'); assert.strictEqual(ua.pair[0].patients_on_both_ever, 0);
  const ub = await run('v4', { pairAcodes: CA, pairBcodes: '0000' }); assert.strictEqual(ub.pair_check[0].note, 'No results for drug B code');
  assert.strictEqual((await run('v3', { pairAcodes: '1', pairBcodes: '2' })).pair_check[0].note, 'No results for drug A code; No results for drug B code');
  // bad input
  for (const bad of [{ pairAcodes: CA }, { pairBcodes: CB }, { pairAcodes: CA, pairBcodes: CA }, { pairAcodes: "1'; --", pairBcodes: '2' }, { pairAcodes: 'a b', pairBcodes: '2' }]) assert.throws(() => poly.v3(bad, { with: view }), e => e.status === 400, JSON.stringify(bad));
  assert.throws(() => poly.v1({ pairAcodes: CA, pairBcodes: CB }, { with: view }), e => e.status === 400);
  assert.doesNotThrow(() => poly.v1({}, { with: view }));
  console.log('polypharmacy-pair-sql-check OK'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
