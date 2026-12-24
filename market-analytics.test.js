'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { records } = require('./market-analytics');

test('lists published cohort analytics only, with their module and parts', () => {
  const rec = { format: 'vcei-analytic/1', id: 'bp-control', scope: 'cohort', title: 'BP control rate', requires: 'htn', runsAs: ['control'] };
  const mp = { readJson: () => rec, fhirFiles: () => [{ path: 'fhir/analytics/cohort-bp-control.json', role: 'analytic' }, { path: 'fhir/analytics/case-x.json', role: 'analytic' }] };
  assert.deepStrictEqual(records(mp).map(r => [r.id, r.module, r.only]), [['analytic:bp-control', 'htn', ['control']]]);
});
