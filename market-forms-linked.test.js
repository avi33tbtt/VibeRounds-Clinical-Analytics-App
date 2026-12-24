// C1: one install for a form and its connected cohort analytics; nothing is left half installed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const F = require('./market-forms');
const sync = require('./connectome/marketplace/sync');
const M = require('./market-install');

const fx = p => fs.readFileSync(path.join(__dirname, 'fixtures/vcei-dm2', p));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

async function market(t, { withRules }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'linked-')), src = path.join(tmp, 'market'), data = path.join(tmp, 'data'), list = [];
  const put = (rel, role, b) => { fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true }); fs.writeFileSync(path.join(src, rel), b); list.push({ path: rel, role, sha256: sha(b), bytes: b.length }); };
  const files = [['questionnaire.json', 'questionnaire'], ['rules.json', 'rules']].map(([p, role]) => ({ path: p, role, sha256: sha(fx(p)), bytes: fx(p).length }));
  put('fhir/forms/demo/manifest.json', 'form-package', Buffer.from(JSON.stringify({ format: 'vcei-package/1', id: 'demo', version: '0.2.0', status: 'draft', links: { cohort: { module: 'vcei-dm2' } }, files })));
  put('fhir/forms/demo/questionnaire.json', 'form', fx('questionnaire.json'));
  put('fhir/forms/demo/rules.json', 'form-rules', fx('rules.json'));
  put('fhir/cohort/modules/vcei-dm2.json', 'disease-module', fx('cohort/module.json'));
  if (withRules) put('fhir/cohort/modules/rules/vcei-dm2.rules.json', 'disease-rules', fx('cohort/rules.json'));
  fs.writeFileSync(path.join(src, 'fhir/manifest.json'), JSON.stringify({ format: 'vibe-market-fhir/1', sources: {}, files: list }));
  fs.writeFileSync(path.join(src, 'index.json'), JSON.stringify({ format: 'ccis-market/1', entries: [] }));
  await sync.syncFrom([{ kind: 'local', dir: src }], { cacheDir: path.join(data, 'cache'), now: () => new Date() });
  const app = express(); app.use(express.json());
  F.register(app, { env: { MARKET_DATA_DIR: data } });
  const server = app.listen(0); t.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const post = a => fetch(`http://127.0.0.1:${server.address().port}/api/market/forms/${a}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'demo' }) });
  const items = () => M.loadInstalled(path.join(data, 'installed.json')).items.map(x => `${x.kind}:${x.on}`);
  return { post, items, forms: () => F.library({ MARKET_DATA_DIR: data }) };
}

test('install, off, on and remove act on the form and its analytics together', async t => {
  const m = await market(t, { withRules: true });
  assert.strictEqual((await m.post('install')).status, 200);
  assert.deepStrictEqual(m.items(), ['module:true']);
  await m.post('off'); assert.deepStrictEqual(m.items(), ['module:false']);
  await m.post('on'); assert.deepStrictEqual(m.items(), ['module:true']);
  await m.post('remove'); assert.deepStrictEqual(m.items(), []);
  assert.strictEqual(m.forms().length, 0);
});

test('a missing connected part installs nothing', async t => {
  const m = await market(t, { withRules: false });
  assert.strictEqual((await m.post('install')).status, 409);
  assert.deepStrictEqual(m.items(), []);
  assert.strictEqual(m.forms().length, 0);
});
