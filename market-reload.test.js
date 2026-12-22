'use strict';
// L1: a module switched off leaves the analytics list without a restart, and comes back when switched on. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'market-reload-'));
process.env.MARKET_DATA_DIR = data;
const A = require('./market-active');
const M = require('./market-install');
const DM = require('./disease-module');

test('off removes the disease analytics, on brings them back, the rest of the list stays', () => {
  A.ensureDefaults(process.env, DM.DIR || path.join(__dirname, 'disease-modules'));
  const { CATALOG } = require('./analytics');
  const ids = () => CATALOG.map(a => a.id);
  const before = ids();
  assert.ok(before.some(i => i.startsWith('ckd_')));
  const { file } = A.paths(process.env);
  const set = on => { M.saveInstalled(file, M.setOn(M.loadInstalled(file), { kind: 'module', id: 'ckd' }, on, { by: 'test', at: new Date().toISOString() })); DM.reload(); };
  set(false);
  assert.ok(!ids().some(i => i.startsWith('ckd_')), 'ckd analytics are gone');
  assert.ok(!DM.loadProfiles().has('ckd'), 'the profile is gone');
  assert.deepStrictEqual(ids(), before.filter(i => !i.startsWith('ckd_')), 'nothing else changed');
  set(true);
  assert.deepStrictEqual(ids(), before);
});
