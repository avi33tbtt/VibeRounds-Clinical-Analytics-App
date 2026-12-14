'use strict';
// Parity: the Cohort disease modules (dm2.json, htn.json) must agree with the shared rule pack (market-copy/shared/dm2-htn.rules.json).
// The pack is derived from these modules; a difference means one of them changed without the other. PROTOTYPE: all thresholds are demo values.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const pack = JSON.parse(fs.readFileSync(path.join(__dirname, 'market-copy', 'shared', 'dm2-htn.rules.json'), 'utf8'));
const mod = k => require('./disease-rules').readBuiltin(k);   // the joined profile, split or not (S34.08d2)

for (const k of ['dm2', 'htn']) {
  test(`${k}: every threshold value in the pack equals the module`, () => {
    const m = mod(k), p = pack.diseases[k].thresholds;
    const mt = m.thresholds || {};
    assert.deepStrictEqual(Object.keys(p).sort(), Object.keys(mt).sort(), 'same threshold names');
    for (const name of Object.keys(p)) assert.strictEqual(p[name].value, mt[name].value, `${k}.${name}`);
  });
  test(`${k}: control, labs and drug classes equal the module`, () => {
    const m = mod(k), p = pack.diseases[k];
    assert.deepStrictEqual(p.control.bands, m.control && m.control.bands, 'bands');
    assert.deepStrictEqual((p.labs || []).map(l => l.loinc), (m.labs || []).map(l => l.loinc), 'lab codes');
    assert.deepStrictEqual((p.drugClasses || []).map(d => d.name), (m.drugClasses || []).map(d => d.name), 'drug classes');
  });
}

test('pack is demo and unreviewed (no one may mark it reviewed here)', () => {
  assert.strictEqual(pack.status, 'demo');
  assert.strictEqual(pack.review.reviewer, null);
});

test('pack records the checksum of the module files it was derived from, and they are unchanged', () => {
  const crypto = require('crypto');
  for (const f of pack.derivedFrom) {
    const file = path.join(__dirname, 'disease-modules', path.basename(f.path));
    const h = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.strictEqual(h, f.sha256, `${f.path}: module changed since the pack was built; rebuild the pack in the Marketplace`);
  }
});
