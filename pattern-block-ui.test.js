'use strict';
// P5b: the block palette on the Patterns tab (pattern-block-ui.js) with the real shared picker, in jsdom, against a mock server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, 'pattern-block-ui.js'), 'utf8');
const server = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const index = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const { describeCatalog } = require('./pattern-blocks');
let JSDOM = null; try { ({ JSDOM } = require('jsdom')); } catch (x) { /* optional: npm install --no-save jsdom */ }

test('served, included on the page, text nodes only, picker CSS shared with the Patterns tab', () => {
  assert.ok(server.includes("'/pattern-block-ui.js'"));
  assert.ok(index.includes('<script src="/pattern-block-ui.js"></script>'));
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|eval\(/.test(src));
  assert.ok(/#pbBlocks \.vrcp-results/.test(index), 'the picker styles apply inside #pbBlocks');
});

const STATUS = { systems: { snomed: 'SNOMED CT', icd10: 'ICD-10', loinc: 'LOINC', rxnorm: 'RxNorm', cvx: 'CVX' }, hierarchySystems: ['snomed'], hierarchy: { links: 5 }, dictionaries: [],
  // the real route gives systems as objects
  domains: { dx: { label: 'Conditions', built: true, systems: [{ sys: 'snomed', label: 'SNOMED CT', inData: 3 }, { sys: 'icd10', label: 'ICD-10', inData: 2 }] },
    ob: { label: 'Labs', built: true, systems: [{ sys: 'loinc', label: 'LOINC', inData: 4 }] }, rx: { label: 'Drugs', built: true, systems: [{ sys: 'rxnorm', label: 'RxNorm', inData: 2 }] },
    pr: { label: 'Procedures', built: false, systems: [] }, al: { label: 'Allergies', built: true, systems: [{ sys: 'snomed', label: 'SNOMED CT' }] }, im: { label: 'Immunizations', built: true, systems: [{ sys: 'cvx', label: 'CVX' }] } } };
const dictRows = over => ['dx', 'rx', 'ob', 'pr', 'al', 'im'].map(k => Object.assign({ key: k, label: STATUS.domains[k].label, built: STATUS.domains[k].built, stale: false, staleReason: null }, over && over[k]));
const HITS = {
  dx: { snomed: [{ code: '44054006', display: 'Type 2 diabetes mellitus', sys: 'snomed', sysLabel: 'SNOMED CT', inData: true, patients: 7, patientsRollup: 9 }],
    icd10: [{ code: 'E11', display: 'Type 2 diabetes mellitus', sys: 'icd10', sysLabel: 'ICD-10', inData: true, patients: 5, patientsRollup: 5 }] },
  ob: { loinc: [{ code: '4548-4', display: 'Hemoglobin A1c', sys: 'loinc', sysLabel: 'LOINC', inData: true, patients: 11, patientsRollup: 11 }] },
  rx: { rxnorm: [{ code: '860975', display: 'Metformin 500 MG', sys: 'rxnorm', sysLabel: 'RxNorm', inData: true, patients: 6, patientsRollup: 6 }] } };
const wait = ms => new Promise(r => setTimeout(r, ms));

function setup(o) {
  o = o || {};
  const dom = new JSDOM('<!doctype html><body><label><input type="radio" name="pbMode" value="v1"></label><label><input type="radio" name="pbMode" value="v2" checked></label><label><input type="radio" name="pbMode" value="v4"></label><div id="pbBlocks"></div></body>', { url: 'http://localhost/' });
  const calls = [], state = { dict: dictRows(o.dictOver), facts: o.facts || { coverage: 0, claims: 0, inpatient: 0 }, saved: [], nextId: 1, downloads: [], cohortChanged: o.cohortChanged || { changed: false, reason: null } };
  const fetchFn = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null, method = (init && init.method) || 'GET'; calls.push({ url, method, body });
    let out;
    if (url === '/api/pbuilder/blocks') out = Object.assign({ success: true, facts: state.facts }, describeCatalog(state.facts));
    else if (url === '/api/pbuilder/dictionary') out = { success: true, canBuild: true, build: { batchId: 'b1' }, domains: state.dict };
    else if (url === '/api/snomed/status') out = STATUS;
    else if (url === '/api/pbuilder/context') out = { success: true, cohort: { id: 7, name: 'HF', updated_at: '2026-12-13T01:00:00.000Z' }, patients: 40, population: 'all' };
    else if (url === '/api/pbuilder/run') out = o.runError ? { success: false, error: o.runError } : { success: true, mode: 'v4', enrich: [], asOf: '2026-12-01', cohort: { id: 7, name: 'HF' }, cohortSize: 40, total: body.page ? 3 : 30, percent: 75, hidden: null, page: body.page || 0, pageSize: 25, hasMore: !body.page, ids: body.page ? ['p26'] : ['p1', 'p2'], blocks: [{ id: 'n1', block: 'condition', label: 'Condition', count: 32, hidden: false }, { id: 'n2', block: 'death', label: 'Death', count: null, hidden: true }], sql: 'x', params: [], explain: 'e', warnings: ['careful'], elapsedMs: 12 };
    else if (url === '/api/pbuilder/cohort/preview') out = o.cohortError ? { success: false, error: o.cohortError } : { success: true, count: body.scope === 'whole' ? 50 : 30, hidden: null, scope: body.scope, description: 'Patients with a thing (' + body.scope + ').' };
    else if (url === '/api/pbuilder/cohort') out = { success: true, cohort: { id: 9, name: body.name } };
    else if (url === '/api/pbuilder/ask') out = o.askError ? { success: false, error: o.askError } : { success: true, aiModel: 'm/x', explain: 'Patients with diabetes.', notes: ['Used SNOMED CT 44054006 (Type 2 diabetes mellitus) for "diabetic"'], unmatched: ['smokers'], warnings: [], model: { version: 1, mode: body.mode, enrich: [], root: { id: 'r', op: 'and', children: [{ id: 'a', block: 'condition', codes: [{ sys: 'snomed', code: '44054006', display: 'Type 2 diabetes mellitus' }] }] } } };
    else if (url === '/api/pbuilder/compile') out = { success: true, explain: 'Patients with a thing.', warnings: [], sql: 'SELECT 1', params: [['44054006']] };
    else if (url.startsWith('/api/snomed/search')) { const u = new URL(url, 'http://x'); out = { success: true, concepts: ((HITS[u.searchParams.get('domain')] || {})[u.searchParams.get('system')]) || [] }; }
    else if (url === '/api/snomed/expand') out = { success: true, total: 1, extra: 0, codes: [{ code: body.codes[0].code, display: 'x', patients: 7 }], selectedNotInData: [], units: body.units ? [{ unit: '%', results: 20 }, { unit: 'mmol/mol', results: 3 }] : [] };
    else if (url === '/api/snomed/lab-check') out = body.unit ? { success: true, filter: 'value >= 8 %', patients: 3, results: 3, inUnit: 2, matchingPatients: 1, matchingResults: 1, warnings: ['1 result is in another unit (mmol/mol) and is not compared with %.', 'Patients who never had this test (1) are not counted as matching; under NOT they would be kept.'] } : { success: false, error: 'Choose the unit of the value.' };
    else if (url === '/api/snomed/dictionary/build') { state.dict = dictRows({ pr: { built: true } }); out = { success: true, built: [{ label: 'Procedures', concepts: 5, inData: 2 }] }; }
    else if (url === '/api/pbuilder/queries' && method === 'GET') out = { success: true, queries: state.saved.map(q => ({ id: q.id, name: q.name, mode: q.model.mode, enrich: [], cohortId: 7, createdAt: '2026-12-13T01:00:00.000Z', updatedAt: '2026-12-13T02:00:00.000Z' })) };
    else if (url === '/api/pbuilder/queries' && method === 'POST') { if (o.saveError) out = { success: false, error: o.saveError }; else { let q = body.id ? state.saved.find(x => x.id === body.id) : null; if (q) { q.name = body.name; q.model = body.model; } else { q = { id: state.nextId++, name: body.name, model: body.model }; state.saved.push(q); } out = { success: true, replaced: !!body.id, query: { id: q.id, name: q.name, mode: q.model.mode } }; } }
    else if (url === '/api/pbuilder/queries/import') { const d = typeof body.data === 'string' ? JSON.parse(body.data) : body.data; if (d.kind !== 'vibe-rounds-pattern-query') out = { success: false, error: 'This file is not a Pattern Builder query.' }; else { const q = { id: state.nextId++, name: d.name, model: d.model }; state.saved.push(q); out = { success: true, query: { id: q.id, name: q.name, mode: q.model.mode } }; } }
    else if (/^\/api\/pbuilder\/queries\/\d+\/export$/.test(url)) { const q = state.saved.find(x => x.id === Number(url.split('/')[4])); out = { kind: 'vibe-rounds-pattern-query', version: 1, name: q.name, model: q.model }; }
    else if (/^\/api\/pbuilder\/queries\/\d+$/.test(url) && method === 'GET') { const q = state.saved.find(x => x.id === Number(url.split('/')[4])); out = q ? { success: true, query: { id: q.id, name: q.name, mode: q.model.mode, model: q.model }, cohortChanged: state.cohortChanged } : { success: false, error: 'Saved query not found.' }; }
    else if (/^\/api\/pbuilder\/queries\/\d+$/.test(url) && method === 'DELETE') { const i = state.saved.findIndex(x => x.id === Number(url.split('/')[4])); if (i >= 0) state.saved.splice(i, 1); out = { success: true, deleted: 1 }; }
    else if (url === '/api/pbuilder/compare') out = o.compareError ? { success: false, error: o.compareError } : { success: true, pair: body.pair, enrichUsed: body.model.enrich.length ? body.model.enrich : ['dx', 'rx'], enrichDefaulted: !body.model.enrich.length, low: { mode: body.pair === 'v2v3' ? 'v2' : 'v4', total: 2, percent: 5, hidden: null }, high: o.compareHidden ? { mode: 'v3', total: null, percent: null, hidden: 'x' } : { mode: body.pair === 'v2v3' ? 'v3' : 'v5', total: 3, percent: 7.5, hidden: null }, difference: o.compareHidden ? null : 1, summary: o.compareHidden ? 'One of the counts is under the minimum cell size, so the difference is not shown.' : 'Enrichment added 1 patient.', cohort: { id: 7, name: 'HF' }, cohortSize: 40, asOf: '2026-12-01', warnings: body.model.enrich.length ? [] : ['No enrichment domain was ticked, so all six were used for the second run.'] };
    else out = { success: false, error: 'unexpected ' + url };
    return { ok: out.success !== false, status: out.success === false ? 404 : 200, json: async () => out, text: async () => JSON.stringify(out) };
  };
  global.localStorage = dom.window.localStorage;   // the picker reads the saved system choice from its global
  const picker = require('./code-picker-ui.js'), ui = require('./pattern-block-ui.js');
  const api = ui.mount(dom.window.document.getElementById('pbBlocks'), { fetchFn, picker, query: require('./pattern-query'), download: (n, t) => state.downloads.push({ n, t }) });
  return { dom, doc: dom.window.document, calls, api, state };
}
const addAndWait = async (t, id) => { t.doc.querySelector('[data-block="' + id + '"]').click(); await wait(30); return t.doc.querySelector('[data-block-card="' + id + '"]'); };

test('palette is grouped from the catalog; blocks without data say "needs data" and cannot be added', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  const groups = [...t.doc.querySelectorAll('[data-pb=palette] > div')].map(d => d.firstChild.textContent).filter(x => x !== 'Not buildable today');
  for (const g of ['Disease', 'Labs', 'Drugs', 'Procedures', 'Safety', 'Prevention', 'Demographic', 'Utilization', 'Hospital', 'Insurance']) assert.ok(groups.includes(g), g);
  assert.ok(t.doc.querySelector('[data-block=condition]') && !t.doc.querySelector('[data-block=condition]').disabled);
  for (const id of ['payer', 'claim_amount', 'icu', 'discharge']) assert.ok(t.doc.querySelector('[data-block=' + id + ']').disabled, id + ' has no data here');
  assert.match(t.doc.querySelector('[data-block=payer]').title, /Needs data: Coverage/);
  assert.ok(t.doc.querySelector('[data-pb=palette]').textContent.includes('needs data'));
  t.api.destroy();
});

test('Phase I data in the cohort enables the insurance blocks', { skip: !JSDOM }, async () => {
  const t = setup({ facts: { coverage: 9, claims: 4, inpatient: 1 } }); await t.api.load();
  for (const id of ['payer', 'claim_amount', 'icu', 'discharge']) assert.ok(!t.doc.querySelector('[data-block=' + id + ']').disabled, id);
  // coverage gap and high-cost patient need dates: V4 / V5 only, even with data
  for (const id of ['coverage_gap', 'high_cost']) assert.ok(t.doc.querySelector('[data-block=' + id + ']').disabled && /Not available in V2/.test(t.doc.querySelector('[data-block=' + id + ']').title), id);
  const v4 = t.doc.querySelector('input[name=pbMode][value=v4]'); v4.checked = true; v4.dispatchEvent(new t.dom.window.Event('change', { bubbles: true }));
  for (const id of ['coverage_gap', 'high_cost']) assert.ok(!t.doc.querySelector('[data-block=' + id + ']').disabled, id + ' in V4');
  t.api.destroy();
});

test('a condition by SNOMED with descendants, and a second condition by ICD-10 that is exact only', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  let card = await addAndWait(t, 'condition');
  assert.deepStrictEqual([...card.querySelectorAll('.vrcp-systems input')].map(x => x.value + ':' + x.checked), ['snomed:true', 'icd10:true'], 'domain default systems, no loinc or rxnorm');
  assert.strictEqual(card.querySelector('[data-f=q]').placeholder, 'Search SNOMED CT by name or code');
  card.querySelector('[data-f=q]').dispatchEvent(new t.dom.window.Event('focus')); await wait(60);
  card.querySelector('[data-act=pick]').click(); await wait(10);
  const mode = card.querySelector('[data-f=mode]'); mode.value = 'descendants'; mode.dispatchEvent(new t.dom.window.Event('change')); await wait(200);
  assert.ok(!mode.querySelector('option[value=descendants]').disabled, 'SNOMED has links');
  assert.match(card.textContent, /Type 2 diabetes mellitus/); assert.match(card.textContent, /Matches 1 code in your data/);
  const exp = t.calls.filter(c => c.url === '/api/snomed/expand').pop(); assert.strictEqual(exp.body.mode, 'descendants'); assert.strictEqual(exp.body.domain, 'dx'); assert.strictEqual(exp.body.batchId, 'b1');
  // second condition block, ICD-10 chosen
  const card2 = (await (async () => { t.doc.querySelector('[data-block=condition]').click(); await wait(30); return [...t.doc.querySelectorAll('[data-block-card=condition]')][1]; })());
  card2.querySelector('.vrcp-systems input[value=snomed]').click(); await wait(10);
  assert.strictEqual(card2.querySelector('[data-f=q]').placeholder, 'Search ICD-10 by name or code');
  card2.querySelector('[data-f=q]').dispatchEvent(new t.dom.window.Event('focus')); await wait(60);
  assert.match(card2.querySelector('.vrcp-results').textContent, /E11/); assert.match(card2.querySelector('.vrcp-results').textContent, /5 patients/);
  card2.querySelector('[data-act=pick]').click(); await wait(200);
  const m2 = card2.querySelector('[data-f=mode]');
  assert.ok(m2.querySelector('option[value=descendants]').disabled && m2.querySelector('option[value=ancestors]').disabled, 'ICD-10 has no hierarchy loaded');
  assert.match(card2.querySelector('.vrcp-match').textContent, /exact only/); assert.match(card2.querySelector('.vrcp-match').textContent, /no hierarchy loaded/);
  assert.deepStrictEqual(t.api.getBlocks().map(b => [b.id, b.picked.sys, b.picked.concepts.map(c => c.code)]), [['condition', 'snomed', ['44054006']], ['condition', 'icd10', ['E11']]]);
  t.api.destroy();
});

test('a lab by LOINC with a value and a unit from the data, and an RxNorm drug', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  const lab = await addAndWait(t, 'lab');
  assert.deepStrictEqual([...lab.querySelectorAll('.vrcp-systems input')].map(x => x.value), ['loinc']);
  lab.querySelector('[data-f=q]').dispatchEvent(new t.dom.window.Event('focus')); await wait(60);
  lab.querySelector('[data-act=pick]').click(); await wait(250);
  const op = lab.querySelector('[data-f=vop]'); op.value = '>='; op.dispatchEvent(new t.dom.window.Event('change'));
  const v = lab.querySelector('[data-f=v]'); v.value = '8'; v.dispatchEvent(new t.dom.window.Event('input'));
  const unit = lab.querySelector('[data-f=unit]'); assert.deepStrictEqual([...unit.options].map(o => o.value), ['', '%', 'mmol/mol']);
  unit.value = '%'; unit.dispatchEvent(new t.dom.window.Event('change'));
  assert.match(lab.textContent, /3 results in another or no unit will not be compared/);
  const b = t.api.getBlocks()[0]; assert.deepStrictEqual(b.picked.value, { op: '>=', v: '8', v2: '', unit: '%' });
  assert.ok(!lab.querySelector('[data-param=window_days]') && !lab.querySelector('[data-param=pick]'), 'the window and pick need dates (V4, V5)');
  assert.ok(lab.querySelector('[data-param=abnormal]'), 'abnormal flag is a block option');
  assert.match(lab.textContent, /No new thresholds are set here/);
  await wait(300);
  assert.match(lab.querySelector('[data-pb=lab-check]').textContent, /1 of 3 patients with this test match \(value >= 8 %; 1 of 2 results in this unit\)\./);
  assert.match(lab.querySelector('[data-pb=lab-check]').textContent, /1 result is in another unit \(mmol\/mol\) and is not compared with %\./);
  const lc = t.calls.filter(c => c.url === '/api/snomed/lab-check').pop(); assert.deepStrictEqual([lc.body.op, lc.body.value, lc.body.unit, lc.body.batchId], ['>=', '8', '%', 'b1']);
  const rx = await addAndWait(t, 'medication');
  rx.querySelector('[data-f=q]').dispatchEvent(new t.dom.window.Event('focus')); await wait(60);
  rx.querySelector('[data-act=pick]').click(); await wait(200);
  assert.match(rx.textContent, /Metformin 500 MG/); assert.match(rx.querySelector('.vrcp-match').textContent, /exact only/); assert.match(rx.textContent, /Matches 1 code/);
  assert.ok(rx.querySelector('[data-f=status]'), 'drugs have the active-only status');
  t.api.destroy();
});

test('a lab value without a unit is not sent: the block asks for a unit; with V4 the pick option appears', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  const lab = await addAndWait(t, 'lab');
  lab.querySelector('[data-f=q]').dispatchEvent(new t.dom.window.Event('focus')); await wait(60);
  lab.querySelector('[data-act=pick]').click(); await wait(250);
  const op = lab.querySelector('[data-f=vop]'); op.value = '>='; op.dispatchEvent(new t.dom.window.Event('change'));
  const v = lab.querySelector('[data-f=v]'); v.value = '8'; v.dispatchEvent(new t.dom.window.Event('input')); await wait(300);
  assert.match(lab.querySelector('[data-pb=lab-check]').textContent, /Choose a unit: results are compared only in one unit, never converted\./);
  assert.ok(!t.calls.some(c => c.url === '/api/snomed/lab-check'), 'nothing is asked of the server without a unit');
  const v4 = t.doc.querySelector('input[name=pbMode][value=v4]'); v4.checked = true; v4.dispatchEvent(new t.dom.window.Event('change', { bubbles: true })); await wait(50);
  const lab4 = t.doc.querySelector('[data-block-card=lab]');
  assert.deepStrictEqual([...lab4.querySelectorAll('[data-param=pick] option')].map(o => o.value), ['any', 'first', 'last', 'mean']);
  assert.ok(lab4.querySelector('[data-param=window_days]'));
  t.api.destroy();
});

test('a dictionary that is not built, or is stale, says "Build dictionary first" and the button builds it', { skip: !JSDOM }, async () => {
  const t = setup({ dictOver: { dx: { stale: true, staleReason: 'the cohort changed after the build' } } }); await t.api.load();
  const dx = await addAndWait(t, 'condition');
  assert.match(dx.querySelector('[data-pb=build-first]').textContent, /Build dictionary first\. The conditions dictionary is stale: the cohort changed after the build\./);
  assert.ok(!dx.querySelector('[data-vrcp]'), 'no picker on a stale dictionary');
  const pr = await addAndWait(t, 'procedure');
  assert.match(pr.querySelector('[data-pb=build-first]').textContent, /Build dictionary first\. The procedures dictionary has not been built/);
  pr.querySelector('[data-act=build-dict]').click(); await wait(80);
  const post = t.calls.find(c => c.url === '/api/snomed/dictionary/build'); assert.deepStrictEqual(post.body, { domains: ['pr'], batchId: 'b1' });
  assert.ok(t.doc.querySelector('[data-block-card=procedure] [data-vrcp]'), 'after the build the picker appears');
  assert.match(t.doc.body.textContent, /Built: Procedures \(5 concepts, 2 in data\)/);
  t.api.destroy();
});

test('the person\'s saved system choice wins over the block default', { skip: !JSDOM }, async () => {
  const t = setup(); t.dom.window.localStorage.setItem('vr.pb.sys.dx', JSON.stringify(['icd10'])); await t.api.load();
  const card = await addAndWait(t, 'condition');
  assert.deepStrictEqual([...card.querySelectorAll('.vrcp-systems input')].map(x => x.value + ':' + x.checked), ['snomed:false', 'icd10:true']);
  card.querySelector('.vrcp-systems input[value=snomed]').click(); await wait(10);
  assert.deepStrictEqual(JSON.parse(t.dom.window.localStorage.getItem('vr.pb.sys.dx')).sort(), ['icd10', 'snomed']);
  t.api.destroy();
});

test('the method decides which blocks apply: no visits block in V1, and the parameter form follows the bounds', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  assert.ok(!t.doc.querySelector('[data-block=utilization]').disabled, 'V2');
  t.doc.querySelector('input[name=pbMode][value=v1]').checked = true; t.doc.querySelector('input[name=pbMode][value=v1]').dispatchEvent(new t.dom.window.Event('change', { bubbles: true }));
  assert.ok(t.doc.querySelector('[data-block=utilization]').disabled && /Not available in V1/.test(t.doc.querySelector('[data-block=utilization]').title));
  assert.ok(!t.doc.querySelector('[data-block=condition]').disabled, 'coded blocks work in V1');
  t.doc.querySelector('input[name=pbMode][value=v2]').checked = true; t.doc.querySelector('input[name=pbMode][value=v2]').dispatchEvent(new t.dom.window.Event('change', { bubbles: true }));
  const u = await addAndWait(t, 'utilization');
  const n = u.querySelector('[data-param=count]'); assert.strictEqual(n.max, '1000');
  n.value = '99999'; n.dispatchEvent(new t.dom.window.Event('input')); assert.strictEqual(t.api.getBlocks()[0].values.count, 1000, 'clamped to the catalog bound');
  assert.ok(!u.querySelector('[data-param=window_days]'), 'the window needs dates (V4, V5)');
  t.api.destroy();
});

test('the picker accepts the real status shape (systems as objects) and a plain string list', { skip: !JSDOM }, async () => {
  const dom = new JSDOM('<div id="t"></div>', { url: 'http://localhost/' }), P = require('./code-picker-ui.js');
  for (const systems of [[{ sys: 'snomed' }, { sys: 'icd10' }], ['snomed', 'icd10']]) {
    const st = Object.assign({}, STATUS, { domains: { dx: { label: 'Conditions', built: true, systems } } });
    const host = dom.window.document.createElement('div'); dom.window.document.body.append(host);
    const p = P.mount(host, { domain: 'dx', status: st, scope: { batchId: 'b' }, systems: ['snomed', 'icd10'], defaultOn: ['snomed'], fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ success: true }) }) });
    assert.deepStrictEqual([...host.querySelectorAll('.vrcp-systems input')].map(x => x.value + ':' + x.checked), ['snomed:true', 'icd10:false']);
    p.destroy();
  }
});

const fire = (t, el, type) => el.dispatchEvent(new t.dom.window.Event(type || 'change', { bubbles: true }));
const setMode = (t, v) => { const r = t.doc.querySelector('input[name=pbMode][value=' + v + ']'); r.checked = true; fire(t, r); };
const pickFirst = async card => { card.querySelector('[data-f=q]').dispatchEvent(new (card.ownerDocument.defaultView.Event)('focus')); await wait(60); card.querySelector('[data-act=pick]').click(); await wait(250); };

test('P6 canvas: groups, NOT, move, undo, clear; the model and the messages follow', { skip: !JSDOM }, async () => {
  assert.ok(server.includes("'/pattern-query.js'") && index.includes('<script src="/pattern-query.js"></script>'));
  const t = setup(); await t.api.load();
  const msg = () => t.doc.querySelector('[data-pb=model-check]').textContent;
  await pickFirst(await addAndWait(t, 'condition'));
  assert.match(msg(), /query is complete/);
  const g = t.api.addGroup(); assert.match(msg(), /Group 2 is empty/);
  const drug = await addAndWait(t, 'medication');
  assert.ok(t.doc.querySelector('[data-group="' + g + '"]').contains(drug), 'new blocks go to the new group');
  assert.match(msg(), /Block 2\.1 Medication: choose at least one code/);
  await pickFirst(drug);
  const not = t.doc.querySelector('[data-block-card=medication] [data-act=not]'); not.checked = true; fire(t, not);
  const op = t.doc.querySelector('[data-group="' + g + '"] [data-act=op]'); op.value = 'or'; fire(t, op); await wait(200);
  let m = t.api.validate(); assert.deepStrictEqual(m.errors, []);
  assert.deepStrictEqual([m.model.root.op, m.model.root.children[1].op, m.model.root.children[1].children[0].op], ['and', 'or', 'not']);
  assert.deepStrictEqual(m.model.root.children[1].children[0].children[0].codes.map(c => c.code), ['860975']);
  // move the drug up to the top group, then undo: codes survive both
  const mv = t.doc.querySelector('[data-block-card=medication] [data-act=move]'); mv.value = '0'; fire(t, mv);
  assert.match(msg(), /Group 2 is empty/);
  t.api.undo(); assert.match(msg(), /query is complete/);
  assert.deepStrictEqual(t.api.getBlocks().map(b => b.picked.concepts.length), [1, 1]);
  t.api.clear(); assert.match(t.doc.querySelector('[data-pb=blocks]').textContent, /No blocks yet/);
  t.api.undo(); assert.strictEqual(t.api.getBlocks().length, 2);
  t.api.destroy();
});

test('P6 canvas: between, at least N, and a time relation that is greyed out before V4', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  const u = await addAndWait(t, 'utilization');
  const op = u.querySelector('[data-param=count_op]'), upper = u.querySelector('[data-param=count2]');
  assert.strictEqual(upper.parentNode.style.display, 'none');
  op.value = 'between'; fire(t, op); assert.strictEqual(upper.parentNode.style.display, 'flex');
  const lo = u.querySelector('[data-param=count]'); lo.value = '1'; fire(t, lo, 'input'); upper.value = '3'; fire(t, upper, 'input');
  assert.deepStrictEqual(t.api.validate().model.root.children[0].count, { op: 'between', value: [1, 3] });
  const c = await addAndWait(t, 'condition'); await pickFirst(c);
  const n = c.querySelector('[data-param=at_least]'); n.value = '2'; fire(t, n, 'input');
  assert.strictEqual(t.api.validate().model.root.children[1].at_least, 2);
  assert.ok(c.querySelector('[data-time=rel]').disabled && /need dates: V4 or V5/.test(c.textContent), 'greyed out in V2');
  await pickFirst(await addAndWait(t, 'medication'));
  setMode(t, 'v4'); await wait(250);
  const rx = () => t.doc.querySelector('[data-block-card=medication]');
  const rel = rx().querySelector('[data-time=rel]'); assert.ok(!rel.disabled); rel.value = 'within_days'; fire(t, rel); await wait(250);
  assert.match(t.doc.querySelector('[data-pb=model-check]').textContent, /number of days/);
  const d = rx().querySelector('[data-time=days]'); d.value = '30'; fire(t, d, 'input');
  const an = rx().querySelector('[data-time=anchor]'); an.value = an.options[an.options.length - 1].value; fire(t, an);
  const r = t.api.validate(); assert.deepStrictEqual(r.errors, []);
  assert.deepStrictEqual(r.model.root.children[2].time, { rel: 'within_days', anchor: r.model.root.children[1].id, days: 30 });
  setMode(t, 'v2'); await wait(250);
  assert.ok(!('time' in t.api.getModel().root.children[2]), 'left out of the model where there are no dates');
  t.api.destroy();
});

test('the result list closes on a pick, a click elsewhere and Escape, and opens again', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  const card = await addAndWait(t, 'condition'), q = card.querySelector('[data-f=q]'), list = () => card.querySelector('.vrcp-results');
  const ev = (el, type, extra) => el.dispatchEvent(new t.dom.window[type === 'keydown' ? 'KeyboardEvent' : 'MouseEvent'](type, Object.assign({ bubbles: true }, extra)));
  q.focus(); await wait(60); assert.ok(!list().hidden);
  list().querySelector('[data-act=pick]').click(); await wait(200);
  assert.ok(list().hidden, 'closed after the pick'); assert.match(card.querySelector('.vrcp-chips').textContent, /Type 2 diabetes/);
  ev(q, 'click'); assert.ok(!list().hidden, 'a click on the box opens it again');
  ev(t.doc.body, 'mousedown'); assert.ok(list().hidden, 'click elsewhere');
  ev(q, 'click'); ev(q, 'keydown', { key: 'Escape' }); assert.ok(list().hidden, 'Escape');
  card.querySelector('.vrcp-chips button').click(); assert.ok(list().hidden, 'removing a chip does not reopen it');
  t.api.destroy();
});

test('P7: Create query shows the explanation and the SQL, and they go away when the query changes', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  await pickFirst(await addAndWait(t, 'condition'));
  t.doc.querySelector('[data-act=create-query]').click(); await wait(30);
  const sql = () => t.doc.querySelector('[data-pb=sql]').textContent;
  assert.match(sql(), /Patients with a thing\./); assert.match(sql(), /SELECT 1/); assert.match(sql(), /-- \$1 = 44054006/);
  assert.strictEqual(t.calls.find(c => c.url === '/api/pbuilder/compile').body.model.root.children[0].block, 'condition');
  await addAndWait(t, 'death'); assert.strictEqual(sql(), '');
  t.api.destroy();
});

test('P8: Run shows total, funnel, ids that open the explorer, pages, and is cleared when the query changes', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  await pickFirst(await addAndWait(t, 'condition'));
  t.doc.querySelector('[data-act=run-query]').click(); await wait(30);
  const run = t.calls.find(c => c.url === '/api/pbuilder/run');
  assert.strictEqual(run.body.model.cohortId, 7); assert.strictEqual(run.body.cohortStamp, '2026-12-13T01:00:00.000Z'); assert.strictEqual(run.body.page, 0);
  const box = () => t.doc.querySelector('[data-pb=run]').textContent;
  assert.match(t.doc.querySelector('[data-pb=run-total]').textContent, /30 patients \(75% of the 40 in the cohort\)/);
  assert.match(box(), /Condition32/); assert.match(box(), /Deathfewer than the minimum, hidden/); assert.match(box(), /careful/); assert.match(box(), /V4 · data as of 2026-12-01 · 12 ms · cohort HF/);
  let opened = null; t.doc.defaultView.peOpen = id => { opened = id; };
  t.doc.querySelector('[data-act=open-patient]').click(); assert.strictEqual(opened, 'p1');
  t.doc.querySelector('[data-act=run-next]').click(); await wait(30);
  assert.strictEqual(t.calls.filter(c => c.url === '/api/pbuilder/run').pop().body.page, 1); assert.match(box(), /Page 2/); assert.ok(t.doc.querySelector('[data-act=run-next]').disabled);
  await addAndWait(t, 'death'); assert.strictEqual(box(), '');
  t.api.destroy();
});

test('P8: a refused run shows the server message', { skip: !JSDOM }, async () => {
  const t = setup({ runError: 'The active cohort changed since this query was created.' }); await t.api.load();
  await pickFirst(await addAndWait(t, 'condition'));
  t.doc.querySelector('[data-act=run-query]').click(); await wait(30);
  assert.match(t.doc.querySelector('[data-pb=run]').textContent, /Could not run the query: The active cohort changed/);
  t.api.destroy();
});

test('P8b: Create cohort previews the count, fills the description and saves the model, not SQL', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  await pickFirst(await addAndWait(t, 'condition'));
  assert.ok(!t.doc.querySelector('[data-act=new-cohort]'), 'only after a run');
  t.doc.querySelector('[data-act=run-query]').click(); await wait(30);
  t.doc.querySelector('[data-act=new-cohort]').click(); await wait(30);
  const line = () => t.doc.querySelector('[data-pb=cohort-preview]').textContent, save = t.doc.querySelector('[data-act=save-cohort]');
  assert.strictEqual(line(), '30 patients (same as the run)'); assert.match(save.textContent, /make it active/);
  const info = t.doc.querySelector('[data-pb=cohort-info]').textContent; assert.match(info, /criteria of "HF" AND this pattern/); assert.match(info, /criteria of "HF" are ignored/);
  assert.strictEqual(t.doc.querySelector('[data-cohort=description]').value, 'Patients with a thing (narrow).');
  save.click(); await wait(30); assert.match(line(), /Enter a name/); assert.ok(!t.calls.some(c => c.url === '/api/pbuilder/cohort'));
  const sel = t.doc.querySelector('[data-cohort=scope]'); sel.value = 'whole'; sel.dispatchEvent(new t.dom.window.Event('change')); await wait(30);
  assert.strictEqual(line(), '50 patients in the whole population');
  t.doc.querySelector('[data-cohort=name]').value = ' My cohort ';
  save.click(); await wait(80);
  const sent = t.calls.find(c => c.url === '/api/pbuilder/cohort').body;
  assert.deepStrictEqual([sent.name, sent.scope, sent.expected, sent.model.cohortId], ['My cohort', 'whole', 50, 7]); assert.ok(!('criteria_sql' in sent) && !('sql' in sent));
  assert.match(t.doc.querySelector('#pbBlocks').textContent, /Cohort "My cohort" created\. It is now the active cohort\./);
  t.api.destroy();
});

test('P8b: a query that cannot be a cohort says why and cannot be saved', { skip: !JSDOM }, async () => {
  const t = setup({ cohortError: '"High-cost patient" block: not available.' }); await t.api.load();
  await pickFirst(await addAndWait(t, 'condition'));
  t.doc.querySelector('[data-act=run-query]').click(); await wait(30);
  t.doc.querySelector('[data-act=new-cohort]').click(); await wait(30);
  assert.match(t.doc.querySelector('[data-pb=cohort-preview]').textContent, /Cannot create this cohort: "High-cost patient" block/);
  assert.ok(t.doc.querySelector('[data-act=save-cohort]').disabled);
  t.api.destroy();
});

test('P8b: a stored query goes back on the canvas and gives the same model', { skip: !JSDOM }, async () => {
  const t = setup({ facts: { coverage: 9, claims: 4, inpatient: 1 } }); await t.api.load();
  const Q = require('./pattern-query');
  const cond = { id: 'a', block: 'condition', codes: [{ sys: 'snomed', code: '44054006', display: 'Type 2 diabetes mellitus' }], match: 'descendants', status: 'active', at_least: 2 };
  const saved = Q.validate({ version: 1, mode: 'v4', enrich: [], root: { op: 'or', children: [
    { op: 'and', children: [cond,
      { block: 'medication', codes: [{ sys: 'rxnorm', code: '860975', display: 'Metformin 500 MG' }], time: { rel: 'within_days', days: 30, anchor: 'a' } },
      { op: 'not', children: [{ block: 'lab', codes: [{ sys: 'loinc', code: '4548-4', display: 'Hemoglobin A1c' }], value: { op: 'between', value: [6, 8], unit: '%' }, pick: 'last' }] }] },
    { op: 'not', children: [{ op: 'or', children: [{ block: 'demographic', age: { op: 'gte', value: 60 }, sex: 'female' }, { block: 'payer', payer_types: ['medicare'] }] }] }] } });
  assert.ok(saved.ok, JSON.stringify(saved.errors));
  await t.api.openModel(saved.model); await wait(400);
  const again = t.api.validate(); assert.ok(again.ok, JSON.stringify(again.errors));
  // node ids differ; compare the trees with ids (and anchor references) replaced by their position
  const flat = m => { const at = new Map(); let i = 0; (function w(n) { at.set(n.id, ++i); (n.children || []).forEach(w); })(m.root); return JSON.parse(JSON.stringify(m.root, (k, v) => (k === 'id' || k === 'anchor' ? at.get(v) : v))); };
  assert.deepStrictEqual(flat(again.model), flat(saved.model)); assert.strictEqual(again.model.mode, 'v4');
  t.api.undo(); assert.strictEqual(t.api.getBlocks().length, 0, 'Undo brings back what was there before');
  t.api.destroy();
});

test('P8b: a stored query still shows its codes when the dictionary is stale', { skip: !JSDOM }, async () => {
  const t = setup({ dictOver: { dx: { stale: true, staleReason: 'the cohort changed after the build' } } }); await t.api.load();
  await t.api.openModel({ version: 1, mode: 'v2', enrich: [], root: { id: 'r', op: 'and', children: [{ id: 'a', block: 'condition', codes: [{ sys: 'snomed', code: '44054006', display: 'Type 2 diabetes mellitus' }] }] } });
  assert.match(t.doc.querySelector('[data-pb=kept-codes]').textContent, /Type 2 diabetes mellitus \(44054006\)/);
  assert.ok(t.doc.querySelector('[data-pb=build-first]'));
  t.api.destroy();
});

test('P10: a sentence becomes editable blocks with notes; Run and Create cohort work on them', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  const text = t.doc.querySelector('[data-pb=ask-text]'), go = t.doc.querySelector('[data-act=ask]'), notes = () => t.doc.querySelector('[data-pb=ask-notes]').textContent;
  go.click(); await wait(20); assert.match(notes(), /few words/); assert.ok(!t.calls.some(c => c.url === '/api/pbuilder/ask'));
  t.doc.querySelector('[data-act=example]').click(); assert.match(text.value, /HbA1c over 8/);
  go.click(); await wait(300);
  const sent = t.calls.find(c => c.url === '/api/pbuilder/ask').body; assert.strictEqual(sent.mode, 'v2'); assert.deepStrictEqual(Object.keys(sent).sort(), ['enrich', 'mode', 'question']);
  assert.ok(t.doc.querySelector('[data-block-card=condition]'));
  assert.match(notes(), /Made by AI \(m\/x\)/); assert.match(notes(), /44054006/); assert.match(notes(), /NOT part of the query: smokers/);
  assert.ok(!t.calls.some(c => c.url === '/api/pbuilder/run'), 'nothing runs by itself');
  t.doc.querySelector('[data-act=run-query]').click(); await wait(30);
  t.doc.querySelector('[data-act=new-cohort]').click(); await wait(30);
  assert.strictEqual(t.doc.querySelector('[data-pb=cohort-preview]').textContent, '30 patients (same as the run)');
  t.api.undo(); assert.strictEqual(t.api.getBlocks().length, 0);
  t.api.destroy();
});

test('P10: a refusal shows the server message and keeps the canvas', { skip: !JSDOM }, async () => {
  const t = setup({ askError: 'No API key saved: save one in "AI settings" first' }); await t.api.load();
  await addAndWait(t, 'death');
  t.doc.querySelector('[data-pb=ask-text]').value = 'diabetic patients';
  t.doc.querySelector('[data-act=ask]').click(); await wait(40);
  assert.match(t.doc.querySelector('[data-pb=ask-notes]').textContent, /Could not build the blocks: No API key saved/);
  assert.strictEqual(t.api.getBlocks().length, 1); assert.ok(!t.doc.querySelector('[data-act=ask]').disabled);
  t.api.destroy();
});

test('P11: save, open, update, export, import and delete saved queries from the Patterns tab', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load();
  const $ = sel => t.doc.querySelector(sel), msg = () => $('[data-pb=saved-msg]').textContent, warn = () => $('[data-pb=saved-warn]').textContent, rows = () => [...t.doc.querySelectorAll('[data-saved-id]')];
  assert.ok(!t.calls.some(c => c.url === '/api/pbuilder/queries'), 'nothing is fetched until the panel is opened');
  assert.strictEqual($('[data-pb=saved] [data-act=saved-toggle]').getAttribute('aria-expanded'), 'false');
  $('[data-act=saved-toggle]').click(); await wait(20);
  assert.match($('[data-pb=saved-list]').textContent, /Nothing saved yet/); assert.strictEqual($('[data-act=saved-toggle]').getAttribute('aria-expanded'), 'true');
  // refusals before anything is sent
  $('[data-act=save-new]').click(); await wait(10); assert.match(msg(), /at least one block/);
  await addAndWait(t, 'demographic');
  $('[data-act=save-new]').click(); await wait(10); assert.match(msg(), /name/); assert.ok(!t.calls.some(c => c.method === 'POST' && c.url === '/api/pbuilder/queries'));
  // save as new
  $('[data-pb=saved-name]').value = 'Women over 65'; $('[data-act=save-new]').click(); await wait(30);
  assert.match(msg(), /Saved .Women over 65./); assert.strictEqual(rows().length, 1); assert.match(rows()[0].textContent, /Women over 65.*V2/);
  const sent = t.calls.find(c => c.method === 'POST' && c.url === '/api/pbuilder/queries').body; assert.strictEqual(sent.name, 'Women over 65'); assert.strictEqual(sent.id, undefined); assert.strictEqual(sent.model.mode, 'v2'); assert.ok(!('cohortId' in sent.model));
  assert.strictEqual($('[data-act=save-update]').style.display, '', 'Update appears once a query is open'); assert.match($('[data-act=save-update]').textContent, /Women over 65/);
  // change the canvas, update the same row (no second row)
  await addAndWait(t, 'death'); $('[data-act=save-update]').click(); await wait(30);
  assert.match(msg(), /Updated/); assert.strictEqual(rows().length, 1); assert.strictEqual(t.state.saved[0].model.root.children.length, 2);
  assert.strictEqual(t.calls.filter(c => c.method === 'POST' && c.url === '/api/pbuilder/queries').pop().body.id, 1);
  // "Save as new" keeps the old one
  $('[data-pb=saved-name]').value = 'Copy'; $('[data-act=save-new]').click(); await wait(30); assert.strictEqual(rows().length, 2);
  // clear, then open: blocks come back, the cohort-changed warning is shown, Undo brings the empty canvas back
  t.api.clear(); assert.strictEqual(t.api.getBlocks().length, 0);
  t.state.cohortChanged = { changed: true, reason: 'Cohort "HF" changed after this query was saved, so the numbers can differ.' };
  rows().find(r => /Women over 65/.test(r.textContent)).querySelector('[data-act=saved-open]').click(); await wait(300);
  assert.strictEqual(t.api.getBlocks().length, 2); assert.match(warn(), /Cohort changed since saved\. Cohort "HF" changed after/); assert.strictEqual($('[data-pb=saved-name]').value, 'Women over 65');
  assert.ok(!t.calls.some(c => c.url === '/api/pbuilder/run'), 'opening never runs');
  t.state.cohortChanged = { changed: false, reason: null };
  rows().find(r => /Copy/.test(r.textContent)).querySelector('[data-act=saved-open]').click(); await wait(300); assert.strictEqual(warn(), '', 'no warning when the cohort is the same');
  // export: a file is handed to the download function
  rows()[0].querySelector('[data-act=saved-export]').click(); await wait(30);
  assert.strictEqual(t.state.downloads.length, 1); assert.strictEqual(t.state.downloads[0].n, 'women-over-65.pattern-query.json'); assert.strictEqual(JSON.parse(t.state.downloads[0].t).kind, 'vibe-rounds-pattern-query'); assert.match(msg(), /Exported/);
  // import: a good file is added; a wrong file shows the server's reason
  await t.api.importText(t.state.downloads[0].t); assert.match(msg(), /Imported .Women over 65./); assert.strictEqual(rows().length, 3);
  await t.api.importText('{"kind":"other"}'); assert.match(msg(), /Could not import: This file is not a Pattern Builder query/); assert.strictEqual(rows().length, 3);
  // delete needs a second click
  const del = rows()[2].querySelector('[data-act=saved-delete]'); del.click(); assert.strictEqual(rows().length, 3); assert.match(del.textContent, /Really delete/);
  assert.ok(!t.calls.some(c => c.method === 'DELETE'));
  del.click(); await wait(30); assert.strictEqual(rows().length, 2); assert.match(msg(), /Deleted/);
  t.api.destroy();
});

test('P11: a server refusal on save is shown and nothing is marked saved', { skip: !JSDOM }, async () => {
  const t = setup({ saveError: 'Block n1 is not valid.' }); await t.api.load();
  await addAndWait(t, 'demographic'); t.doc.querySelector('[data-act=saved-toggle]').click(); await wait(10);
  t.doc.querySelector('[data-pb=saved-name]').value = 'X'; t.doc.querySelector('[data-act=save-new]').click(); await wait(30);
  assert.match(t.doc.querySelector('[data-pb=saved-msg]').textContent, /Could not save: Block n1 is not valid/);
  assert.strictEqual(t.doc.querySelector('[data-act=save-update]').style.display, 'none');
  t.api.destroy();
});

test('P12: Compare shows both counts and the difference for the chosen method; V1 has no compare; old results go away', { skip: !JSDOM }, async () => {
  const t = setup(); await t.api.load(); await pickFirst(await addAndWait(t, 'condition'));
  const btn = () => t.doc.querySelector('[data-act=compare-modes]');
  assert.match(btn().textContent, /Compare V2 and V3/);
  btn().click(); await wait(40);
  const sent = t.calls.find(c => c.url === '/api/pbuilder/compare').body; assert.strictEqual(sent.pair, 'v2v3'); assert.strictEqual(sent.model.cohortId, 7); assert.ok(sent.cohortStamp);
  assert.strictEqual(t.doc.querySelector('[data-pb=compare-summary]').textContent, 'Enrichment added 1 patient.');
  const tb = t.doc.querySelector('[data-pb=compare-table]').textContent; assert.match(tb, /V2 \(no enrichment\)/); assert.match(tb, /V3 \(enrichment: dx, rx\)/); assert.match(tb, /2 patients \(5%\)/); assert.match(tb, /3 patients \(7\.5%\)/); assert.match(tb, /\+1/);
  assert.match(t.doc.querySelector('[data-pb=compare]').textContent, /No enrichment domain was ticked/);
  assert.ok(!t.calls.some(c => c.url === '/api/pbuilder/run'), 'compare does not use Run');
  // the query changes: the comparison is removed
  await addAndWait(t, 'death'); await wait(20); assert.strictEqual(t.doc.querySelector('[data-pb=compare]').textContent, '');
  // V4 offers the other pair
  t.doc.querySelector('input[name=pbMode][value=v4]').checked = true; t.doc.querySelector('input[name=pbMode][value=v4]').dispatchEvent(new t.dom.window.Event('change', { bubbles: true })); await wait(30);
  assert.match(btn().textContent, /Compare V4 and V5/);
  t.api.destroy();
});

test('P12: a hidden count and a server refusal are shown plainly', { skip: !JSDOM }, async () => {
  let t = setup({ compareHidden: true }); await t.api.load(); await pickFirst(await addAndWait(t, 'condition'));
  t.doc.querySelector('[data-act=compare-modes]').click(); await wait(40);
  assert.match(t.doc.querySelector('[data-pb=compare-summary]').textContent, /minimum cell size/); assert.match(t.doc.querySelector('[data-pb=compare-table]').textContent, /hidden \(under the minimum\).*not shown/);
  t.api.destroy();
  t = setup({ compareError: 'The active cohort was edited since this query was created.' }); await t.api.load(); await pickFirst(await addAndWait(t, 'condition'));
  t.doc.querySelector('[data-act=compare-modes]').click(); await wait(40);
  assert.match(t.doc.querySelector('[data-pb=compare]').textContent, /Could not compare: The active cohort was edited/);
  t.api.destroy();
});
