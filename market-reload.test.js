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

test('an off disease leaves the generator list and is refused at once; dm2 and htn are no exception', () => {
  const S = require('./synthetic-disease');
  const { file } = A.paths(process.env);
  const set = (id, on) => { M.saveInstalled(file, M.setOn(M.loadInstalled(file), { kind: 'module', id }, on, { by: 'test', at: new Date().toISOString() })); DM.reload(); };
  for (const id of ['dm2', 'htn', 'ckd']) {
    assert.strictEqual(S.checkWanted(id), null);
    if (id === 'dm2') set('dm2-htn', false);
    set(id, false);
    assert.ok(!S.offered().some(o => o.key === id), `${id} is not offered`);
    assert.match(S.checkWanted(id) || '', new RegExp(`no generator for: ${id}`));
    set(id, true);
    assert.strictEqual(S.checkWanted(id), null);
  }
  set('dm2-htn', true);
});

test('D3: one switch covers the module and its rule pack; a combined disease needs its parts', () => {
  const { file, copies } = A.paths(process.env);
  const change = fn => { M.saveInstalled(file, fn(M.loadInstalled(file), { by: 'test', at: new Date().toISOString() })); DM.reload(); };
  const item = () => M.loadInstalled(file).items.find(i => i.id === 'dm2');
  const used = () => M.activeItems(M.loadInstalled(file), copies).items.find(x => x.item.id === 'dm2');
  assert.ok(item().rules, 'the installed item names its rule pack');
  assert.ok(Object.keys(used().content.thresholds).length > 0, 'on: the pack numbers are in use');
  change((s, w) => M.setOn(s, { kind: 'module', id: 'dm2' }, false, w));
  assert.ok(!used() && !DM.loadProfiles().has('dm2'), 'off: neither module nor pack is used');
  assert.ok(!DM.loadProfiles().has('dm2-htn'), 'the combined disease is not used without dm2');
  change((s, w) => M.setOn(s, { kind: 'module', id: 'dm2' }, true, w));
  assert.ok(used() && DM.loadProfiles().has('dm2-htn'));
});
