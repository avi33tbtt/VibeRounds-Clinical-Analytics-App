// Marketplace install, screen (S3.11c1; S13.06b3: the built-in modules show as installed, "built in", and a removed one is offered again after a Sync). Card in the Import data tab, for administrators: what the last synced Marketplace offers to the Cohort app
// (disease modules, draft or reviewed label), Sync (only when pressed), Install, Off, On, Remove (asks first). Talks to /api/market/* (market-routes.js).
// Adapted from the Case app's market-ui.js. Text only (textContent). Nothing is stored in the browser. Nothing installs by itself.
// Self-test: node --test market-ui.test.js; browser check: python3 market-ui.check.py
(function () {
'use strict';
const el = id => document.getElementById(id);
const node = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };
const KIND = { module: 'Disease' };   // one entry per disease: its module and, where it has one, its rule pack (task D3)
let busy = false, asking = null, last = null, problems = [];

const say = (t, bad) => { const m = el('mkMsg'); m.textContent = t; m.style.color = bad ? '#b00020' : ''; };
const keyOf = x => `${x.kind}|${x.id}`;
const label = x => `${KIND[x.kind] || x.kind}: ${x.title || x.id}`;
const state = x => (x.draft ? 'draft' : 'reviewed');

function button(text, onClick, disabled) {
  const b = node('button', text); b.type = 'button'; b.disabled = !!disabled; b.style.marginRight = '8px'; b.addEventListener('click', onClick); return b;
}

function row(x, installed, isOn) {
  const box = node('div'); box.className = 'mk-item'; box.style.cssText = 'border-top:1px solid #cfd8dc;padding:6px 0;overflow-wrap:anywhere';
  box.appendChild(node('h4', `${label(x)} (${state(x)})`));
  const meta = [`version ${x.version}`, installed ? (installed.on ? 'installed, on' : 'installed, off') : 'not installed'];
  if (installed) meta.push(installed.by === 'built-in' ? `built in, installed on the first start (${installed.at})` : `by ${installed.by} at ${installed.at}`);   // S13.06b3
  box.appendChild(node('p', meta.join('; ') + '.'));
  if (x.includes) {
    const missing = x.includes.filter(id => !isOn(id));
    box.appendChild(node('p', `Combines ${x.includes.join(' and ')}.` + (missing.length ? ` Not used until ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} installed and on.` : '')));
  } else if (x.rules) box.appendChild(node('p', 'Its module and rule pack are installed, switched and removed together.'));
  if (x.newerOffered) box.appendChild(node('p', 'The Marketplace now offers a different version. It is not applied; the pinned version stays.'));
  const p = node('p');
  if (!installed) p.appendChild(button('Install', () => act('install', x)));
  else {
    p.appendChild(button(installed.on ? 'Off' : 'On', () => act(installed.on ? 'off' : 'on', x)));
    if (asking === keyOf(x)) {
      p.appendChild(node('span', ' Remove this item? '));
      p.appendChild(button('Yes, remove', () => act('remove', x)));
      p.appendChild(button('Cancel', () => { asking = null; draw(last); }));
    } else p.appendChild(button('Remove', () => { asking = keyOf(x); draw(last); }));
  }
  box.appendChild(p);
  return box;
}

function draw(j) {
  last = j;
  const box = el('mkList'); clear(box);
  const installed = new Map((j.installed || []).map(i => [keyOf(i), i]));
  const offered = j.offered || [];
  const isOn = id => !!(installed.get(`module|${id}`) || {}).on;
  if (offered.length) for (const x of offered) box.appendChild(row({ ...x }, installed.get(keyOf(x)), isOn));
  const gone = (j.installed || []).filter(i => !offered.some(o => keyOf(o) === keyOf(i)));
  if (gone.length) {
    box.appendChild(node('p', 'Installed, but not in the list the Marketplace offers now:'));
    for (const i of gone) box.appendChild(row({ ...i, newerOffered: false }, i, isOn));
  }
  if (!offered.length && !gone.length) box.appendChild(node('p', 'Nothing is offered or installed.'));
  if (!offered.length && gone.length) box.appendChild(node('p', 'Press Sync to see what the Marketplace offers. A module you remove can be installed again from there.'));   // S13.06b3
  if (j.problems) problems = j.problems;   // from server start; only the list call sends them
  for (const x of problems) box.appendChild(node('p', `Not used: ${x.id}: ${x.error}.`));
}

// fetch with the app's session cookie; a refusal throws with the server's own words
async function api(path, { method, body }) {
  let r;
  try { r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { throw new Error('Could not reach the server.'); }
  const j = await r.json().catch(() => null);
  if (r.status === 401) location.assign('/login');
  if (!r.ok || !j || !j.success) throw Object.assign(new Error((j && j.error) || `HTTP ${r.status}`), { status: r.status, data: j });
  return j;
}

async function call(path, method, body, done) {
  if (busy) return;
  busy = true; for (const b of el('mkCard').querySelectorAll('button')) b.disabled = true;
  try {
    const j = await api(path, { method, body });
    asking = null; draw(j); say(typeof done === 'function' ? done(j) : done);
  } catch (e) {
    if (e.status === 403) { clear(el('mkList')); say('Only an administrator can use the Marketplace.', true); }
    else { if (e.data && Array.isArray(e.data.installed)) draw({ installed: e.data.installed, offered: [] }); say(e.message, true); }
  } finally { busy = false; for (const b of el('mkCard').querySelectorAll('button')) b.disabled = false; }
}

const DONE = { install: 'Installed.', on: 'Switched on.', off: 'Switched off.', remove: 'Removed. It can be installed again from the Marketplace (Sync first).' };
// The server applies a change at once (applied: false if it could not); the analytics list on this page is then read again.
function changed(j, done) {
  if (j.applied === false) return done + ' Applies after the server restarts.';
  if (typeof reloadCatalogUI === 'function') reloadCatalogUI(true);
  if (typeof synLoadDiseases === 'function') synLoadDiseases();   // the generator list too (task L2)
  return done;
}
const act = (a, x) => call('/api/market/' + a, 'POST', { kind: x.kind, id: x.id }, j => changed(j, DONE[a]));
const load = () => call('/api/market/items', 'GET', undefined, 'Read from the last synced copy, checked just now.');
const sync = () => call('/api/market/sync', 'POST', {}, 'Synced and checked. Nothing was installed.');

document.addEventListener('DOMContentLoaded', () => {
  const on = (id, type, fn) => { const n = el(id); if (n) n.addEventListener(type, fn); };
  on('mkSync', 'click', sync);
  on('mkRefresh', 'click', load);
  const card = el('mkCard'); if (card) card.addEventListener('toggle', () => { if (card.open && !last) load(); });
});
})();
