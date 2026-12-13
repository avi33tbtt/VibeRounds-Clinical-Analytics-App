// Pattern Builder tab (task P1): shell and the "Selected cohort" bar. Fills #tab11. No dependencies. Text only (textContent).
// Talks to GET /api/pbuilder/context and /api/pbuilder/dictionary, to the existing POST /api/snomed/dictionary/build and /api/snomed/hierarchy/load, and (P2d) to /api/terminology/* for big files (folder list, upload, background load jobs). The cohort is re-read whenever the tab is opened and when the window gets focus again,
// so the bar never shows a cohort that was changed on the Analytics tab. Nothing is stored in the browser.
// P3: Method V1-V5 and the Enrich domains (V3 / V5) are the Analytics tab's own controls (input[name=analyticsMode], input.anEnrichDom): this tab reads them
// when it opens and writes any change back to them, so the two tabs always agree. GET /api/pbuilder/mode gives the "N of M uncoded records recovered" hint.
(function () {
'use strict';
const PANEL = 'tab11';
let token = 0, dtoken = 0, ttoken = 0, dict = null, term = null, busy = false, tfiles = null, tfilesErr = '', tjob = null, tpoll = null, tlast = null, tup = false, filesOpen = false;
const ONLINE_KEY = 'vr.sq.online';   // the same stored setting as the SNOMED query builder modal
const MAX_TEXT = 6 * 1024 * 1024;     // the small-file path sends the file as JSON text, capped at 6 MB; bigger files use the server folder (P2d)
const getOnline = () => { try { return localStorage.getItem(ONLINE_KEY) === '1'; } catch (e) { return false; } };
const setOnline = v => { try { localStorage.setItem(ONLINE_KEY, v ? '1' : '0'); } catch (e) { /* applies this session only */ } };
const HTTP = async (method, url, body) => { const r = await fetch(url, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); if (r.status === 401) { location.assign('/login'); throw new Error('sign in required'); } const j = await r.json().catch(() => null); if (!r.ok || !j || !j.success) throw new Error((j && j.error) || 'HTTP ' + r.status); return j; };

const node = (tag, text, css) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (css) n.style.cssText = css; return n; };
const clear = n => { while (n.firstChild) n.removeChild(n.firstChild); };

// ---- P3: method V1-V5 and enrichment domains (shared with the Analytics tab) ----
const MODES = [['v1', 'V1 · Text', ''], ['v2', 'V2 · Codes', ''], ['v3', 'V3 · Enriched codes', 'Source codes plus approved enrichment codes. No dates.'], ['v4', 'V4 · Codes + time', ''], ['v5', 'V5 · Enriched codes + time', 'Source codes plus approved enrichment codes, combined with dates.']];
const MODE_INFO = {
  v1: 'V1 - Text matching: searches narratives and display text. No codes or dates; handles synonyms and simple negations ("denies", "no history of").',
  v2: 'V2 - Codes: uses the SNOMED CT / LOINC / RxNorm identifiers of the source data. No dates are used.',
  v3: 'V3 - Enriched codes: source codes plus approved enrichment codes for uncoded text (domains chosen under Enrich; default: conditions). No dates are used.',
  v4: 'V4 - Codes + time: source codes combined with onset / effective / prescribed / encounter dates (incidence, windows, time-to-event, trends).',
  v5: 'V5 - Enriched codes + time: source plus approved enrichment codes (domains chosen under Enrich; default: conditions) combined with dates.' };
const DOMS = [['dx', 'Conditions'], ['rx', 'Medications'], ['ob', 'Labs / vitals'], ['pr', 'Procedures'], ['al', 'Allergies'], ['im', 'Immunizations']];
let mode = 'v1', enrich = ['dx'], mtoken = 0;
const isEnriched = m => m === 'v3' || m === 'v5';
const aRadios = () => [...document.querySelectorAll('input[name="analyticsMode"]')];
const aBoxes = () => [...document.querySelectorAll('input.anEnrichDom')];
// read the Analytics tab's choice (when its controls are on the page); otherwise keep what this tab has
function pullShared() {
  const r = aRadios().find(x => x.checked); if (r && MODES.some(m => m[0] === r.value)) mode = r.value;
  const b = aBoxes(); if (b.length) enrich = b.filter(x => x.checked).map(x => x.value);
}
// write this tab's choice to the Analytics tab and let its own handler (refreshModeUI) run
function pushShared() {
  const r = aRadios().find(x => x.value === mode); if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
  for (const b of aBoxes()) b.checked = enrich.includes(b.value);
}
function paintMode() {
  const box = document.getElementById('pbMode'); if (!box) return;
  clear(box);
  const row = node('div', undefined, 'display:flex;gap:14px;align-items:center;flex-wrap:wrap;font-size:13px;');
  row.append(node('strong', 'Method'));
  for (const [v, label, tip] of MODES) {
    const l = node('label', undefined, 'display:flex;align-items:center;gap:4px;cursor:pointer;'); if (tip) l.title = tip;
    const i = document.createElement('input'); i.type = 'radio'; i.name = 'pbMode'; i.value = v; i.checked = v === mode;
    i.addEventListener('change', () => { mode = v; pushShared(); paintMode(); loadHint(); });
    l.append(i, document.createTextNode(label)); row.append(l);
  }
  box.append(row, node('div', MODE_INFO[mode], 'margin-top:8px;padding:8px 10px;border-radius:6px;font-size:13px;background:#f5f5f5;'));
  if (isEnriched(mode)) {
    const er = node('div', undefined, 'display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:8px;font-size:13px;');
    er.id = 'pbEnrichBox'; er.append(node('strong', 'Enrich'));
    for (const [d, label] of DOMS) {
      const l = node('label', undefined, 'display:flex;align-items:center;gap:4px;cursor:pointer;');
      const c = document.createElement('input'); c.type = 'checkbox'; c.className = 'pbEnrichDom'; c.value = d; c.checked = enrich.includes(d);
      c.addEventListener('change', () => { enrich = [...document.querySelectorAll('input.pbEnrichDom')].filter(x => x.checked).map(x => x.value); pushShared(); loadHint(); });
      l.append(c, document.createTextNode(label)); er.append(l);
    }
    const all = node('a', 'all / none', 'font-size:12px;'); all.href = '#';
    all.addEventListener('click', e => { e.preventDefault(); enrich = enrich.length === DOMS.length ? [] : DOMS.map(x => x[0]); pushShared(); paintMode(); loadHint(); });
    er.append(all);
    const hint = node('div', '', 'margin-top:6px;font-size:13px;color:#444;'); hint.id = 'pbHint'; hint.setAttribute('aria-live', 'polite');
    box.append(er, hint);
  }
}
const setHint = t => { const h = document.getElementById('pbHint'); if (h) h.textContent = t || ''; };
// "N of M uncoded records recovered by enrichment" for the ticked domains in the active cohort (server reuses the Analytics coverage numbers)
async function loadHint() {
  if (!isEnriched(mode)) return;
  if (!enrich.length) { setHint('No domain ticked: ' + mode.toUpperCase() + ' gives the same result as ' + (mode === 'v3' ? 'V2' : 'V4') + '.'); return; }
  const my = ++mtoken; setHint('Counting uncoded records…');
  try {
    const j = await HTTP('GET', '/api/pbuilder/mode?mode=' + mode + '&enrich=' + encodeURIComponent(enrich.join(',')));
    if (my !== mtoken) return;
    setHint(j.hint ? j.hint.text : '');
  } catch (e) { if (my === mtoken) setHint('Could not count the uncoded records: ' + e.message); }
}
function build(panel) {
  clear(panel);
  const bar = node('div', 'Loading the selected cohort…', 'padding:10px 14px;border-radius:8px;font-size:13px;margin:10px 0;border:1px solid #ddd;');
  bar.id = 'pbCohortBar'; bar.setAttribute('aria-live', 'polite');
  const refresh = node('button', 'Refresh'); refresh.id = 'pbRefresh'; refresh.type = 'button'; refresh.style.cssText = 'margin:0 0 10px;padding:6px 12px;cursor:pointer;';
  refresh.addEventListener('click', load);
  const head = node('h3', 'Pattern Builder'); head.style.margin = '8px 0';
  const box = node('div', undefined, 'border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:10px 0;'); box.id = 'pbDict';
  const tbox = document.createElement('details'); tbox.id = 'pbTerm'; tbox.style.cssText = 'border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:10px 0;';
  const mbox = node('div', undefined, 'border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:10px 0;'); mbox.id = 'pbMode';
  const blocks = node('div'); blocks.id = 'pbBlocks';
  panel.append(head, bar, refresh, mbox, box, tbox, blocks, node('div', 'Logic and results come in the next tasks.', 'color:#666;font-size:13px;'));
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
  const go = node('button', 'Build / Refresh'); go.id = 'pbDictBuild'; go.type = 'button'; go.style.cssText = 'margin:10px 8px 0 0;padding:6px 12px;cursor:pointer;'; go.disabled = busy || !dict.canBuild; go.addEventListener('click', buildDict);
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

async function buildDict() {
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
  box.append(node('div', 'Files up to 6 MB load here. Bigger release files: use "Files on the server" below. WHO ICD-10 loads through the CSV option (code,name,parent_code). Loading needs the import password.', 'color:#666;font-size:12px;margin-top:4px;'));
  const lm = node('div', undefined, 'font-size:13px;margin-top:6px;'); lm.id = 'pbLoadMsg'; lm.setAttribute('aria-live', 'polite'); box.append(lm);
  paintFiles(box);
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
  try { const j = await HTTP('GET', '/api/pbuilder/terminology'); if (my !== ttoken) return; term = j; try { tfiles = await HTTP('GET', '/api/terminology/files'); tfilesErr = ''; } catch (e) { tfiles = null; tfilesErr = e.message; } if (my !== ttoken) return; paintTerm(); }
  catch (e) { if (my !== ttoken) return; term = null; clear(box); box.append(node('summary', 'Terminology', 'font-weight:bold;'), node('div', 'Could not read the terminology status: ' + e.message, 'color:#b00020;font-size:13px;margin-top:6px;')); }
}

async function loadFile() {
  const l = LOADS.find(x => x.id === document.getElementById('pbLoadKind').value), f = (document.getElementById('pbLoadFile').files || [])[0];
  const replace = document.getElementById('pbLoadReplace').checked;
  if (l.file !== false) { if (!f) { tsay('pbLoadMsg', 'Choose a file first.'); return; } if (f.size > MAX_TEXT) { tsay('pbLoadMsg', 'This file is over 6 MB. Use "Files on the server" below: upload it there, then load it in the background.'); return; } }
  busy = true; paintTerm(); tsay('pbLoadMsg', 'Loading… please wait.'); let msg;
  try {
    const text = l.file === false ? undefined : await f.text();
    const j = l.kind === 'hier' ? await HTTP('POST', '/api/snomed/hierarchy/load', { format: l.format, text, replace }) : await HTTP('POST', '/api/codedict/load', { sys: l.sys, format: l.format, text, replace });
    msg = 'Loaded: ' + Object.entries(j.counts || j.loaded || j).filter(([k, v]) => typeof v === 'number').map(([k, v]) => v + ' ' + k).join(', ') + '.';
  } catch (e) { msg = 'Load failed: ' + e.message; }
  busy = false; await loadTerm(); tsay('pbLoadMsg', msg); loadDict();
}

// ---- Files on the server (P2d): big release files from the terminology folder, upload with progress, background load with progress and cancel ----
const mb = n => (n / 1048576 >= 10 ? Math.round(n / 1048576) : Math.round(n / 104857.6) / 10) + ' MB';
const HELP = [
  ['SNOMED CT', 'RF2 release (sct2_Relationship_Snapshot and sct2_Description_Snapshot-en)', 'your national release centre, or UMLS: https://www.nlm.nih.gov/healthit/snomedct/'],
  ['ICD-10-CM', 'icd10cm_order_YYYY.txt (inside the "code descriptions" zip)', 'CDC / CMS: https://www.cdc.gov/nchs/icd/icd-10-cm/files.html'],
  ['LOINC', 'Loinc.csv (inside the LOINC table zip; free registration)', 'https://loinc.org/downloads/'],
  ['RxNorm', 'RXNCONSO.RRF then RXNREL.RRF (inside the full release zip)', 'NLM / UMLS: https://www.nlm.nih.gov/research/umls/rxnorm/docs/rxnormfiles.html'],
  ['WHO ICD-10', 'no release file here: make a CSV with code,name,parent and load it as "Generic CSV"', 'your national or WHO source']
];
function paintFiles(box) {
  const d = document.createElement('details'); d.id = 'pbFiles'; d.style.cssText = 'margin-top:12px;'; d.open = filesOpen || !!(tjob || tlast || tup); d.addEventListener('toggle', () => { filesOpen = d.open; });
  d.append(node('summary', 'Files on the server (big release files)', 'cursor:pointer;font-weight:bold;'));
  if (!tfiles) { d.append(node('div', tfilesErr ? 'Could not read the terminology folder: ' + tfilesErr : 'Reading the terminology folder…', 'font-size:13px;margin-top:6px;color:#b00020;')); box.append(d); return; }
  d.append(node('div', 'Put the release files in the server folder "' + tfiles.dir + '" (or upload them here). Large files load in the background, gz files are read directly, and a release .zip is read without unpacking it. Nothing is kept in the repository.', 'color:#555;font-size:12px;margin:6px 0;'));
  // rows: one per file, or per usable member of a zip
  const rows = []; for (const f of tfiles.files) { if (f.members) for (const m of f.members) rows.push({ file: f.name, member: m.member, type: m.type, size: f.size, label: f.name + ' > ' + m.member }); else rows.push({ file: f.name, member: null, type: f.type, size: f.size, label: f.name }); }
  const line = node('div', undefined, 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px;');
  const fsel = document.createElement('select'); fsel.id = 'pbTfFile'; fsel.setAttribute('aria-label', 'File in the terminology folder');
  if (!rows.length) { const o = document.createElement('option'); o.textContent = '(no files yet)'; o.value = ''; fsel.append(o); }
  rows.forEach((r, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = r.label + ' (' + mb(r.size) + ')'; fsel.append(o); });
  const tsel = document.createElement('select'); tsel.id = 'pbTfType'; tsel.setAttribute('aria-label', 'Type of file');
  const none = document.createElement('option'); none.value = ''; none.textContent = 'Choose the type…'; tsel.append(none);
  for (const [k, v] of Object.entries(tfiles.types)) { const o = document.createElement('option'); o.value = k; o.textContent = v.label; tsel.append(o); }
  const ssel = document.createElement('select'); ssel.id = 'pbTfSys'; ssel.setAttribute('aria-label', 'Code system for a CSV file');
  for (const k of tfiles.csvSystems) { const o = document.createElement('option'); o.value = k; o.textContent = k === 'snomed' ? 'SNOMED CT (links child,parent)' : k; ssel.append(o); }
  const det = node('span', undefined, 'font-size:12px;color:#555;'); det.id = 'pbTfDetected';
  const sync = () => { const r = rows[Number(fsel.value)]; if (r) tsel.value = r.type || ''; ssel.style.display = tsel.value === 'csv' ? '' : 'none'; det.textContent = r ? (r.type ? 'detected: ' + tfiles.types[r.type].label + ' (please confirm)' : 'type not recognised: choose it') : ''; };
  fsel.addEventListener('change', sync); tsel.addEventListener('change', () => { ssel.style.display = tsel.value === 'csv' ? '' : 'none'; });
  line.append(fsel, tsel, ssel, det); d.append(line); sync();
  const l2 = node('div', undefined, 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;');
  const rel = document.createElement('input'); rel.id = 'pbTfRelease'; rel.placeholder = 'release label, e.g. INT 2025-01'; rel.maxLength = 120; rel.setAttribute('aria-label', 'Release label');
  const lic = document.createElement('input'); lic.id = 'pbTfLicence'; lic.placeholder = 'licence note'; lic.maxLength = 300; lic.style.minWidth = '14em'; lic.setAttribute('aria-label', 'Licence note');
  const rp = document.createElement('input'); rp.type = 'checkbox'; rp.id = 'pbTfReplace'; const rl = node('label', ' replace what is loaded for this system'); rl.prepend(rp);
  const go = node('button', 'Load in the background'); go.id = 'pbTfGo'; go.type = 'button'; go.disabled = !!tjob || !rows.length; go.addEventListener('click', () => startLoad(rows));
  l2.append(rel, lic, rl, go); d.append(l2);
  // job progress
  const jb = node('div', undefined, 'margin-top:8px;font-size:13px;'); jb.id = 'pbTfJob'; jb.setAttribute('aria-live', 'polite'); d.append(jb);
  const cb = node('button', 'Cancel the load'); cb.id = 'pbTfCancel'; cb.type = 'button'; cb.style.cssText = 'margin-top:4px;display:none;'; cb.addEventListener('click', cancelLoad); d.append(cb);
  // upload
  d.append(node('div', 'Upload a file into the folder', 'font-weight:bold;margin-top:12px;'));
  const l3 = node('div', undefined, 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;');
  const uf = document.createElement('input'); uf.type = 'file'; uf.id = 'pbTfUpload'; uf.setAttribute('aria-label', 'File to upload');
  const uo = document.createElement('input'); uo.type = 'checkbox'; uo.id = 'pbTfOverwrite'; const ul = node('label', ' replace the file if it exists'); ul.prepend(uo);
  const ug = node('button', 'Upload'); ug.id = 'pbTfUp'; ug.type = 'button'; ug.disabled = tup; ug.addEventListener('click', uploadFile);
  const pr = document.createElement('progress'); pr.id = 'pbTfProgress'; pr.max = 100; pr.value = 0; pr.style.display = 'none';
  l3.append(uf, ul, ug, pr); d.append(l3);
  d.append(node('div', 'Upload limit: ' + mb(tfiles.maxUploadBytes) + '. Allowed names: letters, digits, dot, dash, underscore; ending .txt .csv .tsv .rrf .gz .zip. Uploading and loading need the import password.', 'color:#666;font-size:12px;margin-top:4px;'));
  const um = node('div', undefined, 'font-size:13px;margin-top:4px;'); um.id = 'pbTfUpMsg'; um.setAttribute('aria-live', 'polite'); d.append(um);
  // where to get the files
  const hb = document.createElement('details'); hb.id = 'pbTfHelp'; hb.style.marginTop = '10px'; hb.append(node('summary', 'Where do I get the files?', 'cursor:pointer;'));
  hb.append(node('div', 'Licences differ by country and by file: check the licence on the source site before you download or use a file. The app bundles no terminology files.', 'font-size:12px;color:#555;margin:6px 0;'));
  for (const [sysName, what, where] of HELP) { const p = node('div', undefined, 'font-size:13px;margin:3px 0;'); p.append(node('b', sysName + ': '), document.createTextNode(what + '. Source: '));
    const m = where.match(/https:\/\/\S+/); if (m) { p.append(document.createTextNode(where.slice(0, m.index))); const a = node('a', m[0]); a.href = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer'; p.append(a); } else p.append(document.createTextNode(where)); hb.append(p); }
  d.append(hb);
  if (tlast) showJob(d.querySelector('#pbTfJob'), tlast);
  box.append(d);
  if (tjob) { go.disabled = true; cb.style.display = ''; }
}
function showJob(el, j) {
  if (!el) return; clear(el);
  const bytesNote = j.phase === 'checking file' && j.size ? ' (' + Math.min(100, Math.round(100 * j.bytes / j.size)) + '%)' : '';
  const head = j.status === 'running' ? 'Loading ' + j.file + (j.member ? ' > ' + j.member : '') + ': ' + j.phase + bytesNote : j.status === 'done' ? 'Loaded ' + j.file + '.' : j.status === 'cancelled' ? 'Load cancelled. Nothing was changed.' : 'Load failed: ' + j.error;
  el.append(node('div', head, j.status === 'failed' ? 'color:#b00020;' : j.status === 'done' ? 'color:#2e7d32;font-weight:bold;' : ''));
  el.append(node('div', j.lines + ' lines read, ' + (j.names || 0) + ' names, ' + (j.links || 0) + ' links, ' + (j.skipped || 0) + ' skipped, ' + Math.round(j.elapsedMs / 1000) + ' s', 'color:#555;font-size:12px;'));
  if (j.checks) for (const c of j.checks) el.append(node('div', c, 'font-size:13px;'));
}
async function startLoad(rows) {
  const r = rows[Number(document.getElementById('pbTfFile').value)], type = document.getElementById('pbTfType').value, say = t => tsay('pbTfJob', t);
  if (!r) { say('Choose a file first.'); return; } if (!type) { say('Confirm the type of the file first.'); return; }
  const body = { file: r.file, member: r.member || undefined, type, sys: type === 'csv' ? document.getElementById('pbTfSys').value : undefined, replace: document.getElementById('pbTfReplace').checked, release: document.getElementById('pbTfRelease').value, licence: document.getElementById('pbTfLicence').value };
  tlast = null; say('Starting…');
  try { const j = await HTTP('POST', '/api/terminology/load', body); tjob = j.job; } catch (e) { say('Could not start: ' + e.message); return; }
  paintTerm(); pollJob();
}
function pollJob() {
  clearTimeout(tpoll);
  tpoll = setTimeout(async () => {
    if (!tjob) return;
    try {
      const j = (await HTTP('GET', '/api/terminology/jobs/' + encodeURIComponent(tjob.id))).job;
      if (j.status === 'running') { tjob = j; showJob(document.getElementById('pbTfJob'), j); pollJob(); return; }
      tlast = j; tjob = null; await loadTerm(); loadDict();
    } catch (e) { tlast = { status: 'failed', error: e.message, file: tjob ? tjob.file : '', lines: 0, elapsedMs: 0 }; tjob = null; paintTerm(); }
  }, 700);
}
async function cancelLoad() { if (!tjob) return; try { await HTTP('POST', '/api/terminology/cancel', { id: tjob.id }); } catch (e) { tsay('pbTfJob', 'Could not cancel: ' + e.message); } }
async function uploadFile() {
  const f = (document.getElementById('pbTfUpload').files || [])[0], msg = t => tsay('pbTfUpMsg', t);
  if (!f) { msg('Choose a file first.'); return; }
  if (tfiles && f.size > tfiles.maxUploadBytes) { msg('This file is larger than the limit of ' + mb(tfiles.maxUploadBytes) + '.'); return; }
  const over = document.getElementById('pbTfOverwrite').checked, bar = document.getElementById('pbTfProgress');
  try { await HTTP('POST', '/api/terminology/upload?check=1', {}); } catch (e) { msg('Upload not started: ' + e.message); return; }   // asks for the import password first, so a big file is not sent in vain
  let pw = ''; try { pw = sessionStorage.getItem('vrImportPw') || ''; } catch (e) { /* none */ }
  tup = true; bar.style.display = ''; bar.value = 0; document.getElementById('pbTfUp').disabled = true; msg('Uploading…');
  const res = await new Promise(resolve => {
    const x = new XMLHttpRequest(); x.open('POST', '/api/terminology/upload?name=' + encodeURIComponent(f.name) + (over ? '&overwrite=1' : ''));
    x.setRequestHeader('Content-Type', 'application/octet-stream'); if (pw) x.setRequestHeader('X-Import-Password', pw);
    x.upload.onprogress = ev => { if (ev.lengthComputable) { bar.value = Math.round(100 * ev.loaded / ev.total); msg('Uploading… ' + mb(ev.loaded) + ' of ' + mb(ev.total)); } };
    x.onload = () => { let j = null; try { j = JSON.parse(x.responseText); } catch (e) { /* not JSON */ } resolve(x.status < 300 && j && j.success ? { ok: true } : { ok: false, error: (j && j.error) || 'HTTP ' + x.status }); };
    x.onerror = () => resolve({ ok: false, error: 'connection lost' }); x.send(f);
  });
  tup = false; bar.style.display = 'none';
  if (!res.ok) { document.getElementById('pbTfUp').disabled = false; msg('Upload failed: ' + res.error); return; }
  await loadTerm(); tsay('pbTfUpMsg', 'Uploaded ' + f.name + ' (' + mb(f.size) + '). Choose it in the list above and confirm the type.');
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
  pullShared(); paintMode(); loadHint();   // P3: same choice as the Analytics tab; the hint follows the active cohort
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
if (typeof module !== 'undefined') module.exports = { _paint: paint, _modes: MODES };
})();
