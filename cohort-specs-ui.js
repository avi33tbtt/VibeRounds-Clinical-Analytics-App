// Measures a cohort can feed, screen (S7.09c4c). Card under "Existing Cohorts": choose a cohort, see per analytics spec how many of its patients are ready,
// partial or missing (GET /api/cohorts/:id/specs, read-only, counts only). Nothing is computed from the data here and nothing is stored in the browser. Text only (textContent).
// Self-test: cohort-specs-ui.test.js and the browser check cohort-specs.check.py.
(function () {
'use strict';
const el = id => document.getElementById(id);
const node = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };
const WORDS = { ready: 'ready', partial: 'partial', missing: 'missing', refused: 'cannot be used' };
let token = 0;
const say = t => { el('csMsg').textContent = t; };

async function loadCohorts() {
  const sel = el('csCohort'); clear(sel);
  try {
    const r = await fetch('/api/cohorts'), j = await r.json().catch(() => null);
    if (r.status === 401) { location.assign('/login'); return; }
    const list = (r.ok && j && Array.isArray(j.cohorts)) ? j.cohorts : [];
    for (const c of list) { const o = node('option', c.name); o.value = String(c.id); sel.appendChild(o); }
    el('csCount').disabled = !list.length;
    say(list.length ? '' : 'There are no cohorts yet.');
  } catch (e) { el('csCount').disabled = true; say('Could not reach the server.'); }
}

function draw(res) {
  const box = el('csResult'); clear(box);
  box.appendChild(node('p', `Cohort "${res.cohort.name}": ${res.patients} patient(s).`));
  if (!res.specs.length) { box.appendChild(node('p', 'No measures are installed for the cohort app.')); return; }
  for (const s of res.specs) {
    const card = node('div'); card.className = 'cs-spec';
    card.appendChild(node('h4', `${s.name}${s.draft ? ' (draft)' : ''}`));
    if (s.measure) card.appendChild(node('p', `Measures: ${s.measure.label}.`));
    const parts = Object.keys(WORDS).filter(k => s.counts[k]).map(k => `${WORDS[k]} in ${s.counts[k]}`);
    card.appendChild(node('p', (parts.length ? parts.join(', ') : 'no patients') + '. Nothing is computed from the data.'));
    box.appendChild(card);
  }
  if (!res.demo && res.specs.every(s => s.counts.ready === 0)) box.appendChild(node('p', '(Draft content is hidden unless demo mode is on.)'));
}

async function count() {
  const id = el('csCohort').value, mine = ++token;
  clear(el('csResult'));
  if (!id) { say('Choose a cohort.'); return; }
  el('csCount').disabled = true; say('Counting...');
  try {
    const r = await fetch(`/api/cohorts/${encodeURIComponent(id)}/specs`), j = await r.json().catch(() => null);
    if (mine !== token) return;
    if (r.status === 401) { location.assign('/login'); return; }
    if (!r.ok || !j || !j.success) { say((j && j.error) || `HTTP ${r.status}`); return; }
    draw(j.result); say('Counted. Nothing was stored.');
  } catch (e) { if (mine === token) say('Could not reach the server.'); }
  finally { el('csCount').disabled = false; }
}

document.addEventListener('DOMContentLoaded', () => {
  if (!el('csCount')) return;
  el('csCount').addEventListener('click', count);
  el('csCohort').addEventListener('change', () => { token++; clear(el('csResult')); say(''); });
  el('csCard').addEventListener('toggle', () => { if (el('csCard').open) loadCohorts(); });
});
})();
