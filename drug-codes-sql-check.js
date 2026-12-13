/*
 * drug-codes-sql-check.js - OPTIONAL real-Postgres check of the custom-drug choices (tracker task U2). Not part of `npm test`.
 *   npm install --no-save @electric-sql/pglite
 *   node drug-codes-sql-check.js
 * Plants 12 patients with diabetes and known metformin / second-drug fills, then checks that the "your RxNorm codes" form
 * gives the same numbers as the built-in drug list for treatment_patterns, medication_sequence and medication_adherence,
 * and that an unknown code says "No results for this code" instead of falling back. Synthetic data only.
 */
'use strict';
process.env.PATHWAY_MIN_CELL = '1';
const assert = require('assert');
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('drug-codes-sql-check.js skipped: run  npm install --no-save @electric-sql/pglite'); process.exit(0); }
const A = require('./analytics'), { Q, CATALOG } = A, T = require('./knowledge').terminology;
const AS_OF = '2025-01-01', DM = T.CONDITIONS.diabetes.code;
const fl = T.TREATMENT_MAP.diabetes, M1 = T.MEDICATIONS[fl[0]], M2 = T.MEDICATIONS[fl[1]];
const view = `WITH p AS (SELECT patient_id, gender, birth_date, '{}'::jsonb AS pj FROM t_p),
  dx AS (SELECT patient_id, code, 'x'::text AS code_system, onset_date, j FROM t_dx),
  rx AS (SELECT patient_id, code, prescribed_date, j FROM t_rx),
  ref AS (SELECT DATE '${AS_OF}' AS d)`;
(async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE t_p (patient_id text, gender text, birth_date date); CREATE TABLE t_dx (patient_id text, code text, onset_date date, j jsonb); CREATE TABLE t_rx (patient_id text, code text, prescribed_date date, j jsonb);`);
  // p1..p12 have diabetes (onset 2024-01-01). p1..p10 get drug 1 every 30 days from 2024-02-01 (p9, p10 stop after two fills); p1..p4 start drug 2 later; p5 starts it first.
  for (let i = 1; i <= 12; i++) { await db.query(`INSERT INTO t_p VALUES ($1,'female','1960-01-01')`, ['p' + i]); await db.query(`INSERT INTO t_dx VALUES ($1,$2,'2024-01-01','{}')`, ['p' + i, DM]); }
  const rx = (p, code, d) => db.query(`INSERT INTO t_rx VALUES ($1,$2,$3,$4)`, [p, code, d, JSON.stringify({ id: p + d })]);
  for (let i = 1; i <= 10; i++) for (let k = 0; k < (i >= 9 ? 2 : 11); k++) await rx('p' + i, M1.code, new Date(Date.UTC(2024, 1, 1 + 30 * k)).toISOString().slice(0, 10));
  for (const [p, d] of [['p1', '2024-06-01'], ['p2', '2024-07-01'], ['p3', '2024-07-01'], ['p4', '2024-09-01'], ['p5', '2024-01-15']]) await rx(p, M2.code, d);
  const run = async (id, mode, args) => {
    const a = CATALOG.find(x => x.id === id), out = {};
    for (const s of a[{ v2: 'v3', v3: 'v3', v4: 'v4' }[mode]](args, { with: view })) { const q = new Q(); out[s.name] = (await db.query(s.sql(q), q.params)).rows; }
    return out;
  };
  const num = (rows, f) => rows.map(r => f.map(k => r[k]));

  // treatment_patterns: built-in list of diabetes first-line drugs vs the same codes typed
  const codes = fl.map(k => T.MEDICATIONS[k].code);
  for (const mode of ['v3', 'v4']) {
    const b = await run('treatment_patterns', mode, { concept: 'diabetes' }), c = await run('treatment_patterns', mode, { concept: 'diabetes', drugcodes: codes.join(', ') });
    if (mode === 'v3') { const key = r => r.drug === 'ANY first-line drug' ? 'ANY' : r.drug.replace(/^RxNorm /, ''); const norm = rows => rows.map(r => [r.drug === 'ANY first-line drug' ? 'ANY' : (codes.find(x => r.drug.includes(x)) || T.MEDICATIONS[fl.find(k => T.MEDICATIONS[k].display === r.drug)].code), r.patients_on_drug, r.patients_with_condition]).filter(r => r[1] > 0).sort();
      assert.ok(norm(b.by_drug).length >= 2, 'built-in rows exist'); assert.deepStrictEqual(norm(c.by_drug), norm(b.by_drug), 'treatment_patterns v3 custom == built-in'); }
    else assert.deepStrictEqual(c.time_to_treatment, b.time_to_treatment, 'treatment_patterns v4 time_to_treatment custom == built-in');
    assert.strictEqual(c.check[0].records > 0, true);
  }
  // unknown drug code: says so, never falls back to the built-in list
  const unk = await run('treatment_patterns', 'v3', { concept: 'diabetes', drugcodes: '999999' });
  assert.strictEqual(unk.check[0].note, 'No results for this code'); assert.strictEqual(unk.by_drug.length, 0);
  // a data-picked drug works the same as typing it
  const pk = await run('treatment_patterns', 'v3', { concept: 'diabetes', rxdrug: M1.code });
  assert.strictEqual(pk.by_drug.find(r => r.drug.includes(M1.code)).patients_on_drug, 10);

  // medication_sequence: the built-in diabetes pair (drug 1 then drug 2) vs typed codes
  const sb = (await run('medication_sequence', 'v4', { concept: 'diabetes' })).sequence.find(r => r.earlier_line_drug === M1.display && r.later_line_drug === M2.display);
  const sc = (await run('medication_sequence', 'v4', { concept: 'diabetes', earlier: M1.code, later: M2.code })).sequence[0];
  assert.ok(sb, 'built-in pair row not found: the comparison would be empty');
  for (const k of ['patients_with_condition', 'on_earlier_line', 'on_later_line', 'later_started_after', 'started_same_day', 'later_started_first', 'pct_of_earlier_line_moving_on', 'median_gap_days'])
    assert.strictEqual(sc[k], sb[k], 'medication_sequence ' + k);
  assert.strictEqual(sc.patients_with_condition, 12); assert.strictEqual(sc.on_earlier_line, 10); assert.strictEqual(sc.on_later_line, 5); assert.strictEqual(sc.later_started_first, 1); assert.strictEqual(sc.later_started_after, 4);
  const all = (await run('medication_sequence', 'v4', { earlier: M1.code, later: M2.code })).sequence[0];   // no condition = all patients in scope
  assert.strictEqual(all.condition, 'all patients in scope'); assert.strictEqual(all.patients_with_condition, 12);
  assert.throws(() => A.CATALOG.find(x => x.id === 'medication_sequence').v4({ earlier: M1.code }, { with: view }).forEach(s => s.sql(new Q())), e => e.status === 400);

  // medication_adherence: built-in drug vs its code typed
  const ab = await run('medication_adherence', 'v4', { drug: fl[0], supply: 30 }), ac = await run('medication_adherence', 'v4', { supply: 30, drugcodes: M1.code });
  for (const s of ['scope', 'summary', 'bands', 'persistence']) assert.deepStrictEqual(ac[s], ab[s], 'adherence ' + s);
  assert.strictEqual(ac.scope[0].patients_on_drug, 10);
  const au = await run('medication_adherence', 'v4', { supply: 30, drugcodes: '999999' });
  assert.strictEqual(au.check[0].note, 'No results for this code'); assert.strictEqual(au.scope[0].patients_on_drug, 0);
  console.log('drug-codes-sql-check OK');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
