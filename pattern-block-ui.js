// Pattern block palette (task P5b). Fills #pbBlocks on the Patterns tab. Text nodes only, never HTML strings.
// A grouped palette from the one block catalog (GET /api/pbuilder/blocks, which is pattern-blocks.js plus availability counted in the cohort).
// A coded block (condition, lab, medication, procedure, allergy, immunization) mounts the shared VRCodePicker for its domain with that block's
// systems and default systems (the person's saved choice per domain wins). Blocks with no data say "needs data". A coded block whose dictionary is
// not built or is stale says "Build dictionary first" with a button that runs the same build as the Dictionary panel (POST /api/snomed/dictionary/build).
// P6: blocks sit in nested AND / OR groups, any block or group can be NOT, moved (drag, or the "Move to" list) and undone. getModel() gives the query
// model and VRQuery (pattern-query.js) checks it on every change. P11: the "Saved queries" panel saves, opens, exports, imports and deletes queries (routes in pattern-saved.js). The query lives in memory here; "Create query" (P7) shows the SQL the server compiles; "Run" (P8) finds the patients; "Compare" (P12) runs it without and with enrichment.
(function (root) {
  'use strict';
  const CODED = ['condition', 'lab', 'medication', 'procedure', 'allergy', 'immunization'];
  // what the picker already owns, so the parameter form does not repeat it (pick and abnormal are block parameters, P5c)
  const PICKER_PARAMS = new Set(['codes', 'match', 'active_only', 'value_op', 'value', 'unit']);
  const PICKER_OPS = { '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', '=': 'eq', between: 'between' };
  const RELS = [['', 'No time relation'], ['within_days', 'Within N days of'], ['before', 'Before'], ['after', 'After']];
  const group = uid => ({ uid, group: true, op: 'and', neg: false, children: [] });
  const ONLINE_KEY = 'vr.sq.online';   // the same stored setting as the query builder modal and the Dictionary panel
  const modeOf = doc => { const r = doc.querySelector('input[name="pbMode"]:checked') || doc.querySelector('input[name="analyticsMode"]:checked'); return r ? r.value : 'v1'; };

  function mount(el, opts) {
    opts = opts || {};
    const doc = el.ownerDocument, win = doc.defaultView || root;
    const f = opts.fetchFn || (typeof fetch === 'function' ? fetch.bind(root) : null);
    const Picker = opts.picker || root.VRCodePicker;
    const Q = opts.query || root.VRQuery;
    const S = { cat: null, dict: null, status: null, root: group(0), target: 0, undo: [], uid: 0, error: '', busy: '', note: '', token: 0 };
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
    // ---- the tree -----------------------------------------------------------------------------------------------
    // every node with its number (1, 2.1 ...), in page order; the numbers are the ones the validator uses in its messages
    function all(g, path, out) { g = g || S.root; path = path || []; out = out || [{ node: S.root, path: [], parent: null }]; g.children.forEach((c, i) => { const p = path.concat(i + 1); out.push({ node: c, path: p, parent: g }); if (c.group) all(c, p, out); }); return out; }
    const leaves = () => all().filter(x => !x.node.group);
    const find = uid => all().find(x => x.node.uid === uid) || null;
    const inside = (node, uid) => node.uid === uid || (!!node.group && node.children.some(c => inside(c, uid)));
    const levels = node => (node.group ? 1 + Math.max(0, ...node.children.map(levels)) : 1) + (node.neg ? 1 : 0);
    const depthOf = uid => { let d = 0; for (let x = find(uid); x; x = x.parent ? find(x.parent.uid) : null) d += x.node.neg ? 2 : 1; return d; };
    // undo keeps the shape (where each node sits, AND / OR, NOT); the block objects themselves stay, so their codes and values survive
    const shape = () => all().map(x => ({ node: x.node, op: x.node.op, neg: x.node.neg, children: x.node.children && x.node.children.slice() }));
    const remember = () => { S.undo.push(shape()); if (S.undo.length > 50) S.undo.shift(); };
    function undo() {
      const s = S.undo.pop(); if (!s) return;
      for (const x of s) { x.node.neg = x.neg; if (x.node.group) { x.node.op = x.op; x.node.children = x.children.slice(); } }
      if (!find(S.target)) S.target = 0;
      paintBlocks();
    }
    function clearAll() { if (!S.root.children.length) return; remember(); S.root.children = []; S.root.op = 'and'; S.root.neg = false; S.target = 0; paintBlocks(); }
    function move(uid, to) {
      const x = find(uid), g = find(to);
      if (!x || !x.parent || !g || !g.node.group || x.parent === g.node || inside(x.node, to)) return;
      if (depthOf(to) + levels(x.node) > (Q ? Q.LIMITS.depth : 6)) { say('That would nest too deeply.', true); return; }
      remember(); x.parent.children = x.parent.children.filter(c => c !== x.node); g.node.children.push(x.node); say(''); paintBlocks();
    }
    function addGroup(parentUid) {
      const x = find(parentUid === undefined ? S.target : parentUid); if (!x || !x.node.group) return null;
      if (depthOf(x.node.uid) + 1 >= (Q ? Q.LIMITS.depth : 6)) { say('That would nest too deeply.', true); return null; }
      remember(); const g = group(++S.uid); x.node.children.push(g); S.target = g.uid; paintBlocks(); return g.uid;
    }

    // ---- the query model ------------------------------------------------------------------------------------------
    function blockNode(inst, mode) {
      const b = def(inst.id) || { params: [] }, v = inst.values, n = { id: 'n' + inst.uid, block: inst.id };
      const st = inst.picked, has = k => v[k] !== undefined && v[k] !== '' && !(Array.isArray(v[k]) && !v[k].length);
      const inMode = p => !p.modes || p.modes.includes(mode);
      if (CODED.includes(inst.id)) {
        n.codes = ((st && st.concepts) || []).map(c => { const sys = c.sys || (st && st.sys) || ''; return { sys: sys === 'other' && inst.id === 'immunization' ? 'cvx' : sys, code: c.code, display: c.display }; });
        if (st && st.mode && st.mode !== 'exact') n.match = st.mode;
        if (st && st.status === 'active') n.status = 'active';
        const w = st && st.value;
        if (inst.id === 'lab' && w && w.op) n.value = { op: PICKER_OPS[w.op], value: w.op === 'between' ? [w.v, w.v2] : w.v, unit: w.unit };
        if (has('at_least')) n.at_least = v.at_least;
      }
      const cmps = Q ? Q.comparisons(b) : [], paired = new Set(cmps.flatMap(c => [c.op.name, c.num.name]));
      for (const c of cmps) {
        if (CODED.includes(inst.id) || !has(c.num.name)) continue;
        const op = v[c.op.name] || c.op.default;
        n[c.num.name] = { op, value: op === 'between' ? [v[c.num.name], v[c.num.name + '2']] : v[c.num.name] };
      }
      // a setting hidden in this method is left out of the model (it comes back when the method does)
      for (const p of b.params) if (!paired.has(p.name) && !(CODED.includes(inst.id) && PICKER_PARAMS.has(p.name)) && inMode(p) && has(p.name)) n[p.name] = v[p.name];
      if (inst.time && inst.time.rel && Q && Q.DATED.includes(mode)) n.time = Object.assign({ rel: inst.time.rel, anchor: inst.time.anchor ? 'n' + inst.time.anchor : '' }, inst.time.days === '' || inst.time.days === undefined ? {} : { days: inst.time.days });
      return n;
    }
    function getModel() {
      const mode = modeOf(doc);
      const walk = x => { const n = x.group ? { id: x.uid ? 'n' + x.uid : 'root', op: x.op, children: x.children.map(walk) } : blockNode(x, mode); return x.neg ? { id: 'not' + x.uid, op: 'not', children: [n] } : n; };
      return { version: 1, mode, enrich: [...doc.querySelectorAll('input.pbEnrichDom:checked')].map(x => x.value), output: 'patients', root: walk(S.root) };
    }
    const validate = () => (Q ? Q.validate(getModel(), { blocks: catalog() }) : null);
    // P7: the server checks the model again and returns the SQL; it is shown here, not run
    async function createQuery() {
      const model = getModel(), key = JSON.stringify(model);
      S.compiled = key; sqlEl.textContent = 'Creating the query…';
      let j;
      try { j = await http('POST', '/api/pbuilder/compile', { model }); }
      catch (e) { if (S.compiled === key) { sqlEl.textContent = ''; sqlEl.append(node('div', 'Could not create the query: ' + e.message, 'color:#b00020;')); } return; }
      if (S.compiled !== key) return;
      sqlEl.textContent = '';
      sqlEl.append(node('div', j.explain, 'margin:8px 0;'));
      for (const w of j.warnings) sqlEl.append(node('div', w, 'color:#b45309;'));
      const d = node('details', undefined, 'margin-top:6px;'); d.append(node('summary', 'SQL (read only)', 'cursor:pointer;'));
      const values = j.params.map((v, i) => '$' + (i + 1) + ' = ' + (Array.isArray(v) ? v.join(', ') : v)).join('\n');
      const text = j.sql + (values ? '\n\n-- values\n' + values.split('\n').map(l => '-- ' + l.replace(/\s+/g, ' ')).join('\n') : '');
      const pre = node('pre', text, 'max-height:320px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f8fa;border:1px solid #ddd;border-radius:6px;padding:8px;font-size:12px;');
      const copy = node('button', 'Copy', 'padding:3px 10px;cursor:pointer;margin-top:6px;'); copy.type = 'button'; copy.setAttribute('data-act', 'copy-sql');
      copy.addEventListener('click', async () => { try { await win.navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch (e) { copy.textContent = 'Select the text and copy it'; } });
      d.append(copy, pre); sqlEl.append(d);
    }
    // P8: run the query in the active cohort: total, percent, funnel (each block alone), a page of patient ids that open in the patient explorer
    const openPatient = id => {
      const t = doc.querySelector('.tab[data-tab="tab6"]'); if (t) t.click();
      const b = doc.getElementById('anExplorer'); if (b) b.open = true;
      if (typeof win.peOpen === 'function') win.peOpen(id);
    };
    async function runQuery(page) {
      const model = getModel(), key = JSON.stringify(model), c = S.ctx && S.ctx.cohort ? S.ctx.cohort : null;
      S.ran = key; runEl.textContent = 'Running…';
      let j;
      try { j = await http('POST', '/api/pbuilder/run', { model: c ? Object.assign({}, model, { cohortId: c.id }) : model, page: page || 0, pageSize: 25, cohortStamp: c && c.updated_at ? c.updated_at : undefined }); }
      catch (e) { if (S.ran === key) { runEl.textContent = ''; runEl.append(node('div', 'Could not run the query: ' + e.message, 'color:#b00020;')); } return; }
      if (S.ran !== key) return;
      runEl.textContent = '';
      const sum = j.hidden ? j.hidden : j.total + ' patient' + (j.total === 1 ? '' : 's') + (j.percent === null ? '' : ' (' + j.percent + '% of the ' + j.cohortSize + ' in the cohort)');
      const head = node('div', sum, 'font-weight:600;margin:8px 0;'); head.setAttribute('data-pb', 'run-total'); runEl.append(head);
      for (const w of j.warnings || []) runEl.append(node('div', w, 'color:#b45309;'));
      const fun = node('table', undefined, 'border-collapse:collapse;margin:6px 0;'); fun.setAttribute('data-pb', 'funnel');
      fun.append(node('caption', 'Patients each block matches on its own', 'text-align:left;color:#555;font-size:12px;'));
      for (const b of j.blocks) { const tr = node('tr'); tr.append(node('td', b.label, 'padding:2px 12px 2px 0;'), node('td', b.hidden ? 'fewer than the minimum, hidden' : String(b.count), 'padding:2px 0;')); fun.append(tr); }
      runEl.append(fun);
      if (j.ids && j.ids.length) {
        const ids = node('div', undefined, 'display:flex;gap:6px;flex-wrap:wrap;margin:6px 0;'); ids.setAttribute('data-pb', 'run-ids');
        for (const id of j.ids) { const a = node('button', id, 'padding:2px 8px;cursor:pointer;'); a.type = 'button'; a.setAttribute('data-act', 'open-patient'); a.title = 'Open in the patient explorer'; a.addEventListener('click', () => openPatient(id)); ids.append(a); }
        runEl.append(ids);
        if (j.caseApp && j.population) {   // L3c: the same Open in Case app link as the explorer (POST /api/explorer/case-link); at most 20 patients, here the first 20 of this page
          const n = Math.min(20, j.ids.length), ob = node('button', 'Open in Case app (' + (j.ids.length > 20 ? 'first ' : '') + n + ')', 'padding:3px 10px;cursor:pointer;margin:2px 0 6px;'); ob.type = 'button'; ob.setAttribute('data-act', 'open-case');
          ob.title = 'Opens these patients (at most 20) in the Case app, in a new tab. Only the batch name and patient ids go in the link.';
          ob.addEventListener('click', async () => { try { const r = await http('POST', '/api/explorer/case-link', { scope: j.population, ids: j.ids.slice(0, 20) }); win.open(r.url, '_blank', 'noopener'); } catch (e) { ob.textContent = 'Could not open: ' + e.message; } });
          runEl.append(ob);
        }
        const pg = node('div', undefined, 'display:flex;gap:6px;align-items:center;');
        const prev = node('button', 'Previous', 'padding:3px 10px;cursor:pointer;'), next = node('button', 'Next', 'padding:3px 10px;cursor:pointer;');
        prev.type = next.type = 'button'; prev.setAttribute('data-act', 'run-prev'); next.setAttribute('data-act', 'run-next');
        prev.disabled = j.page === 0; next.disabled = !j.hasMore;
        prev.addEventListener('click', () => runQuery(j.page - 1)); next.addEventListener('click', () => runQuery(j.page + 1));
        pg.append(prev, node('span', 'Page ' + (j.page + 1)), next); runEl.append(pg);
      }
      const foot = j.mode.toUpperCase() + (j.enrich && j.enrich.length ? ' with enrichment of ' + j.enrich.join(', ') : '') + ' · data as of ' + j.asOf + ' · ' + j.elapsedMs + ' ms' + (j.cohort ? ' · cohort ' + j.cohort.name : '');
      runEl.append(node('div', foot, 'color:#666;font-size:12px;margin-top:6px;'));
      const make = node('button', 'Create cohort', 'padding:5px 14px;cursor:pointer;margin-top:8px;'); make.type = 'button'; make.setAttribute('data-act', 'new-cohort');
      const form = node('div'); form.setAttribute('data-pb', 'cohort-form');
      make.addEventListener('click', () => cohortForm(form));
      runEl.append(make, form);
    }
    // P12: the same blocks without and with enrichment (V2 and V3, or V4 and V5), counts side by side. Nothing is saved.
    async function compareQuery(pair) {
      const model = getModel(), key = JSON.stringify(model), c = S.ctx && S.ctx.cohort ? S.ctx.cohort : null;
      S.cmp = key; cmpEl.textContent = 'Comparing…';
      let j;
      try { j = await http('POST', '/api/pbuilder/compare', { model: c ? Object.assign({}, model, { cohortId: c.id }) : model, pair, cohortStamp: c && c.updated_at ? c.updated_at : undefined }); }
      catch (e) { if (S.cmp === key) { cmpEl.textContent = ''; cmpEl.append(node('div', 'Could not compare: ' + e.message, 'color:#b00020;')); } return; }
      if (S.cmp !== key) return;
      cmpEl.textContent = '';
      const cell = r => r.hidden ? 'hidden (under the minimum)' : r.total + ' patient' + (r.total === 1 ? '' : 's') + (r.percent === null ? '' : ' (' + r.percent + '%)');
      const tb = node('table', undefined, 'border-collapse:collapse;margin:6px 0;'); tb.setAttribute('data-pb', 'compare-table');
      const hr = node('tr'); for (const h of [j.low.mode.toUpperCase() + ' (no enrichment)', j.high.mode.toUpperCase() + ' (enrichment: ' + j.enrichUsed.join(', ') + ')', 'Difference']) hr.append(node('th', h, 'text-align:left;padding:2px 14px 2px 0;'));
      const dr = node('tr'); dr.append(node('td', cell(j.low), 'padding:2px 14px 2px 0;'), node('td', cell(j.high), 'padding:2px 14px 2px 0;'), node('td', j.difference === null ? 'not shown' : (j.difference > 0 ? '+' : '') + j.difference, 'padding:2px 0;font-weight:600;'));
      tb.append(hr, dr);
      const sum = node('div', j.summary, 'font-weight:600;margin:8px 0 2px;'); sum.setAttribute('data-pb', 'compare-summary');
      cmpEl.append(sum, tb);
      for (const w of j.warnings || []) cmpEl.append(node('div', w, 'color:#b45309;'));
      cmpEl.append(node('div', 'Only approved enrichment codes are used. Cohort ' + (j.cohort ? j.cohort.name + ' (' + j.cohortSize + ' patients)' : 'as selected') + ' · data as of ' + j.asOf + '.', 'color:#666;font-size:12px;'));
    }
    // P8b: save the query as a cohort. The server compiles and checks it again; the preview shows its patient count and fills the description.
    function cohortForm(host) {
      host.textContent = '';
      const model = getModel(), c = S.ctx && S.ctx.cohort ? S.ctx.cohort : null;
      const sent = () => ({ model: c ? Object.assign({}, model, { cohortId: c.id }) : model, scope: scopeSel.value, cohortStamp: c && c.updated_at ? c.updated_at : undefined });
      const field = (label, input) => { const l = node('label', undefined, 'display:flex;flex-direction:column;gap:2px;margin-top:8px;font-size:12px;'); input.setAttribute('aria-label', label); l.append(node('span', label), input); return l; };
      const name = node('input'); name.type = 'text'; name.maxLength = 200; name.setAttribute('data-cohort', 'name');
      const desc = node('textarea'); desc.rows = 3; desc.maxLength = 4000; desc.setAttribute('data-cohort', 'description'); desc.style.width = '100%';
      let typed = false; desc.addEventListener('input', () => { typed = true; });
      const scopeSel = node('select'); scopeSel.setAttribute('data-cohort', 'scope');
      for (const [v, t] of [['narrow', c ? 'Narrow the selected cohort (' + c.name + ')' : 'Narrow the selected cohort'], ['whole', 'Whole population' + (c ? ' (ignores ' + c.name + ')' : '')]]) { const o = node('option', t); o.value = v; scopeSel.append(o); }
      const info = node('details', undefined, 'margin-top:4px;font-size:12px;'); info.setAttribute('data-pb', 'cohort-info');
      const sum = node('summary', '\u24d8 Which patients go into the new cohort?', 'cursor:pointer;color:#1565c0;');
      const selName = c ? '"' + c.name + '"' : 'the selected cohort';
      info.append(sum,
        node('div', 'Narrow the selected cohort (default): builds on top of ' + selName + '. A patient must meet the criteria of ' + selName + ' AND this pattern.', 'margin-top:4px;'),
        node('div', 'Whole population: starts from all patients in the population (batch or batch group) that ' + selName + ' belongs to. Only this pattern applies; the criteria of ' + selName + ' are ignored, so the count can be larger than the run\u2019s.', 'margin-top:4px;'),
        node('div', 'Either way the new cohort stays in the same population, ' + selName + ' is not changed, and the new cohort becomes the active one.', 'margin-top:4px;'));
      const line = node('div', '', 'margin-top:8px;'); line.setAttribute('data-pb', 'cohort-preview'); line.setAttribute('aria-live', 'polite');
      const save = node('button', 'Create cohort and make it active', 'padding:5px 14px;cursor:pointer;margin-top:8px;'); save.type = 'button'; save.setAttribute('data-act', 'save-cohort'); save.disabled = true;
      const note = node('div', 'The new cohort becomes the active cohort. It is live: patients are matched again whenever it is used, while the dates in the query stay as of today’s data. It does not follow the method chosen on the Analytics tab.', 'color:#666;font-size:12px;margin-top:6px;');
      let seq = 0, expected;
      const say2 = (t, bad) => { line.textContent = t; line.style.color = bad ? '#b00020' : ''; };
      async function preview() {
        const my = ++seq; save.disabled = true; say2('Checking the patients…');
        try {
          const j = await http('POST', '/api/pbuilder/cohort/preview', sent());
          if (my !== seq) return;
          expected = j.hidden ? undefined : j.count;
          say2(j.hidden || j.count + ' patient' + (j.count === 1 ? '' : 's') + (j.scope === 'narrow' ? ' (same as the run)' : ' in the whole population'));
          if (!typed) desc.value = j.description;
          save.disabled = false;
        } catch (e) { if (my === seq) say2('Cannot create this cohort: ' + e.message, true); }
      }
      scopeSel.addEventListener('change', preview);
      save.addEventListener('click', async () => {
        if (!name.value.trim()) { say2('Enter a name for the cohort.', true); name.focus(); return; }
        save.disabled = true; say2('Creating the cohort…');
        try {
          const j = await http('POST', '/api/pbuilder/cohort', Object.assign(sent(), { name: name.value.trim(), description: desc.value, expected }));
          // the selected cohort is now the new one: reload this tab and the Cohorts list, and keep the confirmation
          say('Cohort "' + j.cohort.name + '" created. It is now the active cohort.');
          const done = msg.textContent;
          if (typeof win.refreshCohortsList === 'function') win.refreshCohortsList();
          const r = doc.getElementById('pbRefresh'); if (r) r.click();
          await load(true); say(done);
        } catch (e) { say2('Could not create the cohort: ' + e.message, true); save.disabled = false; }
      });
      host.append(field('Name', name), field('Patients', scopeSel), info, field('Description', desc), line, save, note);
      preview();
    }
    // P8b: put a saved query model back on the canvas (the reverse of blockNode). Replaces what is there; Undo brings it back.
    function setMethod(model) {
      const pick = doc.querySelector('input[name="pbMode"][value="' + model.mode + '"]') || doc.querySelector('input[name="analyticsMode"][value="' + model.mode + '"]');
      if (pick) { pick.checked = true; pick.dispatchEvent(new win.Event('change', { bubbles: true })); }
      if (model.mode !== 'v3' && model.mode !== 'v5') return;
      const boxes = [...doc.querySelectorAll('input.pbEnrichDom')];
      for (const b of boxes) b.checked = (model.enrich || []).includes(b.value);
      if (boxes.length) boxes[0].dispatchEvent(new win.Event('change', { bubbles: true }));
    }
    function blockFrom(n, uids) {
      const inst = { uid: ++S.uid, id: n.block, neg: false, values: {}, time: {}, picked: null, picker: null };
      uids.set(n.id, inst.uid);
      const b = def(n.block) || { params: [] };
      if (CODED.includes(n.block)) {
        const w = n.value, op = w && Object.keys(PICKER_OPS).find(k => PICKER_OPS[k] === w.op);
        inst.picked = { sys: ((n.codes || [])[0] || {}).sys || '', mode: n.match || 'exact', status: n.status || 'any', concepts: (n.codes || []).map(c => ({ code: c.code, display: c.display || '', sys: c.sys })),
          value: op ? { op, v: Array.isArray(w.value) ? w.value[0] : w.value, v2: Array.isArray(w.value) ? w.value[1] : '', unit: w.unit } : null };
        if (n.at_least !== undefined) inst.values.at_least = n.at_least;
      }
      const cmps = Q ? Q.comparisons(b) : [], paired = new Set(cmps.flatMap(c => [c.op.name, c.num.name]));
      for (const c of cmps) {
        const w = n[c.num.name]; if (CODED.includes(n.block) || !w) continue;
        inst.values[c.op.name] = w.op;
        if (Array.isArray(w.value)) { inst.values[c.num.name] = w.value[0]; inst.values[c.num.name + '2'] = w.value[1]; } else inst.values[c.num.name] = w.value;
      }
      for (const p of b.params) if (!paired.has(p.name) && !(CODED.includes(n.block) && PICKER_PARAMS.has(p.name)) && n[p.name] !== undefined) inst.values[p.name] = n[p.name];
      return inst;
    }
    async function openModel(model, loadedText) {
      if (!model || !model.root) return;
      await load();
      if (!S.cat) return;
      setMethod(model);
      remember();
      const uids = new Map(), timed = [];
      const build = n => {
        if (n.op === 'not') { const c = build(n.children[0]); if (c.neg) { const g = group(++S.uid); g.children = [c]; g.neg = true; return g; } c.neg = true; return c; }
        if (n.op) { const g = group(++S.uid); g.op = n.op; g.children = n.children.map(build); return g; }
        const inst = blockFrom(n, uids); if (n.time) timed.push([inst, n.time]); return inst;
      };
      const top = build(model.root);
      if (top.group && !top.neg) { S.root.op = top.op; S.root.neg = false; S.root.children = top.children; } else { S.root.op = 'and'; S.root.neg = false; S.root.children = [top]; }
      for (const [inst, t] of timed) inst.time = { rel: t.rel, anchor: uids.get(t.anchor), days: t.days };
      S.target = 0; say(loadedText || 'Loaded the saved query. It runs in the cohort selected now.'); paintPalette(); paintBlocks();
    }
    function check() {
      checkEl.textContent = '';
      // SQL made for an older version of the query is removed as soon as the query changes
      const now = S.cat && S.root.children.length ? JSON.stringify(getModel()) : '';
      if (now !== S.compiled) { S.compiled = null; sqlEl.textContent = ''; }
      if (now !== S.ran) { S.ran = null; runEl.textContent = ''; }   // results of an older version of the query are removed
      if (now !== S.cmp) { S.cmp = null; cmpEl.textContent = ''; }   // so is a comparison of modes (P12)
      if (!S.cat || !S.root.children.length) return;
      const r = validate();
      if (!r) { checkEl.append(node('div', 'The query checker did not load.', 'color:#b00020;')); return; }
      if (r.ok) {
        checkEl.append(node('div', 'The query is complete. Create query shows the SQL; Run finds the patients in the selected cohort.', 'color:#2e7d32;'));
        const go = node('button', 'Create query', 'padding:5px 14px;cursor:pointer;margin-top:6px;'); go.type = 'button'; go.setAttribute('data-act', 'create-query'); go.addEventListener('click', createQuery);
        const rn = node('button', 'Run', 'padding:5px 14px;cursor:pointer;margin:6px 0 0 6px;'); rn.type = 'button'; rn.setAttribute('data-act', 'run-query'); rn.addEventListener('click', () => runQuery(0)); checkEl.append(go, rn);
        const pair = { v2: 'v2v3', v3: 'v2v3', v4: 'v4v5', v5: 'v4v5' }[modeOf(doc)];
        if (pair) { const cb = node('button', pair === 'v2v3' ? 'Compare V2 and V3' : 'Compare V4 and V5', 'padding:5px 14px;cursor:pointer;margin:6px 0 0 6px;'); cb.type = 'button'; cb.setAttribute('data-act', 'compare-modes'); cb.title = 'Run the same blocks without and with enrichment and show both counts'; cb.addEventListener('click', () => compareQuery(pair)); checkEl.append(cb); }
        return;
      }
      checkEl.append(node('div', 'The query is not ready:', 'color:#b45309;font-weight:600;'));
      for (const e of r.errors) checkEl.append(node('div', e.message, 'color:#b45309;'));
    }

    const head = node('div', undefined, 'display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;');
    head.append(node('strong', 'Blocks'), node('span', 'Pick a block, then choose its codes. Counts are patients in the selected cohort.', 'color:#666;font-size:12px;'));
    const msg = node('div', undefined, 'font-size:13px;margin:6px 0;'); msg.setAttribute('aria-live', 'polite');
    const palette = node('div', undefined, 'margin:8px 0;'); palette.setAttribute('data-pb', 'palette');
    const list = node('div'); list.setAttribute('data-pb', 'blocks');
    const box = node('div', undefined, 'border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:10px 0;');
    const tools = node('div', undefined, 'display:flex;gap:6px;flex-wrap:wrap;margin:6px 0;');
    const tool = (act, label, fn) => { const t = node('button', label, 'padding:4px 10px;cursor:pointer;'); t.type = 'button'; t.setAttribute('data-act', act); t.addEventListener('click', fn); tools.append(t); return t; };
    tool('add-group', 'Add group', () => addGroup());
    const undoBtn = tool('undo', 'Undo', undo), clearBtn = tool('clear', 'Clear', clearAll);
    const checkEl = node('div', undefined, 'font-size:13px;margin-top:8px;'); checkEl.setAttribute('data-pb', 'model-check'); checkEl.setAttribute('aria-live', 'polite');
    list.addEventListener('input', () => check()); list.addEventListener('change', () => check());
    const sqlEl = node('div', undefined, 'font-size:13px;'); sqlEl.setAttribute('data-pb', 'sql');
    const runEl = node('div', undefined, 'font-size:13px;margin-top:8px;'); runEl.setAttribute('data-pb', 'run'); runEl.setAttribute('aria-live', 'polite');
    const cmpEl = node('div', undefined, 'font-size:13px;margin-top:8px;'); cmpEl.setAttribute('data-pb', 'compare'); cmpEl.setAttribute('aria-live', 'polite');
    // ---- P10: describe the patients in English. The server builds blocks (POST /api/pbuilder/ask); they land on the canvas to check and change. -------
    const EXAMPLES = ['Diabetic patients with HbA1c over 8 who were readmitted within 30 days', 'Heart failure on an ACE inhibitor but no beta blocker'];
    const eng = node('div', undefined, 'margin:8px 0;padding:8px 10px;border:1px solid #ddd;border-radius:8px;background:#fafafa;'); eng.setAttribute('data-pb', 'english');
    const ask = node('textarea'); ask.rows = 2; ask.maxLength = 500; ask.style.cssText = 'width:100%;box-sizing:border-box;'; ask.setAttribute('data-pb', 'ask-text'); ask.setAttribute('aria-label', 'Describe the patients you want');
    ask.placeholder = 'For example: ' + EXAMPLES[0];
    const chips = node('div', undefined, 'display:flex;gap:6px;flex-wrap:wrap;margin:6px 0;');
    for (const x of EXAMPLES) { const c = node('button', x, 'padding:2px 10px;cursor:pointer;border-radius:999px;font-size:12px;'); c.type = 'button'; c.setAttribute('data-act', 'example'); c.addEventListener('click', () => { ask.value = x; ask.focus(); }); chips.append(c); }
    const askBtn = node('button', 'Build from English', 'padding:5px 14px;cursor:pointer;'); askBtn.type = 'button'; askBtn.setAttribute('data-act', 'ask');
    const notes = node('div', undefined, 'font-size:13px;margin-top:6px;'); notes.setAttribute('data-pb', 'ask-notes'); notes.setAttribute('aria-live', 'polite');
    askBtn.addEventListener('click', buildFromEnglish);
    eng.append(node('strong', 'Describe the patients you want'), ask, chips, askBtn,
      node('div', 'Your sentence, the block list and code names from your dictionary are sent to the AI model saved in AI settings. No patient records are sent. Do not type names or other patient details.', 'color:#666;font-size:12px;margin-top:4px;'), notes);
    async function buildFromEnglish() {
      const question = ask.value.trim();
      notes.textContent = '';
      if (question.length < 5) { notes.append(node('div', 'Write your question in a few words.', 'color:#b00020;')); return; }
      askBtn.disabled = true; notes.append(node('div', 'Building the blocks…'));
      const m = getModel();
      try {
        const j = await http('POST', '/api/pbuilder/ask', { question, mode: m.mode, enrich: m.enrich });
        await openModel(j.model, 'Blocks built from your sentence replace the previous ones (Undo brings them back). Check them, then Run.');
        notes.textContent = '';
        notes.append(node('div', 'Made by AI (' + j.aiModel + '): check every block before you use it.', 'font-weight:600;'), node('div', j.explain, 'margin:4px 0;'));
        const ul = node('ul', undefined, 'margin:4px 0;padding-left:18px;'); for (const n of j.notes) ul.append(node('li', n)); notes.append(ul);
        if (j.unmatched.length) notes.append(node('div', 'Not matched, so NOT part of the query: ' + j.unmatched.join(', '), 'color:#b45309;font-weight:600;'));
        for (const w of j.warnings || []) notes.append(node('div', w, 'color:#b45309;'));
      } catch (e) { notes.textContent = ''; notes.append(node('div', 'Could not build the blocks: ' + e.message, 'color:#b00020;')); }
      askBtn.disabled = false;
    }
    // ---- P11: save, load, export and import queries. Rows live on the server (POST /api/pbuilder/queries); the model is checked again there. -------
    const sv = node('div', undefined, 'margin:8px 0;padding:8px 10px;border:1px solid #ddd;border-radius:8px;background:#fafafa;'); sv.setAttribute('data-pb', 'saved');
    const svToggle = node('button', 'Saved queries \u25B8', 'padding:4px 10px;cursor:pointer;font-weight:600;'); svToggle.type = 'button'; svToggle.setAttribute('data-act', 'saved-toggle'); svToggle.setAttribute('aria-expanded', 'false');
    const svBody = node('div', undefined, 'display:none;margin-top:6px;');
    const nameIn = node('input'); nameIn.type = 'text'; nameIn.maxLength = 200; nameIn.placeholder = 'Name this query'; nameIn.style.cssText = 'min-width:220px;'; nameIn.setAttribute('data-pb', 'saved-name'); nameIn.setAttribute('aria-label', 'Name of the query to save');
    const saveNewBtn = node('button', 'Save as new', 'padding:4px 10px;cursor:pointer;'); saveNewBtn.type = 'button'; saveNewBtn.setAttribute('data-act', 'save-new');
    const saveUpdBtn = node('button', 'Update', 'padding:4px 10px;cursor:pointer;display:none;'); saveUpdBtn.type = 'button'; saveUpdBtn.setAttribute('data-act', 'save-update');
    const fileIn = node('input'); fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.setAttribute('data-pb', 'saved-file'); fileIn.setAttribute('aria-label', 'Import a query file');
    const svRow = node('div', undefined, 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;');
    svRow.append(nameIn, saveNewBtn, saveUpdBtn);
    const svImp = node('div', undefined, 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px;font-size:13px;'); svImp.append(node('span', 'Import a query file:'), fileIn);
    const svMsg = node('div', undefined, 'font-size:13px;margin-top:6px;'); svMsg.setAttribute('data-pb', 'saved-msg'); svMsg.setAttribute('aria-live', 'polite');
    const svWarn = node('div', undefined, 'font-size:13px;margin-top:4px;color:#b45309;font-weight:600;'); svWarn.setAttribute('data-pb', 'saved-warn'); svWarn.setAttribute('aria-live', 'polite');
    const svList = node('div', undefined, 'margin-top:6px;font-size:13px;'); svList.setAttribute('data-pb', 'saved-list');
    svBody.append(svRow, svImp, svMsg, svWarn, svList);
    sv.append(svToggle, svBody, node('div', 'A saved query holds blocks and settings only, never patient data. It runs in the cohort selected when you open it.', 'color:#666;font-size:12px;margin-top:4px;'));
    let svOpen = false, svPending = 0;
    const svSay = (t, bad) => { svMsg.textContent = t || ''; svMsg.style.color = bad ? '#b00020' : ''; };
    const svDate = s => { try { return new Date(s).toISOString().slice(0, 10); } catch (e) { return ''; } };
    const slug = s => (String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'query') + '.pattern-query.json';
    const download = opts.download || function (fileName, text) {
      if (!win.URL || !win.URL.createObjectURL || !win.Blob) throw new Error('Downloading files is not available in this browser.');
      const url = win.URL.createObjectURL(new win.Blob([text], { type: 'application/json' })), a = node('a'); a.href = url; a.download = fileName; doc.body.appendChild(a); a.click(); doc.body.removeChild(a);
      win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
    };
    function paintSaved(list) {
      svList.textContent = '';
      if (!list.length) { svList.append(node('div', 'Nothing saved yet.', 'color:#666;')); return; }
      for (const q of list) {
        const row = node('div', undefined, 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:3px 0;border-top:1px solid #eee;'); row.setAttribute('data-saved-id', String(q.id));
        row.append(node('span', q.name, 'font-weight:600;'), node('span', q.mode.toUpperCase() + ' \u00B7 ' + svDate(q.updatedAt), 'color:#666;font-size:12px;'));
        const b = (act, label, fn) => { const x = node('button', label, 'padding:2px 8px;cursor:pointer;font-size:12px;'); x.type = 'button'; x.setAttribute('data-act', act); x.addEventListener('click', fn); row.append(x); return x; };
        b('saved-open', 'Open', () => openSaved(q.id));
        b('saved-export', 'Export', () => exportSaved(q.id, q.name));
        const del = b('saved-delete', 'Delete', () => { if (svPending !== q.id) { svPending = q.id; del.textContent = 'Really delete?'; del.style.color = '#b00020'; return; } deleteSaved(q.id, q.name); });
        svList.append(row);
      }
    }
    async function refreshSaved() {
      try { const j = await http('GET', '/api/pbuilder/queries'); paintSaved(j.queries || []); }
      catch (e) { svList.textContent = ''; svList.append(node('div', 'Could not list saved queries: ' + e.message, 'color:#b00020;')); }
    }
    function setLoaded(q) {
      S.loaded = q ? { id: q.id, name: q.name } : null;
      saveUpdBtn.style.display = q ? '' : 'none'; saveUpdBtn.textContent = q ? 'Update \u201C' + q.name + '\u201D' : 'Update';
    }
    async function saveCurrent(asNew) {
      svWarn.textContent = '';
      const name = nameIn.value.trim();
      if (!S.root.children.length) { svSay('Add at least one block before saving.', true); return null; }
      if (!name) { svSay('Give the query a name first.', true); nameIn.focus(); return null; }
      const sendId = !asNew && S.loaded ? S.loaded.id : undefined;
      try {
        const j = await http('POST', '/api/pbuilder/queries', { name, model: getModel(), id: sendId });
        setLoaded(j.query); svSay((j.replaced ? 'Updated \u201C' : 'Saved \u201C') + j.query.name + '\u201D.'); await refreshSaved(); return j.query;
      } catch (e) { svSay('Could not save: ' + e.message, true); return null; }
    }
    async function openSaved(id) {
      svWarn.textContent = '';
      try {
        const j = await http('GET', '/api/pbuilder/queries/' + encodeURIComponent(id));
        await openModel(j.query.model, 'Loaded \u201C' + j.query.name + '\u201D. It runs in the cohort selected now (Undo brings back what was here).');
        nameIn.value = j.query.name; setLoaded(j.query); svSay('Opened \u201C' + j.query.name + '\u201D.');
        if (j.cohortChanged && j.cohortChanged.changed) svWarn.textContent = 'Cohort changed since saved. ' + j.cohortChanged.reason;
        return j.query;
      } catch (e) { svSay('Could not open: ' + e.message, true); return null; }
    }
    async function exportSaved(id, name) {
      try {
        if (!f) throw new Error('fetch is not available');
        const r = await f('/api/pbuilder/queries/' + encodeURIComponent(id) + '/export', { cache: 'no-store' });
        if (!r.ok) { let m = 'HTTP ' + r.status; try { m = (await r.json()).error || m; } catch (x) { /* keep status */ } throw new Error(m); }
        download(slug(name), await r.text()); svSay('Exported \u201C' + name + '\u201D as ' + slug(name) + '. It holds blocks only, no patient data.');
      } catch (e) { svSay('Could not export: ' + e.message, true); }
    }
    async function deleteSaved(id, name) {
      svPending = 0;
      try { await http('DELETE', '/api/pbuilder/queries/' + encodeURIComponent(id)); if (S.loaded && S.loaded.id === id) setLoaded(null); svSay('Deleted \u201C' + name + '\u201D.'); await refreshSaved(); }
      catch (e) { svSay('Could not delete: ' + e.message, true); }
    }
    async function importText(text, name) {
      try {
        const j = await http('POST', '/api/pbuilder/queries/import', { data: text, name: name || undefined });
        svSay('Imported \u201C' + j.query.name + '\u201D. It was checked again; press Open to load it.'); await refreshSaved(); return j.query;
      } catch (e) { svSay('Could not import: ' + e.message, true); return null; }
    }
    svToggle.addEventListener('click', () => { svOpen = !svOpen; svBody.style.display = svOpen ? '' : 'none'; svToggle.textContent = 'Saved queries ' + (svOpen ? '\u25BE' : '\u25B8'); svToggle.setAttribute('aria-expanded', String(svOpen)); if (svOpen) refreshSaved(); });
    saveNewBtn.addEventListener('click', () => saveCurrent(true)); saveUpdBtn.addEventListener('click', () => saveCurrent(false));
    fileIn.addEventListener('change', () => {
      const file = fileIn.files && fileIn.files[0]; if (!file) return;
      if (file.size > 256 * 1024) { svSay('The file is too large (limit 256 KB).', true); fileIn.value = ''; return; }
      const fr = new win.FileReader(); fr.onload = () => { importText(String(fr.result)); fileIn.value = ''; }; fr.onerror = () => svSay('Could not read the file.', true); fr.readAsText(file);
    });
    box.append(head, msg, eng, sv, palette, tools, list, checkEl, sqlEl, runEl, cmpEl); el.appendChild(box);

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
      const t = find(S.target), g = t && t.node.group ? t.node : S.root;
      remember(); g.children.push({ uid: ++S.uid, id, neg: false, values: {}, time: {}, picked: null, picker: null });
      paintBlocks();
    }
    function removeBlock(uid) {
      const x = find(uid); if (!x || !x.parent) return;
      remember();
      (function stop(n) { if (n.group) n.children.forEach(stop); else { clearTimeout(n.ct); if (n.picker) n.picker.destroy(); n.picker = null; } })(x.node);
      x.parent.children = x.parent.children.filter(c => c !== x.node);
      if (!find(S.target)) S.target = 0;
      paintBlocks();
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
    // "between" takes a second number beside the first
    function upperBound(inst, b, c, row) {
      const two = paramInput(inst, Object.assign({}, c.num, { name: c.num.name + '2', label: 'and', default: undefined }));
      const sync = () => { two.style.display = (inst.values[c.op.name] || c.op.default) === 'between' ? 'flex' : 'none'; };
      row.querySelector('[data-param="' + c.op.name + '"]').addEventListener('change', sync);
      row.querySelector('[data-param="' + c.num.name + '"]').parentNode.after(two); sync();
    }
    // P5c: what the value rule does with the units in the cohort (POST /api/snomed/lab-check, which reuses parseValueFilter and the unit counts).
    // A value needs a unit; results in another unit are never compared, and the block says how many there are.
    function labCheck(inst) {
      const el2 = inst.checkEl; if (!el2) return;
      clearTimeout(inst.ct);
      const st = inst.picked, v = st && st.value;
      const paint = (t, bad) => { if (inst.checkEl !== el2) return; el2.textContent = t; el2.style.color = bad ? '#b00020' : '#444'; };
      el2.textContent = '';
      if (!st || !st.concepts.length || !v || !v.op) { if (st && st.concepts.length) paint('No value rule: any result of this test counts. Pick a comparison to compare values.'); return; }
      if (!v.unit) { paint('Choose a unit: results are compared only in one unit, never converted.', true); return; }
      if (v.v === '' || (v.op === 'between' && v.v2 === '')) { paint('Enter the number' + (v.op === 'between' ? 's' : '') + ' to compare with.', true); return; }
      const my = inst.cseq = (inst.cseq || 0) + 1; paint('Checking the units in the cohort…');
      inst.ct = setTimeout(async () => {
        try {
          const j = await http('POST', '/api/snomed/lab-check', Object.assign({ codes: st.concepts.map(c => ({ code: c.code, system: c.sys || '' })), op: v.op, value: v.v, value2: v.v2, unit: v.unit }, scope()));
          if (my !== inst.cseq || inst.checkEl !== el2) return;
          el2.textContent = ''; el2.style.color = '#444';
          el2.append(node('div', j.matchingPatients + ' of ' + j.patients + ' patients with this test match (' + j.filter + '; ' + j.matchingResults + ' of ' + j.inUnit + ' results in this unit).'));
          for (const w of j.warnings) el2.append(node('div', w, 'color:#b45309;margin-top:2px;'));
        } catch (e) { if (my === inst.cseq) paint('Could not check the units: ' + e.message, true); }
      }, 200);
    }
    function paramForm(inst, b, mode) {
      const ps = b.params.filter(p => (!p.modes || p.modes.includes(mode)) && !(CODED.includes(b.id) && PICKER_PARAMS.has(p.name)));
      if (!ps.length) return null;
      const row = node('div', undefined, 'display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;');
      for (const p of ps) row.append(paramInput(inst, p));
      for (const c of (Q ? Q.comparisons(b) : [])) if (ps.includes(c.op) && ps.includes(c.num)) upperBound(inst, b, c, row);
      if (b.id === 'lab' && ps.some(p => p.name === 'abnormal')) row.append(node('div', 'Abnormal flag uses the ranges on the Reference ranges tab (reviewer limit, reference range, result flag); results with no range are not judged. No new thresholds are set here.', 'flex-basis:100%;font-size:12px;color:#666;'));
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
    // "Occurs at least N times" and the time relation to another block
    function relations(inst, b, mode) {
      const row = node('div', undefined, 'display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-top:10px;font-size:12px;');
      if (Q && Q.COUNTABLE.includes(b.id)) row.append(paramInput(inst, { name: 'at_least', label: 'Occurs at least N times', type: 'number', min: 1, max: 1000 }));
      if (!Q || !Q.EVENTS.includes(b.id)) return row.childNodes.length ? row : null;
      const dated = Q.DATED.includes(mode), t = inst.time;
      const field = (label, el2, key) => { const w = node('label', undefined, 'display:flex;flex-direction:column;gap:2px;'); el2.setAttribute('data-time', key); el2.setAttribute('aria-label', label); el2.disabled = !dated; w.append(node('span', label), el2); row.append(w); };
      const rel = node('select'); for (const r of RELS) { const o = node('option', r[1]); o.value = r[0]; if (r[0] === (t.rel || '')) o.selected = true; rel.append(o); }
      rel.addEventListener('change', () => { t.rel = rel.value; paintBlocks(); });
      field('Time relation', rel, 'rel');
      if (!dated) row.append(node('span', 'Time relations need dates: V4 or V5.', 'color:#777;'));
      else if (t.rel) {
        const d = node('input'); d.type = 'number'; d.min = 0; d.max = Q.LIMITS.windowDays; d.style.width = '110px'; d.value = t.days === undefined ? '' : t.days;
        d.addEventListener('input', () => { t.days = d.value; });
        field(t.rel === 'within_days' ? 'Days' : 'At most days (optional)', d, 'days');
        const an = node('select'), o0 = node('option', 'Choose a block'); o0.value = ''; an.append(o0);
        for (const x of leaves()) { if (x.node === inst || !Q.EVENTS.includes(x.node.id)) continue; const o = node('option', x.path.join('.') + ' ' + ((def(x.node.id) || {}).label || x.node.id)); o.value = String(x.node.uid); if (x.node.uid === t.anchor) o.selected = true; an.append(o); }
        an.addEventListener('change', () => { t.anchor = an.value ? Number(an.value) : undefined; });
        field('Anchor block', an, 'anchor');
      }
      return row;
    }
    // the controls every block and group has: NOT, move to another group, remove
    function controls(x) {
      const n = x.node, bar = node('div', undefined, 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;');
      const lab = node('label', undefined, 'display:flex;gap:4px;align-items:center;'), c = node('input'); c.type = 'checkbox'; c.checked = n.neg; c.setAttribute('data-act', 'not');
      c.addEventListener('change', () => { remember(); n.neg = c.checked; paintBlocks(); });
      lab.append(c, node('span', 'NOT')); bar.append(lab);
      if (!x.parent) return bar;
      const to = all().filter(y => y.node.group && y.node !== x.parent && !inside(n, y.node.uid));
      if (to.length) {
        const sel = node('select'); sel.setAttribute('data-act', 'move'); sel.setAttribute('aria-label', 'Move to group');
        const o0 = node('option', 'Move to…'); o0.value = ''; sel.append(o0);
        for (const y of to) { const o = node('option', y.path.length ? 'Group ' + y.path.join('.') : 'Top group'); o.value = String(y.node.uid); sel.append(o); }
        sel.addEventListener('change', () => { if (sel.value !== '') move(n.uid, Number(sel.value)); });
        bar.append(sel);
      }
      const rm = node('button', 'Remove', 'padding:2px 8px;cursor:pointer;'); rm.type = 'button'; rm.setAttribute('data-act', 'remove'); rm.addEventListener('click', () => removeBlock(n.uid)); bar.append(rm);
      return bar;
    }
    // the header is the drag handle (not the whole card, so text in its inputs can still be selected)
    function draggable(top, uid) { top.draggable = true; top.style.cursor = 'move'; top.addEventListener('dragstart', e => { if (e.dataTransfer) e.dataTransfer.setData('text/plain', String(uid)); S.drag = uid; e.stopPropagation(); }); }

    function groupCard(x) {
      const g = x.node, card = node('div', undefined, 'border:1px dashed ' + (g.uid === S.target ? '#2e7d32' : '#999') + ';border-radius:8px;padding:8px 10px;margin:8px 0;');
      card.setAttribute('data-group', String(g.uid));
      const top = node('div', undefined, 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:space-between;');
      const left = node('div', undefined, 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;');
      const op = node('select'); op.setAttribute('data-act', 'op'); op.setAttribute('aria-label', 'Combine with');
      for (const [v, t] of [['and', 'ALL of these (AND)'], ['or', 'ANY of these (OR)']]) { const o = node('option', t); o.value = v; if (v === g.op) o.selected = true; op.append(o); }
      op.addEventListener('change', () => { remember(); g.op = op.value; paintBlocks(); });
      const here = node('button', g.uid === S.target ? 'New blocks go here' : 'Add new blocks here', 'padding:2px 8px;cursor:pointer;'); here.type = 'button'; here.setAttribute('data-act', 'target'); here.disabled = g.uid === S.target;
      here.addEventListener('click', () => { S.target = g.uid; paintBlocks(); });
      left.append(node('strong', x.path.length ? 'Group ' + x.path.join('.') : 'Top group'), op, here);
      top.append(left, controls(x)); card.append(top);
      if (x.parent) draggable(top, g.uid);
      card.addEventListener('dragover', e => { e.preventDefault(); });
      card.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); if (S.drag !== undefined) { const d = S.drag; S.drag = undefined; move(d, g.uid); } });
      if (!g.children.length) card.append(node('div', 'Empty group. Click a block above, or move one here.', 'color:#777;font-size:13px;margin-top:6px;'));
      g.children.forEach((c, i) => { const y = { node: c, path: x.path.concat(i + 1), parent: g }; card.append(c.group ? groupCard(y) : blockCard(y)); });
      return card;
    }
    function blockCard(x) {
      const inst = x.node, b = def(inst.id), mode = modeOf(doc);
      const card = node('div', undefined, 'border:1px solid #ccc;border-radius:8px;padding:10px 12px;margin:8px 0;background:#fff;');
      if (!b) return card;
      card.setAttribute('data-block-card', b.id); card.setAttribute('data-uid', String(inst.uid));
      const top = node('div', undefined, 'display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;');
      const title = node('div'); title.append(node('strong', x.path.join('.') + ' ' + (inst.neg ? 'NOT ' : '') + b.label), node('span', '  ' + b.group + ' · ' + b.fhir, 'font-size:12px;color:#666;'));
      top.append(title, controls(x)); card.append(top); draggable(top, inst.uid);
      if (!b.available) card.append(node('div', 'Needs data: ' + b.needsText + '. This cohort has none, so the block cannot be used.', 'margin-top:8px;color:#b45309;font-size:13px;'));
      else if (!b.modes.includes(mode)) card.append(node('div', 'Not available in ' + mode.toUpperCase() + '. Switch the method above.', 'margin-top:8px;color:#b45309;font-size:13px;'));
      else if (CODED.includes(b.id)) {
        const d = domRow(b);
        // without a current dictionary there is no picker: still show which codes the block already holds (a saved query opened again)
        if ((!d || !d.built || d.stale) && inst.picked && inst.picked.concepts.length) { const kept = node('div', 'Codes in this block: ' + inst.picked.concepts.map(c => (c.display ? c.display + ' (' + c.code + ')' : c.code)).join(', '), 'margin-top:8px;font-size:13px;'); kept.setAttribute('data-pb', 'kept-codes'); card.append(kept); }
        if (!d || !d.built) card.append(buildDictionaryBox(b, 'The ' + (d ? d.label.toLowerCase() : b.view) + ' dictionary has not been built for this population.'));
        else if (d.stale) card.append(buildDictionaryBox(b, 'The ' + d.label.toLowerCase() + ' dictionary is stale: ' + d.staleReason + '.'));
        else {
          const host = node('div'); card.append(host);
          if (Picker) inst.picker = Picker.mount(host, {
            domain: b.view, status: S.status, scope, systems: b.systems, defaultOn: b.defaultSystems, storageKey: 'vr.pb.sys.' + b.view, online: getOnline, fetchFn: f,
            initial: inst.picked ? { sys: inst.picked.sys, mode: inst.picked.mode, status: inst.picked.status, concepts: inst.picked.concepts, value: inst.picked.value } : undefined,
            onChange: st => { inst.picked = st; if (b.id === 'lab') labCheck(inst); check(); }
          });
          else card.append(node('div', 'The code picker did not load.', 'color:#b00020;font-size:13px;'));
          if (b.id === 'lab') { inst.checkEl = node('div', undefined, 'margin-top:8px;font-size:13px;'); inst.checkEl.setAttribute('data-pb', 'lab-check'); card.append(inst.checkEl); labCheck(inst); }
        }
      }
      if (b.available && b.modes.includes(mode)) { const form = paramForm(inst, b, mode); if (form) card.append(form); const rel = relations(inst, b, mode); if (rel) card.append(rel); }
      return card;
    }
    function paintBlocks() {
      for (const x of leaves()) if (x.node.picker) { x.node.picker.destroy(); x.node.picker = null; }
      list.textContent = '';
      undoBtn.disabled = !S.undo.length; clearBtn.disabled = !S.root.children.length;
      if (!S.root.children.length) list.append(node('div', 'No blocks yet. Click one above to add it.', 'color:#777;font-size:13px;'));
      else list.append(groupCard({ node: S.root, path: [], parent: null }));
      check();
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
        const [cat, dict, status, ctx] = await Promise.all([http('GET', '/api/pbuilder/blocks'), http('GET', '/api/pbuilder/dictionary'), http('GET', '/api/snomed/status'), http('GET', '/api/pbuilder/context').catch(() => null)]);
        if (my !== S.token) return;
        S.ctx = ctx; S.cat = cat; S.dict = dict; S.status = status; S.error = '';
        // saved picks survive a refresh of the status; pickers are remounted against the new status
        say('');
      } catch (e) { if (my !== S.token) return; S.cat = null; S.error = e.message; say('Could not load the blocks: ' + e.message, true); palette.textContent = ''; return; }
      paintPalette(); paintBlocks();
    }
    // the method (V1 to V5) decides which blocks and parameters apply
    const onMode = e => {
      if (!e.target || !e.target.matches) return;
      if (e.target.matches('input[name="pbMode"], input[name="analyticsMode"]')) { paintPalette(); paintBlocks(); }
      else if (e.target.matches('input.pbEnrichDom')) check();
    };
    doc.addEventListener('change', onMode);
    paintBlocks();

    return {
      load, openModel, saveCurrent, openSaved, importText, refreshSaved, getBlocks: () => leaves().map(x => ({ id: x.node.id, values: Object.assign({}, x.node.values), picked: x.node.picked })),
      addBlock, removeBlock, addGroup, move, undo, clear: clearAll, getModel, validate,
      destroy() { doc.removeEventListener('change', onMode); for (const x of leaves()) if (x.node.picker) x.node.picker.destroy(); if (box.parentNode) box.parentNode.removeChild(box); }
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
