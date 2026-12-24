// Analytics tab > Forms and connected analytics: run all or chosen analytics of an installed VCEI form on the selected batch.
// Uses the tab's own scope, catalog, runner and result view. No patient form here. PROTOTYPE. Synthetic data only.
(function () {
'use strict';
document.addEventListener('DOMContentLoaded', () => {
  const tab = document.getElementById('tab6'), head = tab && tab.querySelector('.page-head');
  if (!head) return;
  const node = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
  const card = node('details'); card.id = 'cfCard'; card.className = 'an-card';
  const pick = node('select'), parts = node('div'), msg = node('p'), out = node('div'), run = node('button', 'Run selected');
  msg.setAttribute('role', 'status'); run.type = 'button'; run.disabled = true; pick.id = 'cfForm';
  const label = node('label', 'Form '); label.appendChild(pick);
  card.append(node('summary', 'Forms and connected analytics'), node('p', 'Runs on the batch or group selected in this tab, for the active cohort.'), label, parts, run, msg, out);
  head.after(card);

  let forms = [], turn = 0;
  const get = async url => { const r = await fetch(url), j = await r.json().catch(() => null); if (!r.ok || !j || !j.success) throw new Error((j && j.error) || `HTTP ${r.status}`); return j; };
  async function parts_() {
    const mine = ++turn, f = forms.find(x => x.id === pick.value);
    parts.textContent = ''; out.textContent = ''; run.disabled = true; msg.textContent = '';
    if (!f) { msg.textContent = 'No installed form or published analytic. An administrator can sync and install in the Marketplace.'; return; }
    if (!f.module) { msg.textContent = 'This form has no connected cohort analytics.'; return; }
    const q = new URLSearchParams(Object.entries(anScope()).filter(([k]) => k === 'batchId' || k === 'batchGroup'));
    const all = (await get('/api/analytics/catalog?' + q)).analytics.filter(a => a.id.startsWith(f.module.replace(/-/g, '_') + '_')
      && (!f.only || f.only.some(x => a.id === `${f.module.replace(/-/g, '_')}_${x}`)));
    if (mine !== turn) return;
    if (!all.length || (f.only && all.length < f.only.length)) { msg.textContent = 'The connected analytics are not installed or are switched off.'; return; }
    if (f.missing) msg.textContent = `Partial. Not covered: ${f.missing}`;
    for (const a of all) { const l = node('label'), c = node('input'); l.style.display = 'block'; c.type = 'checkbox'; c.checked = true; c.value = a.id; l.append(c, ` ${a.title || a.id}`); parts.appendChild(l); }
    run.disabled = false;
  }
  async function load() {
    try {
      forms = (await get('/api/forms')).forms;
      const old = pick.value; pick.textContent = '';
      for (const f of forms) { const o = node('option', f.title + (f.draft ? ' (draft)' : '')); o.value = f.id; pick.appendChild(o); }
      if (forms.some(f => f.id === old)) pick.value = old;
      await parts_();
    } catch (e) { msg.textContent = e.message; }
  }
  run.addEventListener('click', async () => {
    const ids = [...parts.querySelectorAll('input:checked')].map(c => c.value);
    if (!ids.length) { msg.textContent = 'Tick at least one analytic.'; return; }
    run.disabled = true; out.textContent = ''; msg.textContent = 'Running...';
    try {
      for (const id of ids) {
        const r = await anPost('/api/analytics/catalog/run', Object.assign({ id, mode: 'v4', args: {} }, anScope()));
        out.insertAdjacentHTML('beforeend', renderRun(r));   // the tab's own renderer, which escapes all text
      }
      msg.textContent = 'Done (method V4).';
    } catch (e) { msg.textContent = e.message; }
    finally { run.disabled = false; }
  });
  card.addEventListener('toggle', () => { if (card.open) load(); });
  pick.addEventListener('change', () => parts_().catch(e => { msg.textContent = e.message; }));
});
})();
