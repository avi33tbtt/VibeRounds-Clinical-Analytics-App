// Patient explorer: resolved date for conditions and end date for medications, on a real SQL engine (PGlite).
//   npm install --no-save @electric-sql/pglite && node explorer-resolved-check.js
'use strict';
const assert = require('assert');
(async () => {
  let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('explorer-resolved-check.js skipped: run  npm install --no-save @electric-sql/pglite'); return; }
  const { RESOLVED_DX, ENDED_RX } = require('./evidence').patientExplorer.pure;
  const db = new PGlite();
  await db.exec(`CREATE TABLE dx (id int, j jsonb); CREATE TABLE rx (id int, j jsonb);
    INSERT INTO dx VALUES (1,'{"abatementDateTime":"2023-04-01T10:00:00Z"}'),(2,'{"abatementDate":"2021-06"}'),(3,'{"abatementPeriod":{"start":"2020-01-01","end":"2020-02-15"}}'),
      (4,'{"abatementString":"after a few weeks"}'),(5,'{"abatementDateTime":"soon"}'),(6,'{}'),(7,'{"abatementDateTime":""}');
    INSERT INTO rx VALUES (1,'{"dispenseRequest":{"validityPeriod":{"end":"2024-05-01"}}}'),(2,'{"dosageInstruction":[{"timing":{"repeat":{"boundsPeriod":{"end":"2022-03-09T00:00:00Z"}}}}]}'),(3,'{}');`);
  const col = async (t, e) => (await db.query(`SELECT ${e} AS d FROM ${t} ORDER BY id`)).rows.map(r => r.d);
  assert.deepStrictEqual(await col('dx', RESOLVED_DX), ['2023-04-01', '2021-06', '2020-02-15', null, null, null, null], 'resolved date: date-time, partial date, period end; free text and junk are never shown as a date');
  assert.deepStrictEqual(await col('rx', ENDED_RX), ['2024-05-01', '2022-03-09', null], 'medication end date: dosage bounds, then dispense validity');
  console.log('explorer-resolved-check.js: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
