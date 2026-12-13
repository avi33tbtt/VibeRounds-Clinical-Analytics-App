// Pattern Builder tab (task P1): shell and the "Selected cohort" bar. Fills #tab11. No dependencies. Text only (textContent).
// Talks to GET /api/pbuilder/context and /api/pbuilder/dictionary, and to the existing POST /api/snomed/dictionary/build and /api/snomed/hierarchy/load. The cohort is re-read whenever the tab is opened and when the window gets focus again,
// so the bar never shows a cohort that was changed on the Analytics tab. Nothing is stored in the browser.
(function () {
'use strict';
const PANEL = 'tab11';
let token = 0, dtoken = 0, dict = null, busy = false;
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
  panel.append(head, bar, refresh, box, node('div', 'Blocks, logic and results come in the next tasks.', 'color:#666;font-size:13px;'));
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

async function load() {
  loadDict();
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
