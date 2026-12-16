'use strict';
// S34.30b: the Data Quality copy and its provenance. PROTOTYPE. Synthetic data only. Not for clinical use.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { copyFromCase, checkCopy, verifyCopy, OUT } = require('./dq-copy-sync');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dq-'));

test('the committed copy matches its provenance exactly (fails if the file was edited here)', () => {
  assert.deepStrictEqual(verifyCopy(), []);
  const p = JSON.parse(fs.readFileSync(path.join(OUT, 'PROVENANCE.json'), 'utf8'));
  assert.ok(/^[0-9a-f]{7,}$/.test(p.commit) && p.files.length === 1 && p.files[0].local === 'dq-copy/data-quality.js' && /^[0-9a-f]{64}$/.test(p.files[0].sha256));
});

test('the module runs from the copy: self-test passes and withQuality answers', () => {
  const dq = require('./dq-copy/data-quality');
  dq.selftest();
  const q = dq.withQuality({}, undefined).quality;
  assert.deepStrictEqual([q.status, typeof q.reason], ['not-computed', 'string']);
});

test('an edited, missing or unlisted copied file is reported', () => {
  const out = path.join(tmp(), 'dq-copy');
  fs.cpSync(OUT, out, { recursive: true });
  fs.appendFileSync(path.join(out, 'data-quality.js'), ' ');
  assert.ok(verifyCopy({ outDir: out }).some(x => /data-quality\.js: changed here/.test(x)));
  fs.rmSync(path.join(out, 'data-quality.js'));
  assert.ok(verifyCopy({ outDir: out }).some(x => /data-quality\.js: file is missing/.test(x)));
  fs.writeFileSync(path.join(out, 'extra.js'), '');
  assert.ok(verifyCopy({ outDir: out }).some(x => /extra\.js: copied but not listed/.test(x)));
  fs.rmSync(path.join(out, 'PROVENANCE.json'));
  assert.deepStrictEqual(verifyCopy({ outDir: out }), ['PROVENANCE.json is missing or not understood']);
});

test('copy then check against a Case folder: current, then a change is reported', () => {
  const c = tmp(), out = path.join(tmp(), 'dq-copy');
  assert.throws(() => copyFromCase(c, { outDir: out, commit: 'abc1234' }), /not a Case clone/);
  fs.writeFileSync(path.join(c, 'data-quality.js'), '// one\n');
  assert.strictEqual(copyFromCase(c, { outDir: out, commit: 'abc1234' }), 1);
  assert.deepStrictEqual([checkCopy(c, { outDir: out }), verifyCopy({ outDir: out })], [[], []]);
  fs.appendFileSync(path.join(c, 'data-quality.js'), '// changed\n');
  assert.ok(checkCopy(c, { outDir: out }).some(x => /Case has changed; copy again/.test(x)));
});
