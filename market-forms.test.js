// VCEI form packages: install, view, download, off, remove, and refusal of altered files. No database, no network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const ROOT = fs.existsSync(path.join(__dirname, 'market-forms.js')) ? __dirname : path.join(__dirname, '..');
const F = require(path.join(ROOT, 'market-forms'));
const sync = require(path.join(ROOT, 'connectome/marketplace/sync'));

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
function pack() {
  const q = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', title: 'Demo form', item: [{ linkId: 'g', type: 'group', item: [{ linkId: 'a', text: 'HbA1c', type: 'decimal' }] }] }));
  const r = Buffer.from(JSON.stringify({ resourceType: 'PlanDefinition', action: [{ id: 'x', title: 'Review HbA1c' }] }));
  const entry = (p, role, b) => ({ path: p, role, sha256: sha(b), bytes: b.length });
  const m = Buffer.from(JSON.stringify({ format: 'vcei-package/1', id: 'demo', version: '0.1.0', status: 'draft', files: [entry('questionnaire.json', 'questionnaire', q), entry('rules.json', 'rules', r)] }));
  return { 'manifest.json': m, 'questionnaire.json': q, 'rules.json': r };
}

test('a package is checked against its own manifest', () => {
  const files = pack();
  assert.deepStrictEqual(F.describe(F.checkPackage('demo', n => files[n])), { title: 'Demo form', fields: [{ text: 'HbA1c', type: 'decimal', unit: '', code: '' }], rules: ['Review HbA1c'] });
  assert.throws(() => F.checkPackage('demo', n => (n === 'rules.json' ? Buffer.from('{}') : files[n])), /differs/);
  assert.throws(() => F.checkPackage('other', n => files[n]), /manifest format, id/);
});

test('routes: install, view, download, off, remove', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forms-')), src = path.join(tmp, 'market'), data = path.join(tmp, 'data');
  const list = [];
  const put = (rel, role, b) => { fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true }); fs.writeFileSync(path.join(src, rel), b); list.push({ path: rel, role, sha256: sha(b), bytes: b.length }); };
  const files = pack();
  put('fhir/forms/demo/manifest.json', 'form-package', files['manifest.json']);
  put('fhir/forms/demo/questionnaire.json', 'form', files['questionnaire.json']);
  put('fhir/forms/demo/rules.json', 'form-rules', files['rules.json']);
  fs.writeFileSync(path.join(src, 'fhir/manifest.json'), JSON.stringify({ format: 'vibe-market-fhir/1', sources: {}, files: list }));
  fs.writeFileSync(path.join(src, 'index.json'), JSON.stringify({ format: 'ccis-market/1', entries: [] }));
  await sync.syncFrom([{ kind: 'local', dir: src }], { cacheDir: path.join(data, 'cache'), now: () => new Date() });

  const app = express(); app.use(express.json());
  F.register(app, { env: { MARKET_DATA_DIR: data } });
  const server = app.listen(0); t.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/market/forms`;
  const post = (a, id) => fetch(`${base}/${a}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  const get = async () => (await (await fetch(base)).json()).forms;

  assert.strictEqual((await get())[0].installed, false);
  assert.strictEqual((await post('install', '../x')).status, 400);
  assert.strictEqual((await post('install', 'nope')).status, 404);
  assert.strictEqual((await post('install', 'demo')).status, 200);
  assert.deepStrictEqual((await get())[0].rules, ['Review HbA1c']);
  assert.strictEqual((await fetch(`${base}/file?id=demo&name=questionnaire.json`)).status, 200);
  assert.strictEqual((await fetch(`${base}/file?id=demo&name=../forms.json`)).status, 404);
  await post('off', 'demo');
  assert.strictEqual((await get())[0].fields, undefined);
  assert.strictEqual((await fetch(`${base}/file?id=demo&name=rules.json`)).status, 404);
  await post('on', 'demo');
  const copy = path.join(data, 'copies/form', fs.readdirSync(path.join(data, 'copies/form'))[0], 'rules.json');
  fs.appendFileSync(copy, ' ');
  assert.match((await get())[0].problem, /differs/);
  await post('remove', 'demo');
  assert.strictEqual((await get())[0].installed, false);
});
