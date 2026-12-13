/*
 * event-custom-sql-check.js - OPTIONAL real-Postgres check of "your own event / outcome" in Kaplan-Meier, PICO / PECO and Equity check (tracker task U6). Not part of `npm test`.
 *   npm install --no-save @electric-sql/pglite
 *   node event-custom-sql-check.js
 * Plants small cohorts with hand-computed answers: KM with a diagnosis event (a death before the event censors), PICO with a procedure or diagnosis outcome
 * (PICO dx must equal PECO dx), Equity with a diagnosis event (all time and last 12 months). Unknown codes say so and never fall back. Synthetic data only.
 */
'use strict';
process.env.PATHWAY_MIN_CELL = '1';
const assert = require('assert');
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('event-custom-sql-check.js skipped: run  npm install --no-save @electric-sql/pglite'); process.exit(0); }
const { Q, CATALOG } = require('./analytics'), T = require('./knowledge').terminology;
const DM = T.CONDITIONS.diabetes.code, EVX = '111111', PX = '222222', DRUG = '861007';
const view = `WITH p AS (SELECT patient_id, gender, birth_date, pj FROM t_p),
  dx AS (SELECT patient_id, code, 'x'::text AS code_system, onset_date, j FROM t_dx),
  pr AS (SELECT patient_id, code, performed_date, j FROM t_pr),
  rx AS (SELECT patient_id, code, prescribed_date, j FROM t_rx),
  ref AS (SELECT DATE '2025-01-01' AS d)`;
const add = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nums = rows => rows.map(r => [r.arm[0], r.n, r.events, r.risk_pct]);   // PICO and PECO word the arm label differently
(async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE t_p (patient_id text, gender text, birth_date date, pj jsonb); CREATE TABLE t_dx (patient_id text, code text, onset_date date, j jsonb);
    CREATE TABLE t_pr (patient_id text, code text, performed_date timestamp, j jsonb); CREATE TABLE t_rx (patient_id text, code text, prescribed_date timestamp, j jsonb);`);
  const P = (id, sex, dead) => db.query(`INSERT INTO t_p VALUES ($1,$2,'1970-01-01',$3)`, [id, sex, JSON.stringify(dead ? { deceasedDateTime: dead } : {})]);
  const DX = (id, code, d) => db.query(`INSERT INTO t_dx VALUES ($1,$2,$3,'{}')`, [id, code, d]);
  const PR = (id, code, d) => db.query(`INSERT INTO t_pr VALUES ($1,$2,$3,'{}')`, [id, code, d]);
  const RX = (id, code, d) => db.query(`INSERT INTO t_rx VALUES ($1,$2,$3,'{}')`, [id, code, d]);
  const run = async (id, fn, args) => { const out = {}; for (const s of CATALOG.find(x => x.id === id)[fn](args, { with: view })) { const q = new Q(); const r = await db.query(s.sql(q), q.params); out[s.name] = r.rows; } return out; };

  // ---- Kaplan-Meier: index 2020-01-01; k1,k2 event at +100 and +50; k3 died at +30 before any event (censored); k4 event at +10 after death? no: k4 nothing; k5 event on the index date (not after: ignored)
  const O = '2020-01-01';
  for (const [id, ev, dead] of [['k1', 100], ['k2', 50], ['k3', 200, add(O, 30)], ['k4', null], ['k5', 0]]) { await P(id, 'female', dead); await DX(id, DM, O); if (ev !== null) await DX(id, EVX, add(O, ev)); }
  const km = await run('kaplan_meier', 'v4', { concept: 'diabetes', event: 'code', evcodes: EVX, maxDays: 365, bucket: 30 });
  assert.strictEqual(km.event_check[0].records, 4); assert.strictEqual(km.event_check[0].note, '');
  const sc = km.scope[0]; assert.strictEqual(sc.in_analysis, 5); assert.strictEqual(sc.events, 2, 'k1 and k2; k3 died first; k5 same day does not count'); assert.strictEqual(sc.censored, 3);
  assert.strictEqual(km.summary[0].survival_pct_90d, 75, 'k3 is censored at day 30 (death), so 4 are at risk when k2 has the event at day 50: 1 - 1/4');
  const km2 = await run('kaplan_meier', 'v4', { concept: 'diabetes', event: 'code', evitem: `pr|${PX}`, maxDays: 365 });   // procedure kind from the picked item
  assert.strictEqual(km2.scope[0].events, 0); assert.strictEqual(km2.event_check[0].note, 'No results for this code');
  const km3 = await run('kaplan_meier', 'v4', { concept: 'diabetes', event: 'code', evitem: `dx|${EVX}`, maxDays: 365 }); assert.strictEqual(km3.scope[0].events, 2, 'picked from the data = typed');
  assert.ok((await run('kaplan_meier', 'v4', { concept: 'diabetes', event: 'death', maxDays: 365 })).scope, 'built-in death still works');
  for (const bad of [{ event: 'code' }, { event: 'code', evcodes: "1'; --" }, { event: 'code', evcodes: '1', evkind: 'zz' }]) assert.throws(() => CATALOG.find(x => x.id === 'kaplan_meier').v4({ concept: 'diabetes', ...bad }, { with: view }), e => /event|code|Choose/i.test(e.message), JSON.stringify(bad));

  // ---- PICO: 8 patients with diabetes at 2020-01-01. Intervention drug in days 0-90 for i1..i4; none for c1..c4.
  const ids = ['i1', 'i2', 'i3', 'i4', 'c1', 'c2', 'c3', 'c4']; await db.exec(`DELETE FROM t_p; DELETE FROM t_dx`);
  for (const id of ids) { await P(id, 'male'); await DX(id, DM, '2021-01-01'); if (id[0] === 'i') await RX(id, DRUG, '2021-01-20'); }
  const idx = '2021-01-01';
  await PR('i1', PX, add(idx, 200)); await PR('i2', PX, add(idx, 200)); await PR('i4', PX, add(idx, 30)); await PR('c1', PX, add(idx, 200));   // i4 had it early: removed from arm I
  await DX('i1', EVX, add(idx, 200)); await DX('i3', EVX, add(idx, 200)); await DX('c2', EVX, add(idx, 200));
  const pico = CATALOG.find(x => x.id === 'pico_study');
  const base = { concept: 'diabetes', iv: DRUG, days: 365 };
  const pp = await run('pico_study', 'v4', { ...base, outcome: 'pr', ocode: PX });
  assert.strictEqual(pp.event_check[0].records, 4);
  const cnt = Object.fromEntries(pp.counts.map(r => [r.arm[0], r])); assert.strictEqual(cnt.I.n, 3); assert.strictEqual(cnt.I.events, 2); assert.strictEqual(cnt.C.n, 4); assert.strictEqual(cnt.C.events, 1);
  assert.strictEqual(pp.effect[0].exposed_events, 2);
  const pitem = await run('pico_study', 'v4', { ...base, outcome: 'pr', oitem: `pr|${PX}` }); assert.deepStrictEqual(pitem.counts, pp.counts, 'picked = typed');
  const pdx = await run('pico_study', 'v4', { ...base, outcome: 'dx', ocode: EVX }), edx = await run('peco_study', 'v4', { ...base, etype: 'drug', outcome: 'dx', ocode: EVX });
  assert.deepStrictEqual(nums(pdx.counts), nums(edx.counts), 'PICO dx outcome = PECO dx outcome'); assert.strictEqual(pdx.counts.find(r => r.arm[0] === 'I').events, 2);
  const pecoPr = await run('peco_study', 'v4', { ...base, etype: 'drug', outcome: 'pr', oitem: `pr|${PX}` }); assert.deepStrictEqual(nums(pecoPr.counts), nums(pp.counts), 'PECO procedure outcome picked from the data');
  const un = await run('pico_study', 'v4', { ...base, outcome: 'pr', ocode: '0000' }); assert.strictEqual(un.event_check[0].note, 'No results for this code'); assert.strictEqual(un.counts.find(r => r.arm[0] === 'I').events, 0);
  assert.throws(() => pico.v4({ ...base, outcome: 'pr' }, { with: view }), e => /Choose the outcome/.test(e.message), 'no silent default for PICO');
  assert.throws(() => pico.v4({ ...base, outcome: 'dx', oitem: `pr|${PX}` }, { with: view }), e => e.status === 400, 'kind mismatch');
  assert.throws(() => pico.v4({ ...base, outcome: 'pr', ocode: "1'; --" }, { with: view }));
  assert.ok((CATALOG.find(x => x.id === 'peco_study').v4({ concept: 'diabetes' }, { with: view })).length >= 3, 'PECO defaults unchanged');

  // ---- Equity: by gender. 6 patients: f1,f2,f3 female, m1,m2,m3 male. Event dx EVX: f1 (2024-06-01), f2 (2022-01-01), m1 (2024-09-01).
  await db.exec(`DELETE FROM t_p; DELETE FROM t_dx; DELETE FROM t_pr`);
  for (const [id, sex] of [['f1', 'female'], ['f2', 'female'], ['f3', 'female'], ['m1', 'male'], ['m2', 'male'], ['m3', 'male']]) await P(id, sex);
  await DX('f1', EVX, '2024-06-01'); await DX('f2', EVX, '2022-01-01'); await DX('m1', EVX, '2024-09-01'); await PR('m3', PX, '2024-10-01');
  const eq3 = await run('equity_check', 'v3', { by: 'gender', event: 'custom', evcodes: EVX }), eq4 = await run('equity_check', 'v4', { by: 'gender', event: 'custom', evcodes: EVX });
  const g = (r, k) => r.disparity.find(x => x.group === k);
  assert.strictEqual(g(eq3, 'female').with_event, 2); assert.strictEqual(g(eq3, 'male').with_event, 1); assert.strictEqual(g(eq4, 'female').with_event, 1, 'last 12 months only'); assert.strictEqual(g(eq4, 'male').with_event, 1);
  assert.strictEqual(eq3.event_check[0].records, 3);
  const ep = await run('equity_check', 'v3', { by: 'gender', event: 'custom', evitem: `pr|${PX}` }); assert.strictEqual(g(ep, 'male').with_event, 1); assert.strictEqual(g(ep, 'female').with_event, 0);
  const eu = await run('equity_check', 'v3', { by: 'gender', event: 'custom', evcodes: '0000' }); assert.strictEqual(eu.event_check[0].note, 'No results for this code'); assert.strictEqual(g(eu, 'male').with_event, 0);
  assert.throws(() => CATALOG.find(x => x.id === 'equity_check').v3({ event: 'custom' }, { with: view }), e => e.status === 400);
  // built-in unchanged
  assert.deepStrictEqual(CATALOG.find(x => x.id === 'equity_check').v3({ by: 'gender', event: 'ed' }, { with: view }).map(s => s.name), ['disparity']);
  // drill-down for a custom event binds its own parameters
  const dq = new Q(), dsec = CATALOG.find(x => x.id === 'equity_check').v3({ by: 'gender', event: 'custom', evcodes: EVX }, { with: view }).find(s => s.name === 'disparity'); const dsql = dsec.drill.sql(dq); assert.ok(!dsql.includes(EVX)); await db.query(dsql, dq.params);
  console.log('event-custom-sql-check OK'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
