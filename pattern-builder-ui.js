// Pattern Builder tab (task P1): shell and the "Selected cohort" bar. Fills #tab11. No dependencies. Text only (textContent).
// Talks only to GET /api/pbuilder/context. The cohort is re-read whenever the tab is opened and when the window gets focus again,
// so the bar never shows a cohort that was changed on the Analytics tab. Nothing is stored in the browser.
(function () {
'use strict';
const PANEL = 'tab11';
let token = 0;

const node = (tag, text, css) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (css) n.style.cssText = css; return n; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };

function build(panel) {
  clear(panel);
  const bar = node('div', 'Loading the selected cohort…', 'padding:10px 14px;border-radius:8px;font-size:13px;margin:10px 0;border:1px solid #ddd;');
  bar.id = 'pbCohortBar'; bar.setAttribute('aria-live', 'polite');
  const refresh = node('button', 'Refresh'); refresh.id = 'pbRefresh'; refresh.type = 'button'; refresh.style.cssText = 'margin:0 0 10px;padding:6px 12px;cursor:pointer;';
  refresh.addEventListener('click', load);
  const head = node('h3', 'Pattern Builder'); head.style.margin = '8px 0';
  panel.append(head, bar, refresh, node('div', 'Blocks, logic and results come in the next tasks.', 'color:#666;font-size:13px;'));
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

async function load() {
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
