// Pattern block palette (task P5b). Fills #pbBlocks on the Patterns tab. Text nodes only, never HTML strings.
// A grouped palette from the one block catalog (GET /api/pbuilder/blocks, which is pattern-blocks.js plus availability counted in the cohort).
// A coded block (condition, lab, medication, procedure, allergy, immunization) mounts the shared VRCodePicker for its domain with that block's
// systems and default systems (the person's saved choice per domain wins). Blocks with no data say "needs data". A coded block whose dictionary is
// not built or is stale says "Build dictionary first" with a button that runs the same build as the Dictionary panel (POST /api/snomed/dictionary/build).
// The blocks live in memory here (getBlocks()); saving and running are P6 to P8.
(function (root) {
  'use strict';
  const CODED = ['condition', 'lab', 'medication', 'procedure', 'allergy', 'immunization'];
  // what the picker already owns, so the parameter form does not repeat it (P5c adds pick / abnormal for labs)
  const PICKER_PARAMS = new Set(['codes', 'match', 'active_only', 'value_op', 'value', 'unit', 'pick', 'abnormal']);
  const ONLINE_KEY = 'vr.sq.online';   // the same stored setting as the query builder modal and the Dictionary panel
  const modeOf = doc => { const r = doc.querySelector('input[name="pbMode"]:checked') || doc.querySelector('input[name="analyticsMode"]:checked'); return r ? r.value : 'v1'; };

  function mount(el, opts) {
    opts = opts || {};
    const doc = el.ownerDocument, win = doc.defaultView || root;
    const f = opts.fetchFn || (typeof fetch === 'function' ? fetch.bind(root) : null);
    const Picker = opts.picker || root.VRCodePicker;
    const S = { cat: null, dict: null, status: null, blocks: [], uid: 0, error: '', busy: '', note: '', token: 0 };
    const node = (tag, text, css) => { const n = doc.createElement(tag); if (text !== undefined && text !== null) n.textContent = text; if (css) n.style.cssText = css; return n; };
    const http = async (method, url, body) => {
      if (!f) throw new Error('fetch is not available');
      const r = await f(url, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
      if (r.status === 401 && win.location && win.location.assign) win.location.assign('/login');
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || j.success === false) throw new Error((j && j.error) || 'HTTP ' + r.status);
      return j;
    };
    const getOnline = () => { try { return win.localStorage.getItem(ONLINE_KEY) === '1'; } catch (x) { return false; } };
    const catalog = () => (S.cat ? S.cat.groups.flatMap(g => g.blocks) : []);
    const def = id => catalog().find(b => b.id === id) || null;
    const domRow = b => (S.dict && S.dict.domains || []).find(d => d.key === b.view) || null;
    const scope = () => (S.dict && S.dict.build) || {};

    const head = node('div', undefined, 'display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;');
    head.append(node('strong', 'Blocks'), node('span', 'Pick a block, then choose its codes. Counts are patients in the selected cohort.', 'color:#666;font-size:12px;'));
    const msg = node('div', undefined, 'font-size:13px;margin:6px 0;'); msg.setAttribute('aria-live', 'polite');
    const palette = node('div', undefined, 'margin:8px 0;'); palette.setAttribute('data-pb', 'palette');
    const list = node('div'); list.setAttribute('data-pb', 'blocks');
    const box = node('div', undefined, 'border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:10px 0;');
    box.append(head, msg, palette, list); el.appendChild(box);

    function say(t, bad) { msg.textContent = t || ''; msg.style.color = bad ? '#b00020' : ''; }

    // ---- palette --------------------------------------------------------------------------------------------------
    function paintPalette() {
      palette.textContent = '';
      if (!S.cat) return;
      const mode = modeOf(doc);
      for (const g of S.cat.groups) {
        const row = node('div', undefined, 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:4px 0;');
        row.append(node('span', g.group, 'min-width:110px;font-size:12px;font-weight:600;color:#555;'));
        for (const b of g.blocks) {
          const inMode = b.modes.includes(mode), ok = b.available && inMode;
          const btn = node('button', b.label); btn.type = 'button'; btn.setAttribute('data-block', b.id); btn.style.cssText = 'padding:4px 10px;cursor:' + (ok ? 'pointer' : 'not-allowed') + ';' + (ok ? '' : 'opacity:.55;');
          btn.disabled = !ok;
          btn.title = !b.available ? 'Needs data: ' + b.needsText + '. Nothing like it was found in this cohort.' : !inMode ? 'Not available in ' + mode.toUpperCase() + ' (' + b.modes.map(m => m.toUpperCase()).join(', ') + ' only).' : b.fhir + (b.systems.length ? ' · ' + b.systems.join(', ') : '');
          btn.addEventListener('click', () => addBlock(b.id));
          row.append(btn);
          if (!b.available) row.append(node('span', 'needs data', 'font-size:11px;color:#b45309;'));
        }
        palette.append(row);
      }
      if (S.cat.unavailable && S.cat.unavailable.length) palette.append(node('div', 'Not buildable today: ' + S.cat.unavailable.map(u => u.label + ' (' + u.why + ')').join(' '), 'font-size:11px;color:#777;margin-top:4px;'));
    }

    // ---- block cards ----------------------------------------------------------------------------------------------
    function addBlock(id) {
      const b = def(id); if (!b) return;
      S.blocks.push({ uid: ++S.uid, id, values: {}, picked: null, picker: null });
      paintBlocks();
    }
    function removeBlock(uid) {
      const x = S.blocks.find(y => y.uid === uid); if (x && x.picker) x.picker.destroy();
      S.blocks = S.blocks.filter(y => y.uid !== uid); paintBlocks();
    }
    function paramInput(inst, p) {
      const wrap = node('label', undefined, 'display:flex;flex-direction:column;gap:2px;font-size:12px;');
      wrap.append(node('span', p.label));
      const cur = inst.values[p.name];
      let i;
      if (p.type === 'select') {
        i = node('select');
        if (!p.multiple && p.default === undefined) { const o = node('option', 'Any'); o.value = ''; i.append(o); }
        for (const v of p.options) { const o = node('option', v); o.value = v; if ((cur !== undefined ? cur : p.default) === v) o.selected = true; i.append(o); }
        if (p.multiple) i.multiple = true;
        i.addEventListener('change', () => { inst.values[p.name] = p.multiple ? [...i.selectedOptions].map(o => o.value) : i.value; });
      } else if (p.type === 'boolean') {
        i = node('input'); i.type = 'checkbox'; i.checked = cur !== undefined ? !!cur : !!p.default;
        i.addEventListener('change', () => { inst.values[p.name] = i.checked; });
      } else if (p.type === 'number') {
        i = node('input'); i.type = 'number'; i.min = p.min; i.max = p.max; i.step = 'any'; i.style.width = '110px';
        i.value = cur !== undefined ? cur : (p.default !== undefined ? p.default : '');
        i.addEventListener('input', () => { const n = Number(i.value); inst.values[p.name] = i.value === '' || !Number.isFinite(n) ? undefined : Math.min(p.max, Math.max(p.min, n)); });
      } else {
        i = node('input'); i.type = 'text'; i.maxLength = p.maxLength || 100; i.value = cur !== undefined ? cur : '';
        i.addEventListener('input', () => { inst.values[p.name] = i.value; });
      }
      i.setAttribute('data-param', p.name); i.setAttribute('aria-label', p.label); wrap.append(i); return wrap;
    }
    function paramForm(inst, b, mode) {
      const ps = b.params.filter(p => (!p.modes || p.modes.includes(mode)) && !(CODED.includes(b.id) && PICKER_PARAMS.has(p.name)));
      if (!ps.length) return null;
      const row = node('div', undefined, 'display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;');
      for (const p of ps) row.append(paramInput(inst, p));
      return row;
    }
    function buildDictionaryBox(b, why) {
      const d = domRow(b), row = node('div', undefined, 'margin-top:8px;padding:8px 10px;border-radius:6px;background:#fff8e1;border:1px solid #ffe082;font-size:13px;');
      row.setAttribute('data-pb', 'build-first');
      row.append(node('strong', 'Build dictionary first. '), doc.createTextNode(why + ' '));
      const go = node('button', d && d.built ? 'Rebuild ' + b.label + ' dictionary' : 'Build ' + (d ? d.label : b.view) + ' dictionary'); go.type = 'button'; go.setAttribute('data-act', 'build-dict');
      go.style.cssText = 'padding:4px 10px;cursor:pointer;'; go.disabled = !!S.busy || !(S.dict && S.dict.canBuild);
      go.addEventListener('click', () => buildDictionary(b.view));
      row.append(go);
      if (S.dict && !S.dict.canBuild) row.append(node('div', S.dict.blockedReason, 'color:#b45309;font-size:12px;margin-top:4px;'));
      return row;
    }
    function paintBlocks() {
      for (const x of S.blocks) if (x.picker) { x.picker.destroy(); x.picker = null; }
      list.textContent = '';
      const mode = modeOf(doc);
      if (!S.blocks.length) { list.append(node('div', 'No blocks yet. Click one above to add it.', 'color:#777;font-size:13px;')); return; }
      for (const inst of S.blocks) {
        const b = def(inst.id); if (!b) continue;
        const card = node('div', undefined, 'border:1px solid #ccc;border-radius:8px;padding:10px 12px;margin:8px 0;background:#fff;');
        card.setAttribute('data-block-card', b.id);
        const top = node('div', undefined, 'display:flex;justify-content:space-between;align-items:baseline;gap:8px;');
        const title = node('div'); title.append(node('strong', b.label), node('span', '  ' + b.group + ' · ' + b.fhir, 'font-size:12px;color:#666;'));
        const rm = node('button', 'Remove'); rm.type = 'button'; rm.setAttribute('data-act', 'remove'); rm.style.cssText = 'padding:2px 8px;cursor:pointer;'; rm.addEventListener('click', () => removeBlock(inst.uid));
        top.append(title, rm); card.append(top);
        if (!b.available) card.append(node('div', 'Needs data: ' + b.needsText + '. This cohort has none, so the block cannot be used.', 'margin-top:8px;color:#b45309;font-size:13px;'));
        else if (!b.modes.includes(mode)) card.append(node('div', 'Not available in ' + mode.toUpperCase() + '. Switch the method above.', 'margin-top:8px;color:#b45309;font-size:13px;'));
        else if (CODED.includes(b.id)) {
          const d = domRow(b);
          if (!d || !d.built) card.append(buildDictionaryBox(b, 'The ' + (d ? d.label.toLowerCase() : b.view) + ' dictionary has not been built for this population.'));
          else if (d.stale) card.append(buildDictionaryBox(b, 'The ' + d.label.toLowerCase() + ' dictionary is stale: ' + d.staleReason + '.'));
          else {
            const host = node('div'); card.append(host);
            if (Picker) inst.picker = Picker.mount(host, {
              domain: b.view, status: S.status, scope, systems: b.systems, defaultOn: b.defaultSystems, storageKey: 'vr.pb.sys.' + b.view, online: getOnline, fetchFn: f,
              initial: inst.picked ? { sys: inst.picked.sys, mode: inst.picked.mode, status: inst.picked.status, concepts: inst.picked.concepts, value: inst.picked.value } : undefined,
              onChange: st => { inst.picked = st; }
            });
            else card.append(node('div', 'The code picker did not load.', 'color:#b00020;font-size:13px;'));
          }
        }
        const form = b.available && b.modes.includes(mode) ? paramForm(inst, b, mode) : null;
        if (form) card.append(form);
        list.append(card);
      }
    }

    async function buildDictionary(domain) {
      if (!S.dict || !S.dict.canBuild) return;
      S.busy = domain; paintBlocks(); say('Building the dictionary… this can take a minute on a large population.');
      let m = '', bad = false;
      try { const j = await http('POST', '/api/snomed/dictionary/build', Object.assign({ domains: [domain] }, S.dict.build)); m = 'Built: ' + (j.built || []).map(x => x.label + ' (' + x.concepts + ' concepts, ' + x.inData + ' in data)').join('; ') + '.'; }
      catch (e) { m = 'Build failed: ' + e.message; bad = true; }
      S.busy = ''; await load(true); say(m, bad);
      const r = doc.getElementById('pbRefresh'); if (r && !bad) r.click();   // the Dictionary panel above shows the new build too
    }

    async function load(keepBlocks) {
      const my = ++S.token;
      try {
        const [cat, dict, status] = await Promise.all([http('GET', '/api/pbuilder/blocks'), http('GET', '/api/pbuilder/dictionary'), http('GET', '/api/snomed/status')]);
        if (my !== S.token) return;
        S.cat = cat; S.dict = dict; S.status = status; S.error = '';
        // saved picks survive a refresh of the status; pickers are remounted against the new status
        say('');
      } catch (e) { if (my !== S.token) return; S.cat = null; S.error = e.message; say('Could not load the blocks: ' + e.message, true); palette.textContent = ''; return; }
      paintPalette(); paintBlocks();
    }
    // the method (V1 to V5) decides which blocks and parameters apply
    const onMode = e => { if (e.target && e.target.matches && e.target.matches('input[name="pbMode"], input[name="analyticsMode"]')) { paintPalette(); paintBlocks(); } };
    doc.addEventListener('change', onMode);
    paintBlocks();

    return {
      load, getBlocks: () => S.blocks.map(x => ({ id: x.id, values: Object.assign({}, x.values), picked: x.picked })),
      addBlock, removeBlock, destroy() { doc.removeEventListener('change', onMode); for (const x of S.blocks) if (x.picker) x.picker.destroy(); if (box.parentNode) box.parentNode.removeChild(box); }
    };
  }

  function init() {
    const doc = root.document, host = doc && doc.getElementById('pbBlocks'); if (!host || !root.VRCodePicker) return;
    const api = mount(host, {});
    root.VRBlocks = api;
    const tab = doc.querySelector('.tab[data-tab="tab11"]'), panel = doc.getElementById('tab11');
    if (tab) tab.addEventListener('click', () => api.load());
    root.addEventListener('focus', () => { if (panel && panel.classList.contains('active')) api.load(); });
    api.load();
  }
  const out = { mount, CODED };
  if (typeof module !== 'undefined' && module.exports) module.exports = out; else { root.VRBlockPalette = out; if (root.document) { if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', init); else init(); } }
})(typeof window !== 'undefined' ? window : globalThis);
