'use strict';
// S3.09a: which Cohort disease modules a patient suits, on the four S1.05 Bundles; copies are byte-identical to VCC. Run: node --test slice-check.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { checkModules } = require('./slice-check');

const bundle = n => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'emr-bundles', `${n}.json`), 'utf8'));
const D = { demo: true };
const fit = r => r.modules.map(m => `${m.key}:${m.fit}`);

test('the copied matcher, extractor and slices are the VCC bytes', () => {
  const prov = JSON.parse(fs.readFileSync(path.join(__dirname, 'connectome', 'PROVENANCE.json'), 'utf8'));
  assert.strictEqual(prov.files.length, 10);   // 8 + marketplace/reader.js and sync.js (S3.11a)
  for (const f of prov.files) assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, f.local))).digest('hex'), f.sha256, f.local);
});

test('DM2 patient: DM2 suits, DM2 and HTN partly with what is missing', () => {
  const r = checkModules(bundle('pt-dm2-a'), D);
  assert.strictEqual(r.status, 'suits');
  assert.deepStrictEqual(fit(r), ['dm2:complete', 'dm2-htn:partial']);
  assert.deepStrictEqual(r.modules[1].missing, ['core.blood-pressure', 'htn.hypertension']);
  assert.ok(r.modules.every(m => m.draft === true));
});

test('DM2 with HTN: all three suit; HTN only: HTN suits, DM2 and HTN partial', () => {
  assert.deepStrictEqual(fit(checkModules(bundle('pt-dm2htn-c'), D)), ['dm2:complete', 'dm2-htn:complete', 'htn:complete']);
  assert.deepStrictEqual(fit(checkModules(bundle('pt-htn-b'), D)), ['htn:complete', 'dm2-htn:partial']);
});

test('fever: no module applies; ckd is installed but has no slice', () => {
  const r = checkModules(bundle('pt-fever-d'), D);
  assert.deepStrictEqual([r.status, r.modules], ['no-matching-profile', []]);
  assert.deepStrictEqual(r.withoutSlice, ['ckd']);
});

test('outside demo mode draft slices say nothing; same answer twice; Bundle unchanged; no patient data in the answer; bad Bundle refused', () => {
  for (const n of ['pt-dm2-a', 'pt-dm2htn-c', 'pt-htn-b', 'pt-fever-d']) assert.strictEqual(checkModules(bundle(n)).status, 'no-matching-profile', n);
  const b = bundle('pt-dm2htn-c'), before = JSON.stringify(b);
  assert.strictEqual(JSON.stringify(checkModules(b, D)), JSON.stringify(checkModules(b, D)));
  assert.strictEqual(JSON.stringify(b), before);
  assert.ok(!/2026|Patient|obs-|cond-/.test(JSON.stringify(checkModules(b, D))));
  assert.throws(() => checkModules({ resourceType: 'Patient' }, D));
});
