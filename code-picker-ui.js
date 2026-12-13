// Shared code picker (task P5a, stage 1). window.VRCodePicker.mount(el, { domain, scope, onChange, status, storageKey, fetchFn })
// One coded block: system toggles, search box (200 ms debounce), result list, chips, match type, status, lab value filter, expansion preview.
// Talks to the same routes as the "Build Code Query" modal: GET /api/snomed/status, GET /api/snomed/search, POST /api/snomed/expand.
// Builds the page with text nodes only, never from HTML strings. The "Build Code Query" modal in index.html mounts one picker per rule (stage 2).
// P5b: opts.systems (code system keys this block may search, e.g. ['snomed','icd10']; cvx is shown as 'other') and opts.defaultOn (ticked when the person has no saved choice).
// Optional hooks for a host that owns the code system choice (the modal): hostSystem (no toggle row; the host calls setSystem), initial { sys, mode, status, concepts, value },
// useDict(sys) and online() (host decides whether dictionary / online suggestions are asked for), ready() (false holds the match count back, e.g. while the dictionary is refreshed).
(function (root) {
  'use strict';
  const SYS_UI = [['snomed', 'SNOMED CT'], ['icd10', 'ICD-10'], ['loinc', 'LOINC'], ['rxnorm', 'RxNorm'], ['other', 'Other']];
  const DEFAULT_ON = ['snomed', 'loinc', 'rxnorm'];
  const MODES = [['exact', 'Exact match'], ['descendants', 'Include descendants'], ['ancestors', 'Include ancestors']];
  const STATUS_DOMAINS = ['dx', 'rx', 'al'];
  const VALUE_OPS = [['', 'Any result'], ['>', '>'], ['>=', '>='], ['<', '<'], ['<=', '<='], ['=', '='], ['between', 'between']];
  const uiSys = k => (k === 'cvx' ? 'other' : k), sysParam = u => (u === 'other' ? 'other,cvx' : u);
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const sameC = (a, b) => a.code === b.code && (a.sys || '') === (b.sys || '');

  function mount(el, opts) {
    opts = opts || {};
    const doc = el.ownerDocument, f = opts.fetchFn || (typeof fetch === 'function' ? fetch.bind(root) : null);
    const S = { domain: opts.domain || 'dx', status: opts.status || null, sysOn: new Set(), sys: '', mode: 'exact', stat: 'any', concepts: [], hits: null, exp: null, expError: null,
      q: '', open: false, value: { op: '', v: '', v2: '', unit: '' }, showCodes: false, sseq: 0, eseq: 0, online: false, note: '' };
    const ini = opts.initial || {};
    if (ini.sys) S.sys = ini.sys;
    if (ini.mode) S.mode = ini.mode;
    if (ini.status === 'active') S.stat = 'active';
    if (Array.isArray(ini.concepts)) S.concepts = ini.concepts.map(c => ({ code: c.code, display: c.display || '', sys: c.sys || '' }));
    if (ini.value) Object.assign(S.value, ini.value);
    if (typeof opts.online === 'boolean') S.online = opts.online;
    const onlineOn = () => (typeof opts.online === 'function' ? !!opts.online() : S.online);
    let qt = null, et = null, dead = false;
    const scope = () => (typeof opts.scope === 'function' ? opts.scope() : opts.scope) || {};
    const e = (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const api = async (url, init) => {
      if (!f) throw new Error('fetch is not available');
      const r = await f(url, init), j = await r.json().catch(() => null);
      if (!r.ok || !j || j.success === false) throw new Error((j && j.error) || 'HTTP ' + r.status);
      return j;
    };
    const dom = () => (S.status && S.status.domains && S.status.domains[S.domain]) || null;
    // /api/snomed/status gives systems as objects ({ sys, label, inData, ... }); a plain string list is accepted too
    const domSystems = () => ((dom() && dom().systems) || []).map(x => (x && typeof x === 'object' ? x.sys : x)).filter(Boolean);
    const allowed = u => !Array.isArray(opts.systems) || opts.systems.map(uiSys).includes(u);
    const sysLabel = k => (S.status && S.status.systems && S.status.systems[k]) || k;
    const hierOK = u => !!u && !!S.status && (S.status.hierarchySystems || []).includes(u);
    const loadSaved = () => { try { const v = JSON.parse(root.localStorage.getItem(opts.storageKey || 'vr.sq.codeSystems') || 'null'); return Array.isArray(v) ? v : null; } catch (x) { return null; } };
    const save = () => { if (opts.storageKey) { try { root.localStorage.setItem(opts.storageKey, JSON.stringify([...S.sysOn])); } catch (x) { /* storage may be blocked */ } } };
    // systems this block can search: ticked, and present in the domain's dictionary
    const avail = () => { const have = new Set(domSystems().map(uiSys)); return SYS_UI.filter(u => allowed(u[0]) && S.sysOn.has(u[0]) && (have.size === 0 || have.has(u[0]))); };
    const ensureSys = () => { if (opts.hostSystem) { if (!hierOK(S.sys)) S.mode = 'exact'; return; } const a = avail(); if (!a.some(x => x[0] === S.sys)) { S.sys = a.length ? a[0][0] : ''; S.concepts = []; S.hits = null; S.exp = null; } if (!hierOK(S.sys)) S.mode = 'exact'; };
    const state = () => ({ domain: S.domain, sys: S.sys, mode: S.mode, status: STATUS_DOMAINS.includes(S.domain) ? S.stat : 'any', concepts: S.concepts.map(c => ({ code: c.code, display: c.display, sys: c.sys })),
      value: S.domain === 'ob' ? Object.assign({}, S.value) : null, expansion: S.exp });
    const changed = () => { if (!dead && typeof opts.onChange === 'function') opts.onChange(state()); };

    const box = e('div', 'vrcp'); box.setAttribute('data-vrcp', '1');
    const sysRow = e('div', 'vrcp-systems'), msg = e('div', 'vrcp-msg'), searchRow = e('div', 'vrcp-search'), results = e('div', 'vrcp-results'),
      chips = e('div', 'vrcp-chips'), matchRow = e('div', 'vrcp-match'), valueRow = e('div', 'vrcp-value'), expEl = e('div', 'vrcp-exp');
    const input = e('input', 'vrcp-q'); input.type = 'search'; input.setAttribute('data-f', 'q'); input.setAttribute('aria-label', 'Search by name or code'); input.autocomplete = 'off';
    searchRow.appendChild(input); results.hidden = true;
    box.append(sysRow, msg, searchRow, results, chips, matchRow, valueRow, expEl);
    el.appendChild(box);

    function renderSystems() {
      sysRow.textContent = '';
      if (opts.hostSystem) { sysRow.hidden = true; return; }
      const have = new Set(domSystems().map(uiSys));
      SYS_UI.filter(u => allowed(u[0]) && (!have.size || have.has(u[0]))).forEach(u => {
        const l = e('label', 'vrcp-check'), c = e('input'); c.type = 'checkbox'; c.value = u[0]; c.checked = S.sysOn.has(u[0]);
        c.addEventListener('change', () => { if (c.checked) S.sysOn.add(u[0]); else S.sysOn.delete(u[0]); save(); ensureSys(); S.q = ''; input.value = ''; paint(); changed(); });
        l.append(c, doc.createTextNode(' ' + u[1])); sysRow.appendChild(l);
      });
    }
    function renderMatch() {
      matchRow.textContent = '';
      const sel = e('select'); sel.setAttribute('data-f', 'mode'); sel.setAttribute('aria-label', 'Match type');
      const ok = hierOK(S.sys);
      MODES.forEach(m => { const o = e('option', null, m[1]); o.value = m[0]; if (m[0] !== 'exact' && !ok) o.disabled = true; if (m[0] === S.mode) o.selected = true; sel.appendChild(o); });
      sel.addEventListener('change', () => { S.mode = sel.value; S.exp = null; renderExp(); refreshExp(); changed(); });
      matchRow.appendChild(sel);
      // never silently downgrade: say why descendants / ancestors are off
      const badge = e('span', 'vrcp-badge', ok ? 'hierarchy' : 'exact only');
      matchRow.appendChild(badge);
      if (!ok && S.sys) matchRow.appendChild(e('span', 'vrcp-dim', ' ' + sysLabel(S.sys === 'other' ? 'cvx' : S.sys) + ' has no hierarchy loaded, so only exact matches are possible.'));
      if (STATUS_DOMAINS.includes(S.domain)) {
        const st = e('select'); st.setAttribute('data-f', 'status'); st.setAttribute('aria-label', 'Status');
        [['any', 'Any status'], ['active', 'Active only']].forEach(m => { const o = e('option', null, m[1]); o.value = m[0]; if (m[0] === S.stat) o.selected = true; st.appendChild(o); });
        st.addEventListener('change', () => { S.stat = st.value === 'active' ? 'active' : 'any'; changed(); });
        matchRow.appendChild(st);
      }
    }
    function renderChips() {
      chips.textContent = '';
      S.concepts.forEach(x => {
        const c = e('span', 'vrcp-chip', (x.display || x.code) + ' '); c.appendChild(e('code', null, x.code));
        if (x.sys) c.appendChild(e('span', 'vrcp-dim', ' ' + sysLabel(x.sys)));
        const b = e('button', null, 'x'); b.type = 'button'; b.setAttribute('data-act', 'unpick'); b.setAttribute('aria-label', 'Remove ' + (x.display || x.code));
        b.addEventListener('click', () => { S.concepts = S.concepts.filter(y => !sameC(y, x)); renderChips(); renderHits(); refreshExp(); changed(); });
        c.appendChild(b); chips.appendChild(c);
      });
    }
    function renderHits() {
      results.textContent = '';
      if (!S.hits || !S.open) { results.hidden = true; return; }
      if (!S.hits.length) results.appendChild(e('div', 'vrcp-empty', 'Nothing in this dictionary matches. Try another word or a code.'));
      S.hits.forEach(h => {
        const picked = S.concepts.some(x => sameC(x, { code: h.code, sys: h.sys }));
        const b = e('button', 'vrcp-res' + (picked ? ' is-picked' : '')); b.type = 'button'; b.setAttribute('data-act', 'pick'); b.setAttribute('data-code', h.code);
        b.appendChild(e('span', 'vrcp-res-name', h.display || '(no name)'));
        const meta = e('span', 'vrcp-res-meta'); meta.appendChild(e('code', null, h.code));
        meta.appendChild(doc.createTextNode(' ' + (h.sysLabel || sysLabel(h.sys)) + ' '));
        meta.appendChild(doc.createTextNode(h.inData ? plural(h.patients || 0, 'patient') + (h.patientsRollup && h.patientsRollup !== h.patients ? ' (' + h.patientsRollup + ' with roll-up)' : '') : h.fromOnline ? 'online server, not in your data' : h.fromDict ? 'dictionary only, not in your data' : 'not in your data'));
        if (h.fromOnline) meta.appendChild(e('span', 'vrcp-badge', 'online'));
        meta.appendChild(e('span', 'vrcp-badge', hierOK(h.sys || S.sys) ? 'hierarchy' : 'exact only'));
        b.appendChild(meta);
        b.addEventListener('click', () => { if (!S.concepts.some(x => sameC(x, { code: h.code, sys: h.sys }))) S.concepts.push({ code: h.code, display: h.display || '', sys: h.sys || '' }); closeList(); renderChips(); refreshExp(); changed(); });
        results.appendChild(b);
      });
      results.hidden = false;
    }
    function renderValue() {
      valueRow.textContent = '';
      if (S.domain !== 'ob') return;
      const op = e('select'); op.setAttribute('data-f', 'vop'); op.setAttribute('aria-label', 'Value filter');
      VALUE_OPS.forEach(m => { const o = e('option', null, m[1]); o.value = m[0]; if (m[0] === S.value.op) o.selected = true; op.appendChild(o); });
      op.addEventListener('change', () => { S.value.op = op.value; renderValue(); changed(); });
      valueRow.appendChild(op);
      if (!S.value.op) return;
      const num = (k, label) => { const i = e('input'); i.type = 'number'; i.step = 'any'; i.value = S.value[k]; i.setAttribute('data-f', k); i.setAttribute('aria-label', label); i.addEventListener('input', () => { S.value[k] = i.value; changed(); }); return i; };
      valueRow.appendChild(num('v', 'Value'));
      if (S.value.op === 'between') valueRow.appendChild(num('v2', 'Upper value'));
      const units = ((S.exp && S.exp.units) || []).filter(x => x.unit);
      if (S.exp && !units.some(x => x.unit === S.value.unit)) S.value.unit = units.length === 1 ? units[0].unit : '';
      const un = e('select'); un.setAttribute('data-f', 'unit'); un.setAttribute('aria-label', 'Unit');
      const ph = e('option', null, !S.concepts.length ? 'Pick a test first' : !S.exp ? 'Checking...' : units.length ? 'Choose unit' : 'No unit in your data'); ph.value = ''; ph.disabled = true; if (!S.value.unit) ph.selected = true; un.appendChild(ph);
      units.forEach(x => { const o = e('option', null, x.unit + ' (' + x.results + ')'); o.value = x.unit; if (x.unit === S.value.unit) o.selected = true; un.appendChild(o); });
      un.addEventListener('change', () => { S.value.unit = un.value; renderValue(); changed(); });
      valueRow.appendChild(un);
      const rows = (S.exp && S.exp.units) || [];
      const skipped = S.value.unit ? rows.filter(x => x.unit !== S.value.unit).reduce((a, x) => a + x.results, 0) : 0;
      if (skipped) valueRow.appendChild(e('span', 'vrcp-dim', ' ' + plural(skipped, 'result') + ' in another or no unit will not be compared'));
    }
    function renderExp() {
      expEl.textContent = '';
      const d = S.exp, links = S.status && S.status.hierarchy && S.status.hierarchy.links;
      if (S.expError) { expEl.appendChild(e('span', 'vrcp-bad', S.expError)); return; }
      if (!S.concepts.length) { expEl.appendChild(e('span', 'vrcp-dim', 'Pick at least one concept to see what it matches in your data.')); return; }
      if (!d) { expEl.appendChild(e('span', 'vrcp-dim', 'Checking...')); return; }
      if (!d.total) {
        let why = '';
        if (S.mode === 'exact' && (d.selectedNotInData || []).length) why = ' That concept is not coded directly in your data. Try "Include descendants".';
        else if (S.mode !== 'exact' && !links) why = ' No hierarchy is loaded, so only exact matches are possible.';
        else if (S.mode !== 'exact') why = ' Nothing in your data sits ' + (S.mode === 'descendants' ? 'under' : 'above') + ' these concepts in the loaded hierarchy.';
        expEl.appendChild(e('span', 'vrcp-bad', 'No matching codes in your data.')); expEl.appendChild(doc.createTextNode(why)); return;
      }
      expEl.appendChild(doc.createTextNode('Matches ' + d.total + ' ' + (d.total === 1 ? 'code' : 'codes') + ' in your data' + (d.extra > 0 ? ' (' + d.extra + ' beyond what you picked)' : '') + '. '));
      const t = e('button', 'vrcp-link', S.showCodes ? 'Hide codes' : 'Show codes'); t.type = 'button'; t.setAttribute('data-act', 'toggle-exp'); t.setAttribute('aria-expanded', String(S.showCodes));
      t.addEventListener('click', () => { S.showCodes = !S.showCodes; renderExp(); }); expEl.appendChild(t);
      if (d.noHierarchy && d.noHierarchy.length) expEl.appendChild(e('div', 'vrcp-dim', d.noHierarchy.map(x => x.label).join(', ') + ' has no hierarchy yet, so its codes here are matched exactly (descendants / ancestors apply to SNOMED CT only).'));
      if (S.showCodes) {
        const ul = e('ul', 'vrcp-codes');
        (d.codes || []).slice(0, 60).forEach(x => { const li = e('li', null, (x.display || '(no name)') + ' '); li.appendChild(e('code', null, x.code)); li.appendChild(e('span', 'vrcp-dim', ' ' + plural(x.patients || 0, 'patient'))); ul.appendChild(li); });
        if (d.total > 60) ul.appendChild(e('li', 'vrcp-dim', 'and ' + (d.total - 60) + ' more'));
        expEl.appendChild(ul);
      }
    }
    function paint() { renderSystems(); renderMatch(); renderChips(); renderHits(); renderValue(); renderExp(); msg.textContent = S.note || ''; input.disabled = !S.sys; input.placeholder = S.sys ? 'Search ' + sysLabel(S.sys === 'other' ? 'cvx' : S.sys) + ' by name or code' : 'Tick a code system'; }

    async function runSearch() {
      if (!S.sys) { S.hits = null; renderHits(); return; }
      const my = ++S.sseq, dictOn = typeof opts.useDict === 'function' ? !!opts.useDict(S.sys) : (S.status.dictionaries || []).some(d => uiSys(d.sys) === S.sys);
      try {
        const d = await api('/api/snomed/search?domain=' + S.domain + '&q=' + encodeURIComponent(S.q) + '&limit=40&system=' + encodeURIComponent(sysParam(S.sys)) + (dictOn ? '&dict=1' : '') + (onlineOn() ? '&online=1' : '') + qs(scope()));
        if (my !== S.sseq || dead) return;
        S.hits = d.concepts || []; S.note = d.onlineError ? 'Online suggestions: ' + d.onlineError + '. Local suggestions are still shown.' : ''; msg.textContent = S.note; renderHits();
      } catch (x) { results.textContent = ''; results.appendChild(e('div', 'vrcp-empty vrcp-bad', x.message)); results.hidden = !S.open; }
    }
    const qs = o => Object.keys(o).filter(k => o[k]).map(k => '&' + encodeURIComponent(k) + '=' + encodeURIComponent(o[k])).join('');
    function refreshExp() {
      clearTimeout(et);
      et = setTimeout(async () => {
        if (dead) return;
        if (!S.concepts.length) { S.exp = null; S.expError = null; renderExp(); renderValue(); return; }
        if (!Object.keys(scope()).length) { S.exp = null; S.expError = 'Choose the population first.'; renderExp(); renderValue(); return; }
        if (typeof opts.ready === 'function' && !opts.ready()) { S.exp = null; S.expError = null; renderExp(); renderValue(); return; }
        const my = ++S.eseq;
        try {
          const d = await api('/api/snomed/expand', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({ domain: S.domain, codes: S.concepts.map(x => ({ code: x.code, system: x.sys || '' })), mode: S.mode, units: S.domain === 'ob' }, scope())) });
          if (my !== S.eseq || dead) return; S.exp = d; S.expError = null;
        } catch (x) { if (my !== S.eseq) return; S.exp = null; S.expError = x.message; }
        renderExp(); renderValue(); changed();
      }, 120);
    }
    // The list is an overlay, so it must get out of the way: it closes on a pick, a click elsewhere, Escape or Tab, and opens again on click or typing.
    const closeList = () => { S.open = false; results.hidden = true; };
    const openList = () => { if (S.open && !results.hidden) return; S.open = true; if (S.hits) renderHits(); else runSearch(); };
    input.addEventListener('input', () => { S.open = true; S.q = input.value; clearTimeout(qt); qt = setTimeout(runSearch, 200); });
    input.addEventListener('focus', openList);
    input.addEventListener('click', openList);
    box.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && !results.hidden) { ev.stopPropagation(); ev.preventDefault(); closeList(); }
    });
    // keyboard: leaving the search box and its list closes it
    box.addEventListener('focusout', ev => { const to = ev.relatedTarget; if (to && to !== input && !results.contains(to)) closeList(); });
    const outside = ev => { if (ev.target !== input && !results.contains(ev.target)) closeList(); };
    doc.addEventListener('mousedown', outside, true);

    function setStatus(st) {
      S.status = st;
      const saved = (loadSaved() || []).filter(allowed), dflt = (Array.isArray(opts.defaultOn) ? opts.defaultOn : DEFAULT_ON).map(uiSys).filter(allowed);
      S.sysOn = new Set(saved.length ? saved : dflt.length ? dflt : SYS_UI.map(u => u[0]).filter(allowed));
      if (!dom()) S.note = 'This code type has no dictionary yet. Build the dictionary first.';
      ensureSys(); paint();
      if (S.concepts.length) refreshExp();
    }
    if (S.status) setStatus(S.status); else { paint(); api('/api/snomed/status').then(d => { if (!dead) setStatus(d); }).catch(x => { S.note = 'Could not reach the server: ' + x.message; paint(); }); }

    return {
      getState: state,
      setStatus,
      // host mode: the host picked another code system. Picked concepts of the old system are dropped (codes of two systems are never mixed).
      setSystem(u) { if (u === S.sys) return; S.sys = u || ''; S.concepts = []; S.hits = null; S.exp = null; S.expError = null; S.q = ''; input.value = ''; S.value = { op: '', v: '', v2: '', unit: '' }; ensureSys(); paint(); changed(); },
      setDomain(d) { S.domain = d; S.sys = ''; S.concepts = []; S.hits = null; S.exp = null; S.q = ''; input.value = ''; S.value = { op: '', v: '', v2: '', unit: '' }; S.mode = 'exact'; S.stat = 'any'; ensureSys(); paint(); changed(); },
      setOnline(on) { S.online = !!on; S.hits = null; },
      refresh() { S.hits = null; refreshExp(); },
      clearHits() { S.hits = null; },
      destroy() { dead = true; clearTimeout(qt); clearTimeout(et); doc.removeEventListener('mousedown', outside, true); if (box.parentNode) box.parentNode.removeChild(box); }
    };
  }
  const api = { mount, SYS_UI, MODES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VRCodePicker = api;
})(typeof window !== 'undefined' ? window : globalThis);
