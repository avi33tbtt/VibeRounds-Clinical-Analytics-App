// Check case files, screen (S3.09c). Card in the Import data tab: choose one or more EMR case files (each a FHIR Bundle of ONE patient), see which disease modules
// apply to each (POST /api/case-file/check, one call per file, nothing stored), then optionally hand the same files to the existing import below, which puts
// them in one batch (the data-use box, batch name and import password work as before; the server refuses the batch name emr).
// S7.09c3: also lists which analytics specs (what can be measured) the checked files can feed, counted over the files. Nothing is computed here.
// One patient only shows which modules apply: cohort results need many patients. Text only (textContent). Nothing is stored in the browser.
// Self-test: the browser check in the tracker row (S3.09c) and case-file-ui.test.js.
(function () {
'use strict';
const el = id => document.getElementById(id);
const node = (tag, text) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };
const MAX_BYTES = 2 * 1024 * 1024, MAX_FILES = 50;   // 2 MB is the route's limit
const FIT = { complete: 'all the data is there', partial: 'some of the data is there' };
let files = [], busy = false, token = 0;

const STATE_WORDS = { ready: 'ready', partial: 'partial', missing: 'missing', refused: 'cannot be used' };
const say = t => { el('cfMsg').textContent = t; };
const modText = r => r.modules.map(m => `${m.title} (${FIT[m.fit] || m.fit}${m.draft ? ', draft' : ''})`).join('; ');

async function checkOne(f) {
  if (f.size > MAX_BYTES) return { error: 'larger than 2 MB' };
  let bundle;
  try { bundle = JSON.parse(await f.text()); } catch (e) { return { error: 'not valid JSON' }; }
  try {
    const r = await fetch('/api/case-file/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bundle) });
    const j = await r.json().catch(() => null);
    if (r.status === 401) { location.assign('/login'); return { error: 'sign in required' }; }
    if (!r.ok || !j || !j.success) return { error: (j && j.error) || `HTTP ${r.status}` };
    return { result: j.result, specs: j.specs };
  } catch (e) { return { error: 'could not reach the server' }; }
}

// Per spec, over the checked files: how many are ready, partial, missing (S7.09c3). Text only.
function drawSpecs(rows) {
  const box = el('cfSpecs'); clear(box);
  const ok = rows.filter(r => !r.error && r.specs && Array.isArray(r.specs.specs));
  if (!ok.length) return;
  const by = new Map();
  for (const r of ok) for (const s of r.specs.specs) {
    const e = by.get(s.id) || { name: s.name, draft: s.draft, measure: s.measure, counts: { ready: 0, partial: 0, missing: 0, refused: 0 } };
    e.counts[s.state]++; by.set(s.id, e);
  }
  if (!by.size) { box.appendChild(node('p', 'No measures are installed for the cohort app.')); return; }
  box.appendChild(node('p', `Measures the checked files can feed (${ok.length} file(s)):`));
  for (const e of by.values()) {
    const card = node('div'); card.className = 'cf-spec';
    card.appendChild(node('h4', `${e.name}${e.draft ? ' (draft)' : ''}`));
    if (e.measure) card.appendChild(node('p', `Measures: ${e.measure.label}.`));
    card.appendChild(node('p', Object.keys(STATE_WORDS).filter(k => e.counts[k]).map(k => `${STATE_WORDS[k]} in ${e.counts[k]}`).join(', ') + '. Nothing is computed from the files.'));
    box.appendChild(card);
  }
  if (!ok[0].specs.demo && ok.every(r => r.specs.counts.ready === 0)) box.appendChild(node('p', '(Draft content is hidden unless demo mode is on.)'));
}

async function check() {
  if (busy) return;
  const picked = Array.from(el('cfFiles').files || []);
  const mine = ++token;
  clear(el('cfResult')); clear(el('cfSpecs')); el('cfImport').hidden = true; files = [];
  if (!picked.length) { say('Choose one or more files.'); return; }
  if (picked.length > MAX_FILES) { say(`Choose at most ${MAX_FILES} files at a time.`); return; }
  busy = true; el('cfCheck').disabled = true;
  const rows = [];
  try {
    for (let i = 0; i < picked.length; i++) {
      say(`Checking file ${i + 1} of ${picked.length}...`);
      rows.push(Object.assign({ name: picked[i].name }, await checkOne(picked[i])));
      if (mine !== token) return;
    }
  } finally { busy = false; el('cfCheck').disabled = false; }
  files = picked;
  const table = node('table'), line = (cells, tag) => { const tr = node('tr'); for (const c of cells) { const td = node(tag || 'td', c); td.style.textAlign = 'left'; td.style.padding = '2px 10px 2px 0'; tr.appendChild(td); } table.appendChild(tr); };
  line(['File', 'Disease modules that apply'], 'th');
  const count = new Map();
  for (const r of rows) {
    if (r.error) { line([r.name, 'Not checked: ' + r.error]); continue; }
    line([r.name, r.result.modules.length ? modText(r.result) : 'none']);
    for (const m of r.result.modules) count.set(m.title, (count.get(m.title) || 0) + 1);
  }
  const box = el('cfResult');
  box.appendChild(table);
  const ok = rows.filter(r => !r.error).length;
  box.appendChild(node('p', count.size ? `Across ${ok} checked file(s): ` + [...count].map(([t, n]) => `${t} in ${n}`).join(', ') + '. One patient only shows which modules apply; cohort results need many patients.' : `No disease module applies to the ${ok} checked file(s).`));
  const w = rows.find(r => !r.error && r.result.withoutSlice && r.result.withoutSlice.length);
  if (w) box.appendChild(node('p', `Not covered yet (no slice): ${w.result.withoutSlice.join(', ')}.`));
  drawSpecs(rows);
  el('cfImport').hidden = false;
  say(`Checked ${picked.length} file(s). Nothing was stored.`);
}

// Hands the checked files to the existing import (#fileInput). Nothing is sent and the data-use box is not ticked for the person.
function toImport() {
  const input = el('fileInput');
  if (!files.length || !input || typeof DataTransfer === 'undefined') { say('The import is not available here.'); return; }
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  const box = el('dataAttest');
  if (box) { box.scrollIntoView({ block: 'center' }); box.focus(); }
  say(`${files.length} file(s) are in the import list below. Tick the data-use confirmation, press Extract and normalize, then import: all files go into one batch.`);
}

document.addEventListener('DOMContentLoaded', () => {
  if (!el('cfCheck')) return;
  el('cfCheck').addEventListener('click', check);
  el('cfImport').addEventListener('click', toImport);
  el('cfFiles').addEventListener('change', () => { token++; files = []; clear(el('cfResult')); clear(el('cfSpecs')); el('cfImport').hidden = true; say(''); });
});
})();
