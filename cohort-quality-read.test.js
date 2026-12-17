// S34.33a: the Cohort raw-record reader for Data Quality. PROTOTYPE. Synthetic data only. Not for clinical use.
'use strict';
const test = require('node:test');

test('cohort-quality-read self-test', () => require('./cohort-quality-read').selftest());
