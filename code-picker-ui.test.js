'use strict';
// P5a stage 1: the shared code picker (code-picker-ui.js). Mounted on a blank div in jsdom with a mock server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, 'code-picker-ui.js'), 'utf8');
const server = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
let JSDOM = null; try { ({ JSDOM } = require('jsdom')); } catch (x) { /* optional: npm install --no-save jsdom */ }

test('served like case-file-ui.js, text nodes only, no storage unless a key is given', () => {
  assert.ok(server.includes("'/code-picker-ui.js'"));
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(src));
  assert.ok(/storageKey/.test(src) && !/localStorage\.setItem\(['"]/.test(src));
});

const STATUS = { systems: { snomed: 'SNOMED CT', icd10: 'ICD-10', loinc: 'LOINC', rxnorm: 'RxNorm', cvx: 'CVX' }, hierarchySystems: ['snomed'], hierarchy: { links: 5 }, dictionaries: [],
  domains: { dx: { label: 'Conditions', built: true, systems: ['snomed', 'icd10'] }, ob: { label: 'Labs', built: true, systems: ['loinc'] }, rx: { label: 'Drugs', built: false, systems: ['rxnorm'] } } };
const wait = ms => new Promise(r => setTimeout(r, ms));

function setup(extra) {
  const dom = new JSDOM('<!doctype html><div id="t"></div>'), calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, body: init && init.body ? JSON.parse(init.body) : null });
    const out = url.startsWith('/api/snomed/search') ? { success: true, concepts: (extra && extra.hits) || [{ code: '44054006', display: 'Type 2 diabetes', sys: 'snomed', sysLabel: 'SNOMED CT', inData: true, patients: 7, patientsRollup: 9 }] }
      : { success: true, total: 2, extra: 1, codes: [{ code: '44054006', display: 'Type 2 diabetes', patients: 7 }], selectedNotInData: [], units: (extra && extra.units) || [] };
    return { ok: true, status: 200, json: async () => out };
  };
  const states = [];
  const VR = require('./code-picker-ui.js');
  const api = VR.mount(dom.window.document.getElementById('t'), Object.assign({ domain: 'dx', status: STATUS, scope: { batchId: 'b1' }, fetchFn, onChange: s => states.push(s) }, extra && extra.opts));
  return { dom, calls, states, api, doc: dom.window.document };
}

test('mounts on a blank div: systems, search box, match type that never silently downgrades', { skip: !JSDOM }, () => {
  const { doc } = setup();
  assert.ok(doc.querySelector('[data-vrcp]'));
  assert.deepStrictEqual([...doc.querySelectorAll('.vrcp-systems input')].map(x => x.value), ['snomed', 'icd10']);
  assert.ok(doc.querySelector('[data-f=q]') && !doc.querySelector('[data-f=q]').disabled);
  const opts = [...doc.querySelectorAll('[data-f=mode] option')];
  assert.deepStrictEqual(opts.map(o => o.disabled), [false, false, false]);          // snomed has links
  assert.match(doc.querySelector('.vrcp-badge').textContent, /hierarchy/);
});

test('search, pick, chip, expansion preview and onChange', { skip: !JSDOM }, async () => {
  const { doc, calls, states, dom } = setup();
  const q = doc.querySelector('[data-f=q]'); q.value = 'diab'; q.dispatchEvent(new dom.window.Event('input'));
  await wait(260);
  const s = calls.find(c => c.url.startsWith('/api/snomed/search')).url;
  assert.match(s, /domain=dx&q=diab&limit=40&system=snomed&batchId=b1/);
  const hit = doc.querySelector('[data-act=pick]'); assert.ok(hit); assert.match(hit.textContent, /7 patients \(9 with roll-up\)/);
  hit.click(); await wait(200);
  assert.strictEqual(doc.querySelectorAll('.vrcp-chip').length, 1);
  const ex = calls.find(c => c.url === '/api/snomed/expand'); assert.deepStrictEqual(ex.body.codes, [{ code: '44054006', system: 'snomed' }]); assert.strictEqual(ex.body.batchId, 'b1');
  assert.match(doc.querySelector('.vrcp-exp').textContent, /Matches 2 codes in your data \(1 beyond what you picked\)/);
  assert.strictEqual(states[states.length - 1].concepts[0].code, '44054006');
  doc.querySelector('[data-act=unpick]').click(); assert.strictEqual(doc.querySelectorAll('.vrcp-chip').length, 0);
});

test('a system without hierarchy is exact only, with the reason', { skip: !JSDOM }, () => {
  const { doc, api, dom } = setup();
  const boxes = [...doc.querySelectorAll('.vrcp-systems input')];
  boxes[0].checked = false; boxes[0].dispatchEvent(new dom.window.Event('change'));     // untick SNOMED -> ICD-10 is next
  boxes[1].checked = true; boxes[1].dispatchEvent(new dom.window.Event('change'));
  assert.strictEqual(api.getState().sys, 'icd10');
  assert.deepStrictEqual([...doc.querySelectorAll('[data-f=mode] option')].map(o => o.disabled), [false, true, true]);
  assert.match(doc.querySelector('.vrcp-match').textContent, /exact only/);
  assert.match(doc.querySelector('.vrcp-match').textContent, /no hierarchy loaded/);
  assert.strictEqual(api.getState().mode, 'exact');
});

test('lab block: value filter needs a unit; results in another unit are reported', { skip: !JSDOM }, async () => {
  const { doc, api, calls, dom } = setup({ opts: { domain: 'ob' }, hits: [{ code: '4548-4', display: 'HbA1c', sys: 'loinc', sysLabel: 'LOINC', inData: true, patients: 5 }],
    units: [{ unit: '%', results: 40 }, { unit: 'mmol/mol', results: 6 }] });
  assert.strictEqual(api.getState().sys, 'loinc');
  const q = doc.querySelector('[data-f=q]'); q.value = 'a1c'; q.dispatchEvent(new dom.window.Event('input')); await wait(260);
  doc.querySelector('[data-act=pick]').click(); await wait(200);
  assert.strictEqual(calls.find(c => c.url === '/api/snomed/expand').body.units, true);
  const op = doc.querySelector('[data-f=vop]'); op.value = '>='; op.dispatchEvent(new dom.window.Event('change'));
  const un = doc.querySelector('[data-f=unit]'); assert.deepStrictEqual([...un.options].map(o => o.value), ['', '%', 'mmol/mol']);
  un.value = '%'; un.dispatchEvent(new dom.window.Event('change'));
  assert.match(doc.querySelector('.vrcp-value').textContent, /6 results in another or no unit will not be compared/);
  assert.strictEqual(api.getState().value.unit, '%');
});

test('no population means no guess; destroy removes the picker', { skip: !JSDOM }, async () => {
  const { doc, api, calls } = setup({ opts: { scope: {} } });
  doc.querySelector('[data-f=q]').dispatchEvent(new (doc.defaultView.Event)('focus')); await wait(50);
  api.setDomain('dx');
  assert.ok(!calls.some(c => c.url === '/api/snomed/expand'));
  api.destroy(); assert.ok(!doc.querySelector('[data-vrcp]'));
});

// P5a stage 2: the hooks the "Build Code Query" modal uses (host owns the system, initial state, dictionary / online / ready hooks)
test('host mode: no toggle row, initial state restored, useDict / online / ready honoured, setSystem drops concepts', { skip: !JSDOM }, async () => {
  let ready = false;
  const { doc, calls, states, api } = setup({ opts: { hostSystem: true, useDict: u => u === 'snomed', online: () => true, ready: () => ready,
    initial: { sys: 'snomed', mode: 'descendants', status: 'active', concepts: [{ code: '44054006', display: 'Type 2 diabetes', sys: 'snomed' }] } } });
  assert.ok(doc.querySelector('.vrcp-systems').hidden);
  assert.strictEqual(doc.querySelectorAll('.vrcp-chip').length, 1);
  assert.strictEqual(doc.querySelector('[data-f=mode]').value, 'descendants');
  assert.strictEqual(doc.querySelector('[data-f=status]').value, 'active');
  await wait(220);
  assert.ok(!calls.some(c => c.url === '/api/snomed/expand'), 'no match count while ready() is false');
  assert.match(doc.querySelector('.vrcp-exp').textContent, /Checking/);
  ready = true; api.refresh(); await wait(220);
  assert.ok(calls.some(c => c.url === '/api/snomed/expand' && c.body.mode === 'descendants'));
  api.setSystem('icd10'); assert.strictEqual(doc.querySelectorAll('.vrcp-chip').length, 0);
  assert.strictEqual(states[states.length - 1].sys, 'icd10');
  assert.strictEqual(doc.querySelector('[data-f=mode]').value, 'exact');
  const q = doc.querySelector('[data-f=q]'); q.value = 'x'; q.dispatchEvent(new (q.ownerDocument.defaultView.Event)('input')); await wait(260);
  const s = calls.filter(c => c.url.startsWith('/api/snomed/search')).pop().url;
  assert.match(s, /system=icd10/); assert.match(s, /online=1/); assert.ok(!/dict=1/.test(s));
});
