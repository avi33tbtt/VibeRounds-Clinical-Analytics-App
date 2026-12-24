const test = require('node:test');
const assert = require('assert');
const { LOINC_RANGE } = require('./disease-module');

test('the diabetes form labs have their typo-guard ranges', () => {
  assert.deepStrictEqual(['1558-6', '29463-7', '8302-2', '39156-5'].map(c => LOINC_RANGE[c]),
    [[20, 1000, 'mg/dL'], [1, 400, 'kg'], [30, 250, 'cm'], [8, 100, 'kg/m2']]);
});
