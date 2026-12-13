// Pattern Builder tab (task P1): shell and the "Selected cohort" bar. Fills #tab11. No dependencies. Text only (textContent).
// Talks to GET /api/pbuilder/context and /api/pbuilder/dictionary, and to the existing POST /api/snomed/dictionary/build and /api/snomed/hierarchy/load. The cohort is re-read whenever the tab is opened and when the window gets focus again,
// so the bar never shows a cohort that was changed on the Analytics tab. Nothing is stored in the browser.
(function () {
'use strict';
const PANEL = 'tab11';
let token = 0, dtoken = 0, ttoken = 0, dict = null, term = null, busy = false;
const ONLINE_KEY = 'vr.sq.online';   // the same stored setting as the SNOMED query builder modal
const MAX_TEXT = 6 * 1024 * 1024;     // the existing load routes take the file as text, capped at 6 MB (big files: task P2d)
const getOnline = () => { try { return localStorage.getItem(ONLINE_KEY) === '1'; } catch (e) { return false; } };
const setOnline = v => { try { localStorage.setItem(ONLINE_KEY, v ? '1' : '0'); } catch (e) { /* applies this session only */ } };
const HTTP = async (method, url, body) => { const r = await fetch(url, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); if (r.status === 401) { location.assign('/login'); throw new Error('sign in required'); } const j = await r.json().catch(() => null); if (!r.ok || !j || !j.success) throw new Error((j && j.error) || 'HTTP ' + r.status); return j; };

const node = (tag, text, css) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (css) n.style.cssText = css; return n; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };

function build(panel) {
  clear(panel);
  const bar = node('div', 'Loading the selected cohort…', 'padding:10px 14px;border-radius:8px;font-size:13px;margin:10px 0;border:1px solid #ddd;');
  bar.id = 'pbCohortBar'; bar.setAttribute('aria-live', 'polite');
  const refresh = node('button', 'Refresh'); refresh.id = 'pbRefresh'; refresh.type = 'button'; refresh.style.cssText = 'margin:0 0 10px;padding:6px 12px;cursor:pointer;';
  refresh.addEventListener('click', load);
  const head = node('h3', 'Pattern Builder'); head.style.margin = '8px 0';
  const box = node('div', undefined, 'border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:10px 0;'); box.id = 'pbDict';
  const tbox = document.createElement('details'); tbox.id = 'pbTerm'; tbox.style.cssText = 'border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:10px 0;';
  panel.append(head, bar, refresh, box, tbox, node('div', 'Blocks, logic and results come in the next tasks.', 'color:#666;font-size:13px;'));
}

function paint(j, errText) {
  const bar = document.getElementById('pbCohortBar'); if (!bar) return;
  clear(bar);
  if (errText) { bar.style.background = '#fdecea'; bar.style.borderColor = '#f5c6cb'; bar.textContent = errText; return; }
  if (!j.cohort) {
    bar.style.background = '#fff8e1'; bar.style.borderColor = '#ffe082';
    bar.append(document.createTextNode('No active cohort: patterns would cover all ' + j.patients + ' patients in scope. '));
    const a = node('a', 'Choose a cohort in the Cohorts section of the Analytics tab'); a.href = '#';
    a.addEventListener('click', e => { e.preventDefault(); const t = document.querySelector('.tab[data-tab="tab6"]'); if (t) t.click(); const c = document.getElementById('activeCohortBar'); if (c && c.scrollIntoView) c.scrollIntoView(); });
    bar.append(a, document.createTextNode('.'));
    return;
  }
  bar.style.background = '#e8f5e9'; bar.style.borderColor = '#c8e6c9';
  const when = j.cohort.updated_at ? ' · updated ' + new Date(j.cohort.updated_at).toLocaleString() : '';
  bar.append(node('strong', 'Selected cohort: '), document.createTextNode(j.cohort.name + ' · ' + j.patients + ' patients · population ' + (j.population || 'all') + when));
}

const say = t => { const m = document.getElementById('pbDictMsg'); if (m) m.textContent = t || ''; };
function ticked() { return [...document.querySelectorAll('#pbDict input[data-d]')].filter(c => c.checked).map(c => c.getAttribute('data-d')); }

function paintDict() {
  const box = document.getElementById('pbDict'); if (!box || !dict) return;
  const keep = new Set(ticked()); const first = !box.querySelector('input[data-d]');
  clear(box);
  box.append(node('strong', 'Dictionary'), node('div', 'The code lists and patient counts the blocks search. Built from the active cohort\u2019s population.', 'color:#666;font-size:12px;margin:2px 0 8px;'));
  const tbl = node('table', undefined, 'border-collapse:collapse;font-size:13px;width:100%;');
  const hr = node('tr'); for (const h of ['Build', 'Domain', 'Built at', 'Concepts', 'In data', 'Status']) hr.append(node('th', h, 'text-align:left;padding:4px 8px;border-bottom:1px solid #ddd;')); tbl.append(hr);
  for (const d of dict.domains) {
    const tr = node('tr'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.setAttribute('data-d', d.key); cb.checked = first ? true : keep.has(d.key); cb.disabled = busy || !dict.canBuild;
    const c0 = node('td', undefined, 'padding:4px 8px;'); c0.append(cb); tr.append(c0);
    const st = !d.built ? 'not built' : d.stale ? 'stale: ' + d.staleReason : 'up to date';
    for (const [t, css] of [[d.label], [d.builtAt ? new Date(d.builtAt).toLocaleString() : '-'], [String(d.concepts)], [String(d.inData)], [st, d.stale ? 'color:#b45309;font-weight:bold;' : d.built ? 'color:#2e7d32;' : 'color:#666;']]) tr.append(node('td', t, 'padding:4px 8px;' + (css || '')));
    tbl.append(tr);
  }
  box.append(tbl);
  const go = node('button', 'Build / Refresh'); go.id = 'pbDictBuild'; go.type = 'button'; go.style.cssText = 'margin:10px 8px 0 0;padding:6px 12px;cursor:pointer;'; go.disabled = busy || !dict.canBuild; go.addEventListener('click', build);
  box.append(go);
  if (!dict.hasHierarchy) { const dm = node('button', 'Load demo hierarchy'); dm.id = 'pbDemoHier'; dm.type = 'button'; dm.style.cssText = 'margin:10px 8px 0 0;padding:6px 12px;cursor:pointer;'; dm.disabled = busy; dm.addEventListener('click', demoHier); box.append(dm, node('div', 'No SNOMED hierarchy is loaded: searches match exact codes only. Load the demo hierarchy, or load a real one in the SNOMED builder on the Analytics tab.', 'color:#b45309;font-size:12px;margin-top:6px;')); }
  if (!dict.canBuild) box.append(node('div', dict.blockedReason, 'color:#b45309;font-size:12px;margin-top:6px;'));
  const m = node('div', undefined, 'font-size:13px;margin-top:8px;'); m.id = 'pbDictMsg'; m.setAttribute('aria-live', 'polite'); box.append(m);
}

async function loadDict() {
  const my = ++dtoken, box = document.getElementById('pbDict'); if (!box) return;
  try { const j = await HTTP('GET', '/api/pbuilder/dictionary'); if (my !== dtoken) return; dict = j; paintDict(); }
  catch (e) { if (my !== dtoken) return; dict = null; clear(box); box.append(node('strong', 'Dictionary'), node('div', 'Could not read the dictionary status: ' + e.message, 'color:#b00020;font-size:13px;margin-top:6px;')); }
}

async function build() {
  const domains = ticked(); if (!domains.length) { say('Tick at least one domain.'); return; }
  busy = true; paintDict(); say('Building ' + domains.length + ' dictionar' + (domains.length === 1 ? 'y' : 'ies') + '… this can take a minute on a large population. Please wait.');
  let msg;
  try { const j = await HTTP('POST', '/api/snomed/dictionary/build', { domains, ...dict.build }); msg = 'Built: ' + j.built.map(b => b.label + ' (' + b.concepts + ' concepts, ' + b.inData + ' in data)').join('; ') + '.'; }
  catch (e) { msg = 'Build failed: ' + e.message; }
  busy = false; await loadDict(); say(msg);
}

async function demoHier() {
  busy = true; paintDict(); say('Loading the demo hierarchy…'); let msg;
  try { await HTTP('POST', '/api/snomed/hierarchy/load', { format: 'demo' }); msg = 'Demo hierarchy loaded. Build or refresh the dictionary next.'; }
  catch (e) { msg = 'Could not load the demo hierarchy: ' + e.message; }
  busy = false; await loadDict(); say(msg);
}

// ---- Terminology panel (P2b): hierarchy status per system, load buttons, online servers ----
const LOADS = [
  { id: 'h-demo', label: 'SNOMED CT: demo hierarchy (no file)', kind: 'hier', format: 'demo', file: false },
  { id: 'h-csv', label: 'SNOMED CT: links as CSV (child,parent)', kind: 'hier', format: 'csv' },
  { id: 'h-rf2r', label: 'SNOMED CT: RF2 relationships file', kind: 'hier', format: 'rf2-relationships' },
  { id: 'h-rf2d', label: 'SNOMED CT: RF2 descriptions file (names)', kind: 'hier', format: 'rf2-descriptions' },
  { id: 'd-icd', label: 'ICD-10-CM: order file (icd10cm_order_YYYY.txt)', kind: 'dict', sys: 'icd10', format: 'icd10cm-order' },
  { id: 'd-who', label: 'ICD-10 (WHO) or any list: CSV code,name,parent', kind: 'dict', sys: 'icd10', format: 'csv' },
  { id: 'd-loinc', label: 'LOINC: Loinc.csv table', kind: 'dict', sys: 'loinc', format: 'loinc-csv' },
  { id: 'd-rxn', label: 'RxNorm step 1: names (RXNCONSO.RRF)', kind: 'dict', sys: 'rxnorm', format: 'rxnorm-rrf' },
  { id: 'd-rxl', label: 'RxNorm step 2: links (RXNREL.RRF), after the names', kind: 'dict', sys: 'rxnorm', format: 'rxnorm-rel' },
  { id: 'd-cvx', label: 'CVX: CSV code,name', kind: 'dict', sys: 'cvx', format: 'csv' }
];

function paintTerm() {
  const box = document.getElementById('pbTerm'); if (!box || !term) return;
  const wasOpen = box.open, picked = (document.getElementById('pbLoadKind') || {}).value;
  clear(box); box.open = wasOpen;
  box.append(node('summary', 'Terminology (hierarchies, real dictionaries, online servers)', 'cursor:pointer;font-weight:bold;'));
  box.append(node('div', 'Quick start: no files yet? Load the demo hierarchy, switch on online suggestions, build the dictionary.', 'color:#555;font-size:12px;margin:6px 0 8px;'));
  const tbl = node('table', undefined, 'border-collapse:collapse;font-size:13px;width:100%;');
  const hr = node('tr'); for (const h of ['System', 'Names', 'Links', 'Source', 'Hierarchy']) hr.append(node('th', h, 'text-align:left;padding:4px 8px;border-bottom:1px solid #ddd;')); tbl.append(hr);
  for (const r of term.systems) { const tr = node('tr'); for (const [t, css] of [[r.label], [String(r.names)], [String(r.links)], [r.sources.join(', ') || '-'], [r.hierarchyText, r.hierarchy ? 'color:#2e7d32;font-weight:bold;' : 'color:#666;']]) tr.append(node('td', t, 'padding:4px 8px;' + (css || ''))); tbl.append(tr); }
  box.append(tbl);
  // load
  const row = node('div', undefined, 'margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;');
  const sel = document.createElement('select'); sel.id = 'pbLoadKind'; for (const l of LOADS) { const o = document.createElement('option'); o.value = l.id; o.textContent = l.label; sel.append(o); } if (picked) sel.value = picked;
  const file = document.createElement('input'); file.type = 'file'; file.id = 'pbLoadFile';
  const rep = document.createElement('input'); rep.type = 'checkbox'; rep.id = 'pbLoadReplace'; const rl = node('label', ' replace what is loaded for this system'); rl.prepend(rep);
  const go = node('button', 'Load'); go.id = 'pbLoadGo'; go.type = 'button'; go.disabled = busy;
  const sync = () => { const l = LOADS.find(x => x.id === sel.value); file.style.display = l.file === false ? 'none' : ''; }; sel.addEventListener('change', sync); sync();
  go.addEventListener('click', loadFile);
  row.append(sel, file, rl, go); box.append(row);
  box.append(node('div', 'Files up to 6 MB load here. WHO ICD-10 loads through the CSV option (code,name,parent_code). Loading needs the import password.', 'color:#666;font-size:12px;margin-top:4px;'));
  const lm = node('div', undefined, 'font-size:13px;margin-top:6px;'); lm.id = 'pbLoadMsg'; lm.setAttribute('aria-live', 'polite'); box.append(lm);
  // online servers
  box.append(node('div', 'Online test servers (optional)', 'font-weight:bold;margin-top:14px;'));
  const lab = node('label'); const on = document.createElement('input'); on.type = 'checkbox'; on.id = 'pbOnline'; on.checked = term.onlineAllowed && getOnline(); on.disabled = !term.onlineAllowed;
  on.addEventListener('change', () => { setOnline(on.checked); });
  lab.append(on, document.createTextNode(' Suggest codes from the public test servers (default off)')); box.append(lab);
  if (!term.onlineAllowed) box.append(node('div', 'Online servers are disabled by the administrator.', 'color:#b45309;font-size:12px;'));
  box.append(node('div', term.privacyNote, 'color:#666;font-size:12px;margin:4px 0;'));
  box.append(node('div', 'A private mirror can be set on the server with the environment variables the query builder reads for the terminology server and the NLM services.', 'color:#666;font-size:12px;'));
  const tb = node('button', 'Test connection'); tb.id = 'pbOnlineTest'; tb.type = 'button'; tb.style.marginTop = '6px'; tb.disabled = !term.onlineAllowed || busy; tb.addEventListener('click', testOnline); box.append(tb);
  const om = node('div', undefined, 'font-size:13px;margin-top:6px;'); om.id = 'pbOnlineMsg'; om.setAttribute('aria-live', 'polite'); box.append(om);
}
const tsay = (id, t) => { const m = document.getElementById(id); if (m) m.textContent = t || ''; };

async function loadTerm() {
  const my = ++ttoken, box = document.getElementById('pbTerm'); if (!box) return;
  try { const j = await HTTP('GET', '/api/pbuilder/terminology'); if (my !== ttoken) return; term = j; paintTerm(); }
  catch (e) { if (my !== ttoken) return; term = null; clear(box); box.append(node('summary', 'Terminology', 'font-weight:bold;'), node('div', 'Could not read the terminology status: ' + e.message, 'color:#b00020;font-size:13px;margin-top:6px;')); }
}

async function loadFile() {
  const l = LOADS.find(x => x.id === document.getElementById('pbLoadKind').value), f = (document.getElementById('pbLoadFile').files || [])[0];
  const replace = document.getElementById('pbLoadReplace').checked;
  if (l.file !== false) { if (!f) { tsay('pbLoadMsg', 'Choose a file first.'); return; } if (f.size > MAX_TEXT) { tsay('pbLoadMsg', 'This file is over 6 MB. Large release files need the file loader (a later task); for now use a smaller extract.'); return; } }
  busy = true; paintTerm(); tsay('pbLoadMsg', 'Loading… please wait.'); let msg;
  try {
    const text = l.file === false ? undefined : await f.text();
    const j = l.kind === 'hier' ? await HTTP('POST', '/api/snomed/hierarchy/load', { format: l.format, text, replace }) : await HTTP('POST', '/api/codedict/load', { sys: l.sys, format: l.format, text, replace });
    msg = 'Loaded: ' + Object.entries(j.counts || j.loaded || j).filter(([k, v]) => typeof v === 'number').map(([k, v]) => v + ' ' + k).join(', ') + '.';
  } catch (e) { msg = 'Load failed: ' + e.message; }
  busy = false; await loadTerm(); tsay('pbLoadMsg', msg); loadDict();
}

async function testOnline() {
  busy = true; paintTerm(); tsay('pbOnlineMsg', 'Testing the servers…'); let lines = [];
  try {
    const j = await HTTP('GET', '/api/snomed/online/test');
    lines = j.disabled ? ['Online servers are disabled by the administrator.'] : j.results.map(r => r.label + ': ' + (r.ok ? 'ok, ' + r.count + ' results, ' + r.ms + ' ms' : 'failed' + (r.error ? ' (' + r.error + ')' : '')));
  } catch (e) { lines = ['Test failed: ' + e.message]; }
  busy = false; paintTerm(); const om = document.getElementById('pbOnlineMsg'); if (om) { clear(om); for (const t of lines) om.append(node('div', t)); }
}

async function load() {
  loadDict(); loadTerm();
  const my = ++token;
  const bar = document.getElementById('pbCohortBar');
  try {
    const r = await fetch('/api/pbuilder/context', { cache: 'no-store' });
    if (r.status === 401) { location.assign('/login'); return; }
    const j = await r.json().catch(() => null);
    if (my !== token) return;   // a newer read is under way
    if (!r.ok || !j || !j.success) paint(null, (j && j.error) || 'Could not read the cohort (HTTP ' + r.status + ').');
    else paint(j);
  } catch (e) { if (my === token && bar) paint(null, 'Could not reach the server.'); }
}

function init() {
  const panel = document.getElementById(PANEL); if (!panel) return;
  build(panel);
  const tab = document.querySelector('.tab[data-tab="' + PANEL + '"]');
  if (tab) tab.addEventListener('click', load);
  window.addEventListener('focus', () => { if (panel.classList.contains('active')) load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && panel.classList.contains('active')) load(); });
  load();
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init(); }
if (typeof module !== 'undefined') module.exports = { _paint: paint };
})();
