'use strict';
// S7.09c1: the Marketplace copy and its provenance. PROTOTYPE. Synthetic data only. Not for clinical use.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { copyFromMarket, checkCopy, verifyCopy, OUT } = require('./market-copy-sync');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mc-'));
const copyOfCopy = () => { const d = tmp(); fs.cpSync(OUT, path.join(d, 'market-copy'), { recursive: true }); return path.join(d, 'market-copy'); };
const put = (root, f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
// a tiny stand-in Marketplace: the five scripts, one element, one spec
const fakeMarket = () => {
  const m = tmp();
  for (const f of ['analytics-spec-reader.js', 'analytics-spec-schema.js', 'resolve-inbound.js', 'graph-queries.js', 'package-v2-schema.js']) put(m, `scripts/${f}`, `// ${f}\n`);
  put(m, 'encyclopedia/encyclopedia-element/a.one/0.1.0.json', '{"id":"a.one"}\n');
  put(m, 'encyclopedia/analytics-spec/a.spec/0.1.0.json', '{"id":"a.spec"}\n');
  return m;
};

test('the committed copy matches its provenance exactly', () => {
  assert.deepStrictEqual(verifyCopy(), []);
  const p = JSON.parse(fs.readFileSync(path.join(OUT, 'PROVENANCE.json'), 'utf8'));
  assert.ok(/^[0-9a-f]{7,}$/.test(p.commit) && p.files.length >= 6 && p.files.every(f => f.local === `market-copy/${f.upstream}`));
});

test('the reader runs from the copy: the real spec reads and an availability check answers', () => {
  const { readSpec, checkAvailable, loadSpecs } = require('./market-copy/scripts/analytics-spec-reader');
  const { load } = require('./market-copy/scripts/graph-queries');
  const { elements } = load();
  assert.ok(elements.length >= 10);
  const specs = loadSpecs(path.join(__dirname, 'market-copy'));
  assert.ok(specs.some(s => s.id === 'dm.hba1c-recency'));
  const r = readSpec(specs.find(s => s.id === 'dm.hba1c-recency'), elements, { app: 'case' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(checkAvailable(r.plan, [{ system: 'loinc', code: '4548-4' }, { system: 'snomed', code: '44054006' }], { elements }).status, 'ready');
});

test('an edited, missing or unlisted copied file is reported', () => {
  const out = copyOfCopy(), root = path.dirname(out);
  fs.appendFileSync(path.join(out, 'scripts', 'resolve-inbound.js'), ' ');
  assert.ok(verifyCopy({ outDir: out }).some(x => /resolve-inbound\.js: changed here/.test(x)));
  fs.rmSync(path.join(out, 'scripts', 'graph-queries.js'));
  assert.ok(verifyCopy({ outDir: out }).some(x => /graph-queries\.js: file is missing/.test(x)));
  fs.writeFileSync(path.join(out, 'encyclopedia', 'extra.json'), '{}');
  assert.ok(verifyCopy({ outDir: out }).some(x => /extra\.json: copied but not listed/.test(x)));
  fs.rmSync(path.join(out, 'PROVENANCE.json'));
  assert.deepStrictEqual(verifyCopy({ outDir: out }), ['PROVENANCE.json is missing or not understood']);
  assert.ok(root);
});

test('copy then check against a Marketplace folder: current, then a change, an addition and a removal are reported', () => {
  const m = fakeMarket(), out = path.join(tmp(), 'market-copy');
  assert.strictEqual(copyFromMarket(m, { outDir: out, commit: 'abc1234' }), 7);
  assert.deepStrictEqual([checkCopy(m, { outDir: out }), verifyCopy({ outDir: out })], [[], []]);
  fs.appendFileSync(path.join(m, 'scripts', 'resolve-inbound.js'), '// changed\n');
  put(m, 'encyclopedia/encyclopedia-element/a.two/0.1.0.json', '{"id":"a.two"}\n');
  fs.rmSync(path.join(m, 'encyclopedia', 'analytics-spec', 'a.spec'), { recursive: true });
  const pr = checkCopy(m, { outDir: out }).join('\n');
  assert.match(pr, /resolve-inbound\.js: the Marketplace has changed/);
  assert.match(pr, /a\.two\/0\.1\.0\.json: in the Marketplace, not copied/);
  assert.match(pr, /a\.spec\/0\.1\.0\.json: copied but no longer in the Marketplace/);
});

test('a folder that is not a Marketplace clone is refused, and nothing is written', () => {
  const out = path.join(tmp(), 'market-copy');
  assert.throws(() => copyFromMarket(tmp(), { outDir: out, commit: 'x' }), /not a Marketplace clone/);
  assert.strictEqual(fs.existsSync(out), false);
});
