// Pattern query model (task P6): validator and normalizer. Pure, no database. The compiler is P7 and goes in this file.
// One file for both sides: require('./pattern-query') in Node, window.VRQuery in the browser (served at /pattern-query.js).
// Self-test:  node pattern-query.js --selftest
//
// Model: { version: 1, mode: 'v1'..'v5', enrich: [...], cohortId?, output: 'patients', root }
//   logic node: { id?, op: 'and' | 'or' | 'not', children: [...] }      ('not' has exactly one child)
//   block node: { id?, block: '<catalog id>', ...settings }
//     coded blocks: codes [{ sys, code, display? }], match, status, at_least (not allergy); lab also value, pick, abnormal
//     comparisons:  value | age | count | days | amount: { op: lt lte gt gte eq ne between, value: n or [lo, hi] } (a lab value also has unit)
//     time:         { rel: 'within_days' | 'before' | 'after', days?, anchor: '<id of another dated block>' }   (V4 / V5 only)
(function (root) {
  'use strict';
  const LIMITS = { depth: 6, nodes: 40, codes: 200, windowDays: 3650 };
  const MODES = ['v1', 'v2', 'v3', 'v4', 'v5'], DATED = ['v4', 'v5'], ENRICHED = ['v3', 'v5'], ENRICH_DOMAINS = ['dx', 'rx', 'ob', 'pr', 'al', 'im'];
  const OPS = ['lt', 'lte', 'gt', 'gte', 'eq', 'ne', 'between'];
  const OP_ALIAS = { '<': 'lt', '<=': 'lte', le: 'lte', '>': 'gt', '>=': 'gte', ge: 'gte', '=': 'eq', '!=': 'ne' };
  const MATCHES = ['exact', 'descendants', 'ancestors'], RELS = ['within_days', 'before', 'after'];
  const CODED = ['condition', 'lab', 'medication', 'procedure', 'allergy', 'immunization'];
  const COUNTABLE = ['condition', 'lab', 'medication', 'procedure', 'immunization'];          // "at least N" records
  // blocks whose rows are single dated events: only these can take a time relation or be its anchor
  const EVENTS = ['condition', 'lab', 'medication', 'procedure', 'immunization', 'los', 'icu', 'readmission', 'discharge', 'death'];
  const INT_FIELDS = ['count', 'days', 'age', 'window_days'];
  const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const has = (o, k) => o[k] !== undefined && o[k] !== null && o[k] !== '';
  const num = x => ((typeof x === 'number' || (typeof x === 'string' && x.trim() !== '')) && Number.isFinite(Number(x)) ? Number(x) : null);

  // the catalog pairs an "x_op" select with the number that follows it
  function comparisons(block) {
    const out = [];
    block.params.forEach((p, i) => { if (/_op$/.test(p.name)) { const n = block.params.slice(i + 1).find(q => q.type === 'number'); if (n) out.push({ op: p, num: n }); } });
    return out;
  }

  function validate(model, opts) {
    const blocks = (opts && opts.blocks) || (typeof require === 'function' ? require('./pattern-blocks').BLOCKS : []);
    const errors = [], fail = (id, message) => errors.push({ id, message });
    if (!isObj(model)) return { ok: false, errors: [{ id: null, message: 'The query must be an object.' }], model: null };
    for (const k of Object.keys(model)) if (!['version', 'mode', 'enrich', 'cohortId', 'root', 'output'].includes(k)) fail(null, 'Unknown field "' + k + '" in the query.');
    if (model.version !== undefined && model.version !== 1) fail(null, 'Unknown query version.');
    const mode = model.mode;
    if (!MODES.includes(mode)) fail(null, 'Choose a method from V1 to V5.');
    const out = { version: 1, mode, enrich: [], output: 'patients', root: null };
    if (model.output !== undefined && model.output !== 'patients') fail(null, 'The only output is "patients".');
    if (model.enrich !== undefined) {
      if (!Array.isArray(model.enrich) || model.enrich.some(d => !ENRICH_DOMAINS.includes(d))) fail(null, 'Enrich must list domains from ' + ENRICH_DOMAINS.join(', ') + '.');
      else if (ENRICHED.includes(mode)) out.enrich = ENRICH_DOMAINS.filter(d => model.enrich.includes(d));
    }
    if (has(model, 'cohortId')) { if (Number.isInteger(model.cohortId) && model.cohortId > 0) out.cohortId = model.cohortId; else fail(null, 'cohortId must be a positive whole number.'); }

    const ids = new Set(), leaves = new Map(); let count = 0, auto = 0, tooMany = false;
    const given = new Set();
    (function collect(n, d) { if (!isObj(n) || d > LIMITS.depth || given.size > LIMITS.nodes) return; if (typeof n.id === 'string') given.add(n.id); if (Array.isArray(n.children)) n.children.slice(0, LIMITS.nodes).forEach(c => collect(c, d + 1)); })(model.root, 1);

    function walk(n, path, depth, negated) {
      let where = path.length ? (isObj(n) && n.block ? 'Block ' : 'Group ') + path.join('.') : 'The top group';
      if (negated) where += ' (under NOT)';
      if (++count > LIMITS.nodes) { if (!tooMany) fail(null, 'Too many blocks and groups: the limit is ' + LIMITS.nodes + '.'); tooMany = true; return null; }
      if (!isObj(n)) { fail(null, where + ' is not an object.'); return null; }
      let id = n.id;
      if (id === undefined) { do id = 'n' + (++auto); while (given.has(id)); }
      else if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(id)) { fail(null, where + ': bad node id.'); return null; }
      if (ids.has(id)) fail(id, where + ': the id "' + id + '" is used twice.');
      ids.add(id);
      if (depth > LIMITS.depth) { fail(id, where + ' is nested too deeply: the limit is ' + LIMITS.depth + ' levels.'); return null; }
      if (n.op !== undefined) {
        if (!['and', 'or', 'not'].includes(n.op)) { fail(id, where + ': unknown logic "' + n.op + '" (use and, or, not).'); return null; }
        for (const k of Object.keys(n)) if (!['id', 'op', 'children'].includes(k)) fail(id, where + ': unknown field "' + k + '".');
        const kids = Array.isArray(n.children) ? n.children : [];
        if (n.op === 'not' && kids.length !== 1) fail(id, where + ': NOT takes exactly one block or group.');
        if (n.op !== 'not' && !kids.length) fail(id, path.length ? where + ' is empty: add a block to it or remove it.' : 'Add at least one block.');
        // NOT is a wrapper, not a numbered step: its child keeps the number
        return { id, op: n.op, children: kids.map((c, i) => walk(c, n.op === 'not' ? path : path.concat(i + 1), depth + 1, negated || n.op === 'not')).filter(Boolean) };
      }
      return leaf(n, id, where, negated);
    }

    function leaf(n, id, where, negated) {
      const b = blocks.find(x => x.id === n.block);
      if (!b) { fail(id, where + ': unknown block "' + n.block + '".'); return null; }
      where += ' ' + b.label;
      const bad = m => fail(id, where + ': ' + m);
      const node = { id, block: b.id }, used = new Set(['id', 'block']);
      const take = k => { used.add(k); return has(n, k); };
      const param = k => b.params.find(p => p.name === k);
      if (MODES.includes(mode) && !b.modes.includes(mode)) bad('not available in ' + mode.toUpperCase() + ' (' + b.modes.map(m => m.toUpperCase()).join(', ') + ' only).');
      const inMode = p => !p.modes || p.modes.includes(mode);

      if (CODED.includes(b.id)) {
        used.add('codes');
        const list = Array.isArray(n.codes) ? n.codes : [];
        if (!list.length) bad('choose at least one code.');
        else if (list.length > LIMITS.codes) bad('too many codes: the limit is ' + LIMITS.codes + '.');
        const seen = new Set(); node.codes = [];
        for (const c of list.slice(0, LIMITS.codes)) {
          if (!isObj(c) || Object.keys(c).some(k => !['sys', 'code', 'display'].includes(k))) { bad('each code must be { sys, code }.'); continue; }
          const sys = c.sys === 'other' && b.systems.includes('cvx') ? 'cvx' : c.sys;
          if (!b.systems.includes(sys)) { bad('code system "' + c.sys + '" is not used by this block (' + b.systems.join(', ') + ').'); continue; }
          if (typeof c.code !== 'string' || !c.code.trim() || c.code.length > 100) { bad('a code is missing or too long.'); continue; }
          const display = typeof c.display === 'string' ? c.display.slice(0, 300) : '';
          if (mode === 'v1' && !display.trim()) bad('V1 matches text, so code ' + c.code + ' needs its display name.');
          if (seen.has(sys + '|' + c.code)) continue;
          seen.add(sys + '|' + c.code); node.codes.push(display ? { sys, code: c.code, display } : { sys, code: c.code });
        }
        node.match = 'exact';
        if (take('match')) { if (MATCHES.includes(n.match)) node.match = n.match; else bad('match must be ' + MATCHES.join(', ') + '.'); }
        if (param('active_only')) { node.status = 'any'; if (take('status')) { if (['any', 'active'].includes(n.status)) node.status = n.status; else bad('status must be any or active.'); } }
      }
      if (COUNTABLE.includes(b.id) && take('at_least')) {
        const v = num(n.at_least);
        if (v === null || !Number.isInteger(v) || v < 1 || v > 1000) bad('"at least" must be a whole number from 1 to 1000.'); else if (v > 1) node.at_least = v;
      }

      const compare = (key, spec, withUnit) => {
        const c = n[key];
        if (!isObj(c) || Object.keys(c).some(k => !['op', 'value'].concat(withUnit ? ['unit'] : []).includes(k))) { bad(key + ' must be { op, value' + (withUnit ? ', unit' : '') + ' }.'); return; }
        const op = OP_ALIAS[c.op] || c.op;
        if (!OPS.includes(op)) { bad('unknown comparison "' + c.op + '".'); return; }
        let v;
        if (op === 'between') {
          v = Array.isArray(c.value) && c.value.length === 2 ? c.value.map(num) : [null, null];
          if (v.includes(null)) { bad('"between" needs two numbers for ' + key + '.'); return; }
          if (v[0] > v[1]) { bad('the first number must not be larger than the second.'); return; }
        } else { v = num(c.value); if (v === null) { bad('enter a number for ' + key + '.'); return; } }
        const all = [].concat(v);
        if (all.some(x => x < spec.min || x > spec.max)) { bad(key + ' must be from ' + spec.min + ' to ' + spec.max + '.'); return; }
        if (INT_FIELDS.includes(key) && all.some(x => !Number.isInteger(x))) { bad(key + ' must be a whole number.'); return; }
        node[key] = { op, value: v };
        if (withUnit) { const u = typeof c.unit === 'string' ? c.unit.trim() : ''; if (!u || u.length > 50) bad('choose the unit of the value.'); else node[key].unit = u; }
      };
      const cmps = comparisons(b);
      for (const c of cmps) if (take(c.num.name)) compare(c.num.name, c.num, b.id === 'lab');

      // the remaining plain parameters, from the catalog
      const paired = new Set(cmps.flatMap(c => [c.op.name, c.num.name]));
      for (const p of b.params) {
        if (paired.has(p.name) || ['codes', 'match', 'active_only', 'unit'].includes(p.name)) continue;
        if (!take(p.name)) { if (p.default !== undefined && inMode(p)) node[p.name] = p.default; continue; }
        const v = n[p.name];
        if (!inMode(p)) { bad('"' + p.label + '" needs dates, so it works only in ' + p.modes.map(m => m.toUpperCase()).join(' and ') + '.'); continue; }
        if (p.type === 'number') {
          const x = num(v);
          if (x === null || x < p.min || x > p.max || !Number.isInteger(x)) bad('"' + p.label + '" must be a whole number from ' + p.min + ' to ' + p.max + '.'); else node[p.name] = x;
        } else if (p.type === 'boolean') {
          if (typeof v !== 'boolean') bad('"' + p.label + '" must be true or false.'); else node[p.name] = v;
        } else if (p.type === 'select') {
          const list = p.multiple ? [].concat(v) : [v];
          if (list.some(x => !p.options.includes(x))) bad('"' + p.label + '" must be from ' + p.options.join(', ') + '.'); else if (!p.multiple) node[p.name] = v; else if (list.length) node[p.name] = [...new Set(list)];
        } else if (typeof v !== 'string' || v.length > p.maxLength) bad('"' + p.label + '" is too long.');
        else node[p.name] = v.trim();
      }

      // rules that need more than one field
      if (b.id === 'demographic' && !node.age && !node.sex) bad('set an age or a sex.');
      if (b.id === 'utilization' && !node.count && !has(n, 'count')) bad('enter the number of visits.');
      if (b.id === 'los' && !node.days && !has(n, 'days')) bad('enter the number of days.');
      if (b.id === 'coverage_gap' && !node.days && !has(n, 'days')) bad('enter the number of days without coverage.');
      if (b.id === 'claim_amount' && !node.amount && !has(n, 'amount')) bad('enter the amount.');
      if (b.id === 'claim_count' && !has(n, 'count')) node.count = { op: 'gte', value: 1 };
      if (b.id === 'last_seen_gap' && !has(n, 'days')) bad('enter the number of days.');
      if (b.id === 'payer') {
        const types = node.payer_types && node.payer_types.length;
        if (!types && !node.uninsured) bad('choose a payer type, or tick Uninsured.');
        if (types && node.uninsured) bad('choose payer types or Uninsured, not both.');
        if (node.on !== undefined) { const d = new Date(node.on + 'T00:00:00Z'); if (!/^\d{4}-\d{2}-\d{2}$/.test(node.on) || isNaN(d) || d.toISOString().slice(0, 10) !== node.on) bad('the date must be YYYY-MM-DD.'); }
      }
      if (b.id === 'discharge') {
        const codes = String(node.disposition || '').split(',').map(x => x.trim()).filter(Boolean);
        if (!codes.length || codes.some(x => !/^[A-Za-z0-9_-]{1,40}$/.test(x))) bad('enter discharge disposition codes, separated by commas.');
        node.disposition = codes.join(',');
      }
      if (b.id === 'lab' && node.pick && node.pick !== 'any' && node.at_least) bad('"at least N times" counts results, so set "Which result" to any.');
      if (take('time')) {
        const t = n.time;
        if (!DATED.includes(mode)) bad('a time relation needs dates, so it works only in V4 and V5.');
        else if (!EVENTS.includes(b.id) || (b.id === 'death' && node.died === false)) bad('this block has no event date, so it cannot be used in a time relation.');
        else if (!isObj(t) || Object.keys(t).some(k => !['rel', 'days', 'anchor'].includes(k)) || !RELS.includes(t.rel)) bad('the time relation must be ' + RELS.join(', ') + ' with an anchor block.');
        else {
          node.time = { rel: t.rel, anchor: String(t.anchor || '') };
          if (has(t, 'days')) { const d = num(t.days); if (d === null || !Number.isInteger(d) || d < 0 || d > LIMITS.windowDays) bad('the days of the time relation must be a whole number from 0 to ' + LIMITS.windowDays + '.'); else node.time.days = d; }
          else if (t.rel === 'within_days') bad('enter the number of days for "within".');
        }
      }
      for (const k of Object.keys(n)) if (!used.has(k) && k !== 'op') bad('unknown field "' + k + '".');
      leaves.set(id, { node, where, negated });
      return node;
    }

    out.root = walk(model.root, [], 1, false);
    // anchors are checked once every block is known
    for (const [id, x] of leaves) {
      const t = x.node.time; if (!t) continue;
      const a = leaves.get(t.anchor), bad = m => fail(id, x.where + ': ' + m);
      if (!t.anchor) bad('choose the anchor block of the time relation.');
      else if (t.anchor === id) bad('a block cannot be its own anchor.');
      else if (!a) bad('the anchor block no longer exists.');
      else if (!EVENTS.includes(a.node.block) || (a.node.block === 'death' && a.node.died === false)) bad('the anchor has no event date.');
      else if (a.negated) bad('the anchor cannot be a block under NOT.');
      else if (a.node.time) bad('the anchor cannot have its own time relation.');
    }
    return { ok: !errors.length, errors, model: errors.length ? null : out };
  }

  // ---- compiler (P7) ---------------------------------------------------------------------------------------------
  // compile(model, { codes }) -> { sql, params, explain }. `model` is a validated model; `codes` optionally gives, per node id, the expanded code
  // list of a descendants / ancestors block. `sql` is "name AS (...), ... SELECT patient_id ..." pieces on the scoped views (p dx ob rx pr al im en cv cl ref):
  //   run it as  `${scope.with}, ${labCtes ? labCtes + ', ' : ''}${sql.ctes} ${sql.select}`  (scope.with is resolveScope()'s WITH clause).
  // Every value the person typed is a bound parameter.
  const SQL_OP = { lt: '<', lte: '<=', gt: '>', gte: '>=', eq: '=', ne: '<>' };
  const WORD = { lt: 'below', lte: 'at most', gt: 'above', gte: 'at least', eq: 'exactly', ne: 'not equal to' };
  const words = c => (c.op === 'between' ? 'between ' + c.value[0] + ' and ' + c.value[1] : WORD[c.op] + ' ' + c.value) + (c.unit ? ' ' + c.unit : '');
  const SYS_NAME = { snomed: 'SNOMED CT', icd10: 'ICD-10', loinc: 'LOINC', rxnorm: 'RxNorm', cvx: 'CVX' };
  const PATHS = { dx: 'code', ob: 'code', pr: 'code', rx: 'medicationCodeableConcept', al: 'code', im: 'vaccineCode' };
  const DATE = { dx: 'onset_date', ob: 'effective_date', rx: 'prescribed_date', pr: 'performed_date', im: 'occurrence_date' };

  function compile(model, opts) {
    opts = opts || {};
    const K = require('./knowledge').snomedQuery._test;
    const params = [], q = { add: (v, type) => { params.push(v); return '$' + params.length + '::' + (type || 'text'); } };
    const ctes = [], order = [], need = { labFlags: false };
    const REF = '(SELECT d FROM ref)';
    const cmp = (expr, c) => (c.op === 'between' ? expr + ' BETWEEN ' + q.add(c.value[0], 'numeric') + ' AND ' + q.add(c.value[1], 'numeric') : expr + ' ' + SQL_OP[c.op] + ' ' + q.add(c.value, 'numeric'));
    const windowSql = (col, days) => (days ? ' AND ' + col + ' > ' + REF + ' - ' + q.add(days, 'int') + ' AND ' + col + ' <= ' + REF : '');
    const all = x => 'SELECT patient_id FROM ' + x;
    const byId = new Map();
    (function index(n) { byId.set(n.id, n); if (n.children) n.children.forEach(index); })(model.root);

    // the records of a coded block: (patient_id, d) after codes, status, window, value / abnormal and first / last / mean
    function codedEvents(n) {
      const view = { condition: 'dx', lab: 'ob', medication: 'rx', procedure: 'pr', allergy: 'al', immunization: 'im' }[n.block];
      const list = (opts.codes && opts.codes[n.id]) || n.codes, j = 'x.j';
      const coding = k => j + "->'" + PATHS[view] + "'->'coding'->0->>'" + k + "'";
      const code = view === 'al' ? coding('code') : 'x.code';
      const display = 'COALESCE(' + coding('display') + ', ' + j + "->'" + PATHS[view] + "'->>'text')";
      const sysExpr = view === 'dx' || view === 'ob' ? 'x.code_system' : coding('system');
      const flagged = view === 'ob' && !!n.abnormal;
      let match = null;
      if (flagged && model.mode !== 'v1') match = 'TRUE';
      else if (model.mode === 'v1') {   // text match on the display name, no codes
        const names = [...new Set(list.map(c => (c.display || '').trim()).filter(Boolean))].map(s => '%' + s.replace(/[\\%_]/g, '\\$&') + '%');
        match = display + ' ILIKE ANY(' + q.add(names, 'text[]') + ')';
      } else {
        const by = new Map(); for (const c of list) { if (!by.has(c.sys)) by.set(c.sys, []); by.get(c.sys).push(c.code); }
        match = '(' + [...by].map(([sys, codes]) => '(' + code + ' = ANY(' + q.add(codes, 'text[]') + ') AND ' + K.sysCase(view, code, sysExpr) + ' = ' + q.add(sys, 'text') + ')').join(' OR ') + ')';
      }
      const where = [match];
      if (n.status === 'active') { const st = K.STATUS[view]; where.push('COALESCE(lower(' + st.path.replace('json_content', j) + "), 'active') IN (" + st.active.map(v => "'" + v + "'").join(', ') + ')'); }
      const col = DATE[view] ? 'x.' + DATE[view] : null;
      const win = col && n.window_days ? windowSql(col + '::date', n.window_days) : '';
      let from = view + ' x', value = view === 'ob' ? 'x.value' : null;
      if (flagged) {   // abnormal comes from the Reference ranges logic (view lf: patient_id, code, unit, v, effective_date, abn); it has codes, not names
        need.labFlags = true; from = 'lf x'; value = 'x.v';
        if (model.mode === 'v1') where[0] = 'x.code IN (SELECT o.code FROM ob o WHERE ' + where[0].replace(/x\.j/g, 'o.j') + ')';
        else where[0] = 'x.code = ANY(' + q.add([...new Set(list.map(c => c.code))], 'text[]') + ')';
      }
      if (n.value) where.push('lower(x.unit) = lower(' + q.add(n.value.unit, 'text') + ')');
      const base = 'SELECT x.patient_id, ' + (col ? col + '::date' : 'NULL::date') + ' AS d' + (value ? ', ' + value + ' AS v' + (flagged ? ', x.abn' : '') : '') + ' FROM ' + from + ' WHERE ' + where.join(' AND ') + win;
      const tests = [];
      if (n.value) tests.push(cmp('v', n.value));
      if (flagged) tests.push('abn');
      let src = base;
      if (n.pick === 'first' || n.pick === 'last') src = 'SELECT DISTINCT ON (patient_id) * FROM (' + base + ') b WHERE d IS NOT NULL ORDER BY patient_id, d ' + (n.pick === 'last' ? 'DESC' : 'ASC') + ', v DESC';
      else if (n.pick === 'mean') src = 'SELECT patient_id, max(d) AS d, avg(v) AS v' + (flagged ? ', bool_or(abn) AS abn' : '') + ' FROM (' + base + ') b GROUP BY patient_id';
      return 'SELECT patient_id, d FROM (' + src + ') s' + (tests.length ? ' WHERE ' + tests.join(' AND ') : '');
    }

    // the dated events of a hospital or death block
    function otherEvents(n) {
      const ev = (d, where) => 'SELECT x.patient_id, x.' + d + '::date AS d FROM en x WHERE ' + where + windowSql('x.' + d + '::date', n.window_days);
      if (n.block === 'los') return ev('start_date', "x.cls = 'IMP' AND x.end_date IS NOT NULL AND " + cmp('(x.end_date::date - x.start_date::date)', n.days));
      if (n.block === 'icu') return ev('start_date', "x.cls = 'ACUTE' AND x.j->'type'->0->>'text' = 'Intensive care unit stay'");
      if (n.block === 'readmission') return ev('end_date', "x.cls = 'IMP' AND x.end_date IS NOT NULL AND EXISTS (SELECT 1 FROM en b WHERE b.patient_id = x.patient_id AND b.cls = 'IMP' AND b.start_date > x.end_date AND b.start_date <= x.end_date + make_interval(days => " + q.add(n.days, 'int') + '))');
      if (n.block === 'discharge') return ev('end_date', "x.cls = 'IMP' AND x.j->'hospitalization'->'dischargeDisposition'->'coding'->0->>'code' = ANY(" + q.add(n.disposition.split(','), 'text[]') + ')');
      // death
      const dd = "CASE WHEN x.pj->>'deceasedDateTime' ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])' THEN left(x.pj->>'deceasedDateTime', 10)::date END";
      const died = "(x.pj->>'deceasedDateTime' IS NOT NULL OR x.pj->>'deceasedBoolean' = 'true')";
      return 'SELECT patient_id, d FROM (SELECT x.patient_id, ' + dd + ' AS d, ' + died + ' AS died FROM p x) s WHERE died' + windowSql('d', n.window_days);
    }

    const events = n => (CODED.includes(n.block) ? codedEvents(n) : otherEvents(n));

    // patients of one block
    function patients(n) {
      const b = n.block;
      if (EVENTS.includes(b) || b === 'allergy') {
        let src = events(n);
        if (n.time) {
          const t = n.time, anchor = events(byId.get(t.anchor)), gap = t.days === undefined ? null : q.add(t.days, 'int');
          const rel = t.rel === 'after' ? 'e.d > a.d' + (gap ? ' AND e.d - a.d <= ' + gap : '') : t.rel === 'before' ? 'e.d < a.d' + (gap ? ' AND a.d - e.d <= ' + gap : '') : 'abs(e.d - a.d) <= ' + gap;
          src = 'SELECT e.patient_id, e.d FROM (' + src + ') e WHERE EXISTS (SELECT 1 FROM (' + anchor + ') a WHERE a.patient_id = e.patient_id AND ' + rel + ')';
        }
        const inner = 'SELECT patient_id FROM (' + src + ') ev';
        const found = n.at_least ? inner + ' GROUP BY patient_id HAVING count(*) >= ' + q.add(n.at_least, 'int') : inner;
        return b === 'death' && n.died === false ? all('p') + ' EXCEPT ' + found : found;
      }
      // per-patient blocks: everyone in the cohort is considered, so "fewer than 1" includes people with no record
      const per = (join, having) => 'SELECT p.patient_id FROM p LEFT JOIN ' + join + ' ON x.patient_id = p.patient_id GROUP BY p.patient_id HAVING ' + having;
      if (b === 'demographic') {
        const w = [];
        if (n.age) w.push('birth_date IS NOT NULL AND ' + cmp('extract(year FROM age(' + REF + ', birth_date))', n.age));
        if (n.sex) w.push("COALESCE(lower(gender), 'unknown') = " + q.add(n.sex, 'text'));
        return all('p') + ' WHERE ' + w.join(' AND ');
      }
      if (b === 'utilization') { const cls = q.add(n.cls, 'text'), win = windowSql('start_date::date', n.window_days); return per('(SELECT patient_id FROM en WHERE cls = ' + cls + win + ') x', cmp('count(x.patient_id)', n.count)); }
      if (b === 'claim_count') { const win = windowSql('service_start::date', n.window_days); return per('(SELECT patient_id FROM cl WHERE ' + (n.denied_only ? "outcome = 'denied'" : 'TRUE') + win + ') x', cmp('count(x.patient_id)', n.count)); }
      if (b === 'claim_amount') {
        const col = (n.amount_kind === 'patient' ? 'patient' : n.amount_kind) + '_amount', win = windowSql('service_start::date', n.window_days);
        return per('(SELECT patient_id, ' + col + ' AS amt FROM cl WHERE TRUE' + win + ') x', cmp('COALESCE(' + n.agg + '(x.amt), 0)', n.amount));
      }
      if (b === 'high_cost') {   // same ranking as High-cost claimants: by paid amount, ties by id
        const win = windowSql('x.service_start::date', n.window_days), pct = q.add(n.percent, 'numeric');
        return 'SELECT patient_id FROM (SELECT p.patient_id, COALESCE(sum(x.paid_amount), 0) AS paid, row_number() OVER (ORDER BY COALESCE(sum(x.paid_amount), 0) DESC, p.patient_id) AS rn, count(*) OVER () AS n FROM p LEFT JOIN cl x ON x.patient_id = p.patient_id' + win +
          ' GROUP BY p.patient_id) r WHERE paid > 0 AND rn <= ceil(n * ' + pct + ' / 100)';
      }
      const active = "COALESCE(c.status, 'active') NOT IN ('entered-in-error', 'draft')";   // same rule as the insurance analytics
      if (b === 'payer') {
        const on = n.on ? q.add(n.on, 'date') : (DATED.includes(model.mode) && n.uninsured ? REF : null);
        const at = on ? ' AND c.period_start <= ' + on + ' AND (c.period_end IS NULL OR c.period_end >= ' + on + ')' : '';
        const types = n.uninsured ? '' : ' AND c.payer_type_code = ANY(' + q.add(n.payer_types, 'text[]') + ')';
        return all('p') + ' WHERE patient_id ' + (n.uninsured ? 'NOT ' : '') + 'IN (SELECT c.patient_id FROM cv c WHERE c.patient_id IS NOT NULL AND ' + active + types + at + ')';
      }
      if (b === 'coverage_gap') {   // days of the window not inside any coverage period (overlaps counted once)
        const days = q.add(n.window_days, 'int'), start = '(' + REF + ' - ' + days + ' + 1)';
        const spans = 'SELECT c.patient_id, GREATEST(c.period_start, ' + start + ') AS s, LEAST(COALESCE(c.period_end, ' + REF + '), ' + REF + ') + 1 AS e FROM cv c WHERE c.period_start IS NOT NULL AND ' + active;
        const merged = 'SELECT patient_id, s, e, max(e) OVER (PARTITION BY patient_id ORDER BY s, e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev FROM (' + spans + ') a WHERE e > s';
        return per('(SELECT patient_id, GREATEST(0, e - GREATEST(s, COALESCE(prev, s))) AS covered FROM (' + merged + ') m) x', cmp(days + ' - COALESCE(sum(x.covered), 0)', n.days));
      }
      // last_seen_gap: no encounter in the last N days (people with none at all count)
      return all('p') + ' EXCEPT SELECT patient_id FROM en WHERE start_date::date > ' + REF + ' - ' + q.add(n.days, 'int');
    }

    function expr(n) {
      if (n.op === 'not') return '(SELECT patient_id FROM p EXCEPT ' + expr(n.children[0]) + ')';
      if (n.op) return n.children.length === 1 ? expr(n.children[0]) : '(' + n.children.map(c => expr(c)).join(n.op === 'and' ? ' INTERSECT ' : ' UNION ') + ')';
      const name = 'blk' + (ctes.length + 1);
      ctes.push(name + ' AS (' + patients(n) + ')'); order.push(n);
      return '(SELECT patient_id FROM ' + name + ')';
    }
    const top = expr(model.root);
    return { sql: { ctes: ctes.join(',\n'), select: 'SELECT DISTINCT patient_id FROM ' + top + ' result WHERE patient_id IS NOT NULL ORDER BY patient_id' }, params, q, order, labFlags: need.labFlags, explain: explain(model, opts) };
  }

  // ---- cohort criteria (P7b) -----------------------------------------------------------------------------------------
  // compileCriteria(model, { codes, asOf }) -> { criteria, explain }. One boolean expression over the patient table `fhir_patient`, the form a cohort stores:
  // every block is an EXISTS / count over the plain `fhir_<type>` tables (never the dx / ob views), code lists are literal (hierarchy already expanded),
  // AND / OR / NOT map one to one. `asOf` (YYYY-MM-DD, the scope's data date) is written in as a literal: windows are fixed when the cohort is created.
  // Refused with a message that names the block (status 400, .errors): lab "outside the reference range" (P7b-b), high-cost percent (it ranks the whole cohort,
  // so it cannot be a per-patient test), time relations that need death, first / last / mean results, or reference ranges.
  const icdCat = c => (/^[A-Za-z][0-9]{2}/.test(String(c)) ? String(c).slice(0, 3) : null);
  function compileCriteria(model, opts) {
    opts = opts || {};
    const K = require('./knowledge').snomedQuery._test, blocksList = require('./pattern-blocks').BLOCKS;
    const refuse = (n, why) => { const b = blocksList.find(x => x.id === n.block), label = b ? b.label : n.block; const m = 'Cannot make cohort criteria from the "' + label + '" block: ' + why; throw Object.assign(new Error(m), { status: 400, errors: [{ id: n.id, message: m }] }); };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(opts.asOf || ''))) throw Object.assign(new Error('The data date of the cohort is not known.'), { status: 400, errors: [] });
    const lit = v => "'" + String(v).replace(/\u0000/g, '').replace(/'/g, "''") + "'";
    const nl = v => { const x = Number(v); if (!Number.isFinite(x)) throw Object.assign(new Error('A number in the query is not valid.'), { status: 400, errors: [] }); return String(x); };
    const REF = lit(opts.asOf) + '::date', P = 'fhir_patient.patient_id';
    const cmp = (expr, c) => (c.op === 'between' ? expr + ' BETWEEN ' + nl(c.value[0]) + ' AND ' + nl(c.value[1]) : expr + ' ' + SQL_OP[c.op] + ' ' + nl(c.value));
    const win = (col, days) => (days ? ' AND ' + col + ' > ' + REF + ' - ' + nl(days) + ' AND ' + col + ' <= ' + REF : '');
    const byId = new Map(); (function index(n) { byId.set(n.id, n); if (n.children) n.children.forEach(index); })(model.root);
    // ICD-10 codes whose 3-character category the caller has checked against the data (opts.prefixes[node id]) become one LIKE per category
    const inList = (col, sys, codes, n) => {
      const pre = sys === 'icd10' && opts.prefixes && opts.prefixes[n.id] ? new Set(opts.prefixes[n.id]) : null, u = [...new Set(codes)];
      const rest = pre ? u.filter(c => !pre.has(icdCat(c))) : u, parts = pre ? [...pre].map(c => col + ' LIKE ' + lit(c + '%')) : [];
      if (rest.length) parts.push(col + ' IN (' + rest.map(lit).join(', ') + ')');
      return parts.length > 1 ? '(' + parts.join(' OR ') + ')' : parts[0];
    };
    const TBL = { dx: ['fhir_diagnosis', 'onset_date'], ob: ['fhir_observation', 'effective_date'], rx: ['fhir_medication', 'prescribed_date'], pr: ['fhir_procedure', 'performed_date'], al: ['fhir_allergy', null], im: ['fhir_immunization', 'occurrence_date'] };
    const CODECOL = { dx: 'code', ob: 'code', rx: 'medication_code', pr: 'code', im: 'vaccine_code' };

    // the dated rows of one block: { t: table, a: alias, where: [...], d: date expression, v: value expression }
    function source(n, a) {
      if (CODED.includes(n.block)) {
        const view = { condition: 'dx', lab: 'ob', medication: 'rx', procedure: 'pr', allergy: 'al', immunization: 'im' }[n.block], list = (opts.codes && opts.codes[n.id]) || n.codes;
        const j = a + '.json_content', coding = k => j + "->'" + PATHS[view] + "'->'coding'->0->>'" + k + "'";
        const code = view === 'al' ? coding('code') : a + '.' + CODECOL[view];
        const sysExpr = view === 'dx' || view === 'ob' ? a + '.code_system' : coding('system');
        if (n.abnormal) refuse(n, 'the "outside the reference range" test depends on ranges worked out from all results in the cohort (most common range, flags, percentiles), so it cannot be written as a test on one patient. Compare the value instead.');
        let match;
        if (model.mode === 'v1') {
          const names = [...new Set(list.map(c => (c.display || '').trim()).filter(Boolean))].map(s => lit('%' + s.replace(/[\\%_]/g, '\\$&') + '%'));
          match = names.length ? 'COALESCE(' + coding('display') + ', ' + j + "->'" + PATHS[view] + "'->>'text') ILIKE ANY (ARRAY[" + names.join(', ') + '])' : 'FALSE';
        } else {
          const by = new Map(); for (const c of list) { if (!by.has(c.sys)) by.set(c.sys, []); by.get(c.sys).push(c.code); }
          match = '(' + [...by].map(([sys, codes]) => '(' + inList(code, sys, codes, n) + ' AND ' + K.sysCase(view, code, sysExpr) + ' = ' + lit(sys) + ')').join(' OR ') + ')';
          if (ENRICHED.includes(model.mode) && (model.enrich || []).includes(view) && opts.enrichTable !== false) {   // V3 / V5: a record with no source code takes the approved code of its normalized text (code_enrichment, plain SQL)
            const E = require('./analytics').enrich, D = E.ENRICH_DOMAINS[view], colOf = view === 'al' ? null : CODECOL[view];
            const at = x => x.replace(/\bj\b/g, j).replace(/\bsubstance\b/g, a + '.substance').replace(/\(code\)/g, '(' + (colOf ? a + '.' + colOf : code) + ')');
            const ok = E.ENRICH_OK.replace(/\b(status|assertion|code)\b/g, 'e.$1');
            const by2 = [...by].map(([sys, codes]) => '(' + inList('btrim(e.code)', sys, codes, n) + ' AND ' + K.sysCase(view, 'btrim(e.code)', 'e.system') + ' = ' + lit(sys) + ')').join(' OR ');
            match = '(' + match + ' OR (' + at(D.src) + ' IS NULL AND EXISTS (SELECT 1 FROM code_enrichment e WHERE e.domain = ' + lit(view) + ' AND e.text_key = ' + E.normSql(at(D.name)) + ' AND ' + ok + ' AND (' + by2 + '))))';
          }
        }
        const where = [match];
        if (n.status === 'active') { const st = K.STATUS[view]; where.push('COALESCE(lower(' + st.path.replace('json_content', j) + "), 'active') IN (" + st.active.map(lit).join(', ') + ')'); }
        const col = TBL[view][1] ? a + '.' + TBL[view][1] : null;
        if (col && n.window_days) where.push(win(col + '::date', n.window_days).slice(5));
        if (n.value) where.push('lower(' + a + '.unit) = lower(' + lit(n.value.unit) + ')');
        return { t: TBL[view][0], a, where, d: col ? col + '::date' : null, v: view === 'ob' ? a + '.value' : null, view };
      }
      const col = c => a + '.' + c, w = [], d = n.block === 'readmission' || n.block === 'discharge' ? col('end_date') + '::date' : col('start_date') + '::date';
      if (n.block === 'los') w.push(col('encounter_type') + " = 'IMP'", col('end_date') + ' IS NOT NULL', cmp('(' + col('end_date') + '::date - ' + col('start_date') + '::date)', n.days));
      else if (n.block === 'icu') w.push(col('encounter_type') + " = 'ACUTE'", col('json_content') + "->'type'->0->>'text' = 'Intensive care unit stay'");
      else if (n.block === 'readmission') w.push(col('encounter_type') + " = 'IMP'", col('end_date') + ' IS NOT NULL', 'EXISTS (SELECT 1 FROM fhir_encounter b WHERE b.patient_id = ' + col('patient_id') + " AND b.encounter_type = 'IMP' AND b.start_date > " + col('end_date') + ' AND b.start_date <= ' + col('end_date') + ' + make_interval(days => ' + nl(n.days) + '))');
      else if (n.block === 'discharge') w.push(col('encounter_type') + " = 'IMP'", col('json_content') + "->'hospitalization'->'dischargeDisposition'->'coding'->0->>'code' IN (" + n.disposition.split(',').map(lit).join(', ') + ')');
      else refuse(n, 'this block cannot be used with a time relation or as its anchor in cohort criteria.');
      if (n.window_days) w.push(win(d, n.window_days).slice(5));
      return { t: 'fhir_encounter', a, where: w, d, v: null, view: 'en' };
    }

    function eventTest(n) {
      const s = source(n, 'x'), where = s.where.slice();
      if (n.time) {
        if (n.pick === 'first' || n.pick === 'last' || n.pick === 'mean') refuse(n, 'a time relation together with first, last or mean result is not available in cohort criteria yet.');
        const an = byId.get(n.time.anchor);
        if (an.pick === 'first' || an.pick === 'last' || an.pick === 'mean') refuse(an, 'used as the anchor of a time relation, a first, last or mean result is not available in cohort criteria yet.');
        const y = source(an, 'y'), yw = y.where.slice(); if (an.value) yw.push(cmp(y.v, an.value));
        const t = n.time, gap = t.days === undefined ? null : nl(t.days);
        const rel = t.rel === 'after' ? s.d + ' > ' + y.d + (gap ? ' AND ' + s.d + ' - ' + y.d + ' <= ' + gap : '') : t.rel === 'before' ? s.d + ' < ' + y.d + (gap ? ' AND ' + y.d + ' - ' + s.d + ' <= ' + gap : '') : 'abs(' + s.d + ' - ' + y.d + ') <= ' + gap;
        where.push('EXISTS (SELECT 1 FROM ' + y.t + ' y WHERE y.patient_id = x.patient_id AND ' + yw.join(' AND ') + ' AND ' + rel + ')');
      }
      const from = ' FROM ' + s.t + ' x WHERE x.patient_id = ' + P + ' AND ';
      if (s.view === 'ob' && (n.pick === 'first' || n.pick === 'last' || n.pick === 'mean')) {
        if (n.pick === 'mean') return n.value ? 'COALESCE((SELECT avg(x.value)' + from + where.join(' AND ') + ') ' + cmp('', n.value).trim() + ', FALSE)' : 'EXISTS (SELECT 1' + from + where.join(' AND ') + ')';
        if (!n.value) return 'EXISTS (SELECT 1' + from + where.join(' AND ') + ' AND ' + s.d + ' IS NOT NULL)';
        return 'COALESCE((SELECT x.value' + from + where.join(' AND ') + ' AND ' + s.d + ' IS NOT NULL ORDER BY ' + s.d + (n.pick === 'last' ? ' DESC' : ' ASC') + ', x.value DESC LIMIT 1) ' + cmp('', n.value).trim() + ', FALSE)';
      }
      if (n.value && s.v) where.push(cmp(s.v, n.value));
      const body = from + where.join(' AND ');
      return n.at_least ? '(SELECT count(*)' + body + ') >= ' + nl(n.at_least) : 'EXISTS (SELECT 1' + body + ')';
    }
    const active = "COALESCE(c.status, 'active') NOT IN ('entered-in-error', 'draft')";
    const eob = 'fhir_eob x WHERE x.patient_id = ' + P + " AND (x.fhir_resource_type <> 'Claim' OR NOT EXISTS (SELECT 1 FROM fhir_eob e WHERE e.patient_id = x.patient_id AND e.fhir_resource_type = 'ExplanationOfBenefit' AND regexp_replace(e.json_content #>> '{claim,reference}', '^(urn:uuid:|.*Claim/)', '') = substr(x.fhir_resource_id, 7)))";

    function test(n) {
      const b = n.block;
      if (CODED.includes(b) || b === 'los' || b === 'icu' || b === 'readmission' || b === 'discharge') return eventTest(n);
      if (b === 'death') {
        const dd = "CASE WHEN fhir_patient.json_content->>'deceasedDateTime' ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])' THEN left(fhir_patient.json_content->>'deceasedDateTime', 10)::date END";
        const dead = "COALESCE(((fhir_patient.json_content->>'deceasedDateTime' IS NOT NULL OR fhir_patient.json_content->>'deceasedBoolean' = 'true')" + win(dd, n.window_days) + '), FALSE)';
        return n.died === false ? 'NOT ' + dead : dead;
      }
      if (b === 'demographic') {
        const w = [];
        if (n.age) w.push('fhir_patient.birth_date IS NOT NULL AND ' + cmp('extract(year FROM age(' + REF + ', fhir_patient.birth_date))', n.age));
        if (n.sex) w.push("COALESCE(lower(fhir_patient.gender), 'unknown') = " + lit(n.sex));
        return '(' + (w.join(' AND ') || 'TRUE') + ')';
      }
      if (b === 'utilization') return '(' + cmp('(SELECT count(*) FROM fhir_encounter x WHERE x.patient_id = ' + P + ' AND x.encounter_type = ' + lit(n.cls) + win('x.start_date::date', n.window_days) + ')', n.count) + ')';
      if (b === 'last_seen_gap') return 'NOT EXISTS (SELECT 1 FROM fhir_encounter x WHERE x.patient_id = ' + P + ' AND x.start_date::date > ' + REF + ' - ' + nl(n.days) + ')';
      if (b === 'claim_count') return '(' + cmp('(SELECT count(*) FROM ' + eob + (n.denied_only ? " AND x.outcome = 'denied'" : '') + win('x.service_start::date', n.window_days) + ')', n.count) + ')';
      if (b === 'claim_amount') {
        const kind = { billed: 'billed', allowed: 'allowed', paid: 'paid', patient: 'patient' }[n.amount_kind], agg = { sum: 'sum', avg: 'avg', max: 'max', min: 'min' }[n.agg];
        if (!kind || !agg) refuse(n, 'the amount or the way of adding it up is not known.');
        return '(' + cmp('COALESCE((SELECT ' + agg + '(x.' + kind + '_amount) FROM ' + eob + win('x.service_start::date', n.window_days) + '), 0)', n.amount) + ')';
      }
      if (b === 'payer') {
        const on = n.on ? lit(n.on) + '::date' : (DATED.includes(model.mode) && n.uninsured ? REF : null);
        const at = on ? ' AND c.period_start <= ' + on + ' AND (c.period_end IS NULL OR c.period_end >= ' + on + ')' : '';
        const types = n.uninsured ? '' : ' AND c.payer_type_code IN (' + n.payer_types.map(lit).join(', ') + ')';
        return (n.uninsured ? 'NOT ' : '') + 'EXISTS (SELECT 1 FROM fhir_coverage c WHERE c.patient_id = ' + P + ' AND ' + active + types + at + ')';
      }
      if (b === 'coverage_gap') {
        const days = nl(n.window_days), start = '(' + REF + ' - ' + days + ' + 1)';
        const spans = 'SELECT GREATEST(c.period_start, ' + start + ') AS s, LEAST(COALESCE(c.period_end, ' + REF + '), ' + REF + ') + 1 AS e FROM fhir_coverage c WHERE c.patient_id = ' + P + ' AND c.period_start IS NOT NULL AND ' + active;
        const merged = 'SELECT s, e, max(e) OVER (ORDER BY s, e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev FROM (' + spans + ') a WHERE e > s';
        return '(' + cmp('(' + days + ' - COALESCE((SELECT sum(GREATEST(0, e - GREATEST(s, COALESCE(prev, s)))) FROM (' + merged + ') m), 0))', n.days) + ')';
      }
      return refuse(n, 'it ranks everyone in the cohort, so it cannot be written as a test on one patient. Use a claim amount block instead.');
    }
    function expr(n) {
      if (n.op === 'not') return 'NOT (' + expr(n.children[0]) + ')';
      if (n.op) return n.children.length === 1 ? expr(n.children[0]) : '(' + n.children.map(expr).join(n.op === 'and' ? ' AND ' : ' OR ') + ')';
      return test(n);
    }
    return { criteria: expr(model.root), explain: explain(model, opts) };
  }

  // a plain English paragraph from fixed templates (no language model)
  function explain(model, opts) {
    const blocks = require('./pattern-blocks').BLOCKS;
    const byId = new Map(); (function index(n) { byId.set(n.id, n); if (n.children) n.children.forEach(index); })(model.root);
    const names = n => {
      const list = n.codes.slice(0, 5).map(c => (c.display || c.code) + ' (' + SYS_NAME[c.sys] + ' ' + c.code + ')').join(' or ') + (n.codes.length > 5 ? ' or ' + (n.codes.length - 5) + ' more' : '');
      const all = opts && opts.codes && opts.codes[n.id];
      return list + (n.match && n.match !== 'exact' ? ' and ' + n.match + (all ? ' (' + all.length + ' codes in all)' : '') : '');
    };
    const win = n => (n.window_days ? ' in the last ' + n.window_days + ' days' : '');
    const leaf = n => {
      const times = n.at_least ? ' at least ' + n.at_least + ' times' : '';
      let t;
      if (n.block === 'condition') t = 'have ' + (n.status === 'active' ? 'an active ' : '') + 'condition ' + names(n) + times + win(n);
      else if (n.block === 'lab') t = 'have ' + (n.pick && n.pick !== 'any' ? 'a ' + n.pick + ' ' : 'a ') + 'result for ' + names(n) + (n.value ? ' ' + words(n.value) : '') + (n.abnormal ? ' flagged abnormal' : '') + times + win(n);
      else if (n.block === 'medication') t = 'have ' + (n.status === 'active' ? 'an active ' : 'a ') + 'prescription for ' + names(n) + times + win(n);
      else if (n.block === 'procedure') t = 'had procedure ' + names(n) + times + win(n);
      else if (n.block === 'allergy') t = 'have ' + (n.status === 'active' ? 'an active ' : 'an ') + 'allergy to ' + names(n);
      else if (n.block === 'immunization') t = 'had immunization ' + names(n) + times + win(n);
      else if (n.block === 'demographic') t = 'are ' + [n.age ? 'aged ' + words(n.age) : '', n.sex || ''].filter(Boolean).join(' and ');
      else if (n.block === 'utilization') t = 'have ' + words(n.count) + ' ' + { IMP: 'inpatient', EMER: 'emergency', AMB: 'outpatient' }[n.cls] + ' visits' + win(n);
      else if (n.block === 'los') t = 'had an inpatient stay lasting ' + words(n.days) + ' days' + win(n);
      else if (n.block === 'icu') t = 'had an ICU stay' + win(n);
      else if (n.block === 'readmission') t = 'were readmitted within ' + n.days + ' days of an inpatient discharge' + win(n);
      else if (n.block === 'discharge') t = 'were discharged with disposition ' + n.disposition + win(n);
      else if (n.block === 'payer') t = (n.uninsured ? 'have no coverage' : 'are covered by ' + n.payer_types.join(' or ')) + (n.on ? ' on ' + n.on : '');
      else if (n.block === 'coverage_gap') t = 'have ' + words(n.days) + ' days without coverage in the last ' + n.window_days + ' days';
      else if (n.block === 'claim_amount') t = 'have a ' + (n.agg === 'sum' ? 'total ' : 'largest ') + n.amount_kind + ' claim amount ' + words(n.amount) + ' USD' + win(n);
      else if (n.block === 'claim_count') t = 'have ' + words(n.count) + (n.denied_only ? ' denied' : '') + ' claims' + win(n);
      else if (n.block === 'high_cost') t = 'are in the top ' + n.percent + ' percent by paid amount' + win(n);
      else if (n.block === 'death') t = (n.died === false ? 'have not died' : 'have died') + win(n);
      else t = 'have had no encounter for ' + n.days + ' days';
      if (n.time) { const a = byId.get(n.time.anchor), ab = blocks.find(b => b.id === a.block).label.toLowerCase() + (a.codes ? ' ' + names(a) : ''); t += ', ' + (n.time.rel === 'within_days' ? 'within ' + n.time.days + ' days of' : n.time.rel + (n.time.days !== undefined ? ' (by at most ' + n.time.days + ' days)' : '')) + ' the ' + ab; }
      return t;
    };
    const say = (n, inner) => {
      if (n.op === 'not') return 'do not match (' + say(n.children[0], false) + ')';
      if (n.op) { const t = n.children.map(c => say(c, true)).join(n.op === 'and' ? ', and ' : ', or '); return inner && n.children.length > 1 ? '(' + t + ')' : t; }
      return leaf(n);
    };
    return 'Patients who ' + say(model.root, false) + '.' + (model.mode === 'v1' ? ' Matched by text (V1).' : ['v3', 'v5'].includes(model.mode) ? ' Includes approved enrichment codes.' : '');
  }

  function selftest() {
    const assert = require('assert');
    const dm = { block: 'condition', id: 'a', codes: [{ sys: 'snomed', code: '44054006', display: 'Type 2 diabetes' }], match: 'descendants' };
    const lab = { block: 'lab', id: 'b', codes: [{ sys: 'loinc', code: '4548-4', display: 'HbA1c' }], value: { op: '>=', value: '8', unit: '%' } };
    const q = (children, mode, op) => ({ version: 1, mode: mode || 'v4', root: { op: op || 'and', children } });
    const good = m => { const r = validate(m); assert.deepStrictEqual(r.errors, []); return r.model; };
    const bad = (m, re) => { const r = validate(m); assert(!r.ok && r.model === null && r.errors.some(e => re.test(e.message)), re + ' not in ' + JSON.stringify(r.errors.map(e => e.message))); return r; };

    // normalizing: defaults, operator aliases, numbers from text, enrich only in V3 / V5, stable on a second pass
    const m = good(q([dm, { op: 'not', children: [{ block: 'medication', codes: [{ sys: 'rxnorm', code: '6809' }] }] }, lab]));
    assert.deepStrictEqual(m.root.children[2].value, { op: 'gte', value: 8, unit: '%' });
    assert.strictEqual(m.root.children[2].pick, 'any');
    assert.strictEqual(m.root.children[1].children[0].status, 'any');
    assert.deepStrictEqual(good(m), m);
    assert.deepStrictEqual(good(Object.assign(q([dm], 'v3'), { enrich: ['ob', 'dx'] })).enrich, ['dx', 'ob']);
    assert.deepStrictEqual(good(Object.assign(q([dm], 'v2'), { enrich: ['dx'] })).enrich, []);

    // shape and limits
    bad(null, /object/); bad(q([dm], 'v9'), /V1 to V5/); bad(q([]), /at least one block/); bad(Object.assign(q([dm]), { sql: 'x' }), /Unknown field "sql"/);
    bad(q([{ op: 'and', children: [] }]), /Group 1 is empty/); bad(q([{ op: 'not', children: [dm, lab] }]), /exactly one/); bad(q([{ op: 'xor', children: [dm] }]), /unknown logic/);
    let deep = dm; for (let i = 0; i < LIMITS.depth; i++) deep = { op: 'and', children: [deep] }; bad({ mode: 'v4', root: deep }, /too deeply/);
    bad(q(Array.from({ length: LIMITS.nodes }, () => ({ block: 'death' }))), /Too many/);
    bad(q([dm, Object.assign({}, lab, { id: 'a' })]), /used twice/);
    assert.strictEqual(bad(q([dm, { block: 'nope', id: 'z' }]), /Block 2: unknown block "nope"/).errors[0].id, 'z');

    // codes, unknown fields, values
    bad(q([Object.assign({}, dm, { codes: [] })]), /Block 1 Condition: choose at least one code/);
    bad(q([Object.assign({}, dm, { codes: [{ sys: 'loinc', code: '1' }] })]), /not used by this block/);
    bad(q([Object.assign({}, dm, { where: '1=1' })]), /unknown field "where"/);
    bad(q([Object.assign({}, dm, { codes: [{ sys: 'snomed', code: '1' }] })], 'v1'), /needs its display/);
    bad(q([Object.assign({}, lab, { value: { op: 'gte', value: 8 } })]), /unit/);
    bad(q([Object.assign({}, lab, { value: { op: 'between', value: [9, 8], unit: '%' } })]), /first number/);
    bad(q([Object.assign({}, lab, { value: { op: 'like', value: 8, unit: '%' } })]), /unknown comparison/);
    bad(q([Object.assign({}, dm, { at_least: 0 })]), /at least/);
    assert.strictEqual(good(q([Object.assign({}, dm, { at_least: 2 })])).root.children[0].at_least, 2);
    assert.strictEqual(good(q([{ block: 'immunization', codes: [{ sys: 'other', code: '140' }] }])).root.children[0].codes[0].sys, 'cvx');

    // mode rules: block, parameter, time relation
    bad(q([{ block: 'readmission' }], 'v2'), /not available in V2/);
    bad(q([Object.assign({}, dm, { window_days: 30 })], 'v2'), /only in V4 and V5/);
    for (const v of ['v1', 'v2', 'v3']) bad(q([dm, Object.assign({}, lab, { time: { rel: 'after', anchor: 'a' } })], v), /time relation needs dates/);
    const t = (time, extra) => q([dm, Object.assign({}, lab, { time })].concat(extra || []));
    assert.deepStrictEqual(good(t({ rel: 'within_days', days: '30', anchor: 'a' })).root.children[1].time, { rel: 'within_days', anchor: 'a', days: 30 });
    bad(t({ rel: 'within_days', anchor: 'a' }), /number of days/);
    bad(t({ rel: 'after', anchor: 'zz' }), /no longer exists/); bad(t({ rel: 'after', anchor: 'b' }), /own anchor/); bad(t({ rel: 'after' }), /choose the anchor/);
    bad(q([{ block: 'allergy', id: 'x', codes: [{ sys: 'snomed', code: '1' }] }, Object.assign({}, lab, { time: { rel: 'after', anchor: 'x' } })]), /anchor has no event date/);
    bad(q([{ block: 'demographic', sex: 'female', time: { rel: 'after', anchor: 'a' } }, dm]), /no event date/);
    bad(q([{ op: 'not', children: [dm] }, Object.assign({}, lab, { time: { rel: 'after', anchor: 'a' } })]), /under NOT/);
    bad(q([Object.assign({}, dm, { time: { rel: 'after', anchor: 'b' } }), Object.assign({}, lab, { time: { rel: 'after', anchor: 'a' } })]), /own time relation/);

    // the other blocks
    const one = (n, v) => good(q([n], v)).root.children[0];
    assert.deepStrictEqual(one({ block: 'demographic', age: { op: 'between', value: [40, 65] } }).age, { op: 'between', value: [40, 65] });
    bad(q([{ block: 'demographic' }]), /age or a sex/);
    assert.strictEqual(one({ block: 'utilization', count: { op: 'gte', value: 2 } }).cls, 'IMP');
    bad(q([{ block: 'utilization' }]), /number of visits/); bad(q([{ block: 'utilization', count: { op: 'gte', value: 1.5 } }]), /whole number/);
    assert.strictEqual(one({ block: 'readmission' }).days, 30);
    assert.deepStrictEqual(one({ block: 'claim_count' }).count, { op: 'gte', value: 1 });
    assert.deepStrictEqual(one({ block: 'payer', payer_types: 'medicare' }).payer_types, ['medicare']);
    bad(q([{ block: 'payer' }]), /payer type/); bad(q([{ block: 'payer', uninsured: true, on: '2026-02-30' }]), /YYYY-MM-DD/);
    assert.strictEqual(one({ block: 'discharge', disposition: ' home , snf' }).disposition, 'home,snf');
    bad(q([{ block: 'discharge', disposition: "x'; drop" }]), /disposition codes/);
    bad(q([{ block: 'los' }]), /number of days/); bad(q([{ block: 'claim_amount' }]), /amount/); bad(q([{ block: 'coverage_gap' }]), /without coverage/); bad(q([{ block: 'last_seen_gap' }]), /number of days/);
    // compiler: golden strings; every $n has a parameter; values never appear in the SQL text
    const c = compile(good(q([dm, { op: 'not', children: [{ block: 'demographic', id: 'z', sex: 'female' }] }], 'v2')));
    assert.strictEqual(c.sql.select, 'SELECT DISTINCT patient_id FROM ((SELECT patient_id FROM blk1) INTERSECT (SELECT patient_id FROM p EXCEPT (SELECT patient_id FROM blk2))) result WHERE patient_id IS NOT NULL ORDER BY patient_id');
    assert.strictEqual(c.sql.ctes.split(',\nblk2')[1], " AS (SELECT patient_id FROM p WHERE COALESCE(lower(gender), 'unknown') = $3::text)");
    assert.ok(c.sql.ctes.startsWith('blk1 AS (SELECT patient_id FROM (SELECT patient_id, d FROM (SELECT x.patient_id, x.onset_date::date AS d FROM dx x WHERE ((x.code = ANY($1::text[]) AND (CASE'));
    assert.deepStrictEqual(c.params, [['44054006'], 'snomed', 'female']);
    assert.strictEqual(c.explain, 'Patients who have condition Type 2 diabetes (SNOMED CT 44054006) and descendants, and do not match (are female).');
    const nasty = compile(good(q([{ block: 'condition', codes: [{ sys: 'snomed', code: "1'; DROP TABLE x--", display: "50%_o'brien" }] }], 'v1')));
    assert.ok(!/DROP|brien/.test(nasty.sql.ctes + nasty.sql.select) && nasty.params[0][0] === "%50\\%\\_o'brien%");
    for (const mode of ['v1', 'v2', 'v5']) { const x = compile(good(q([Object.assign({}, lab, { value: undefined, abnormal: true })], mode))), used = new Set((x.sql.ctes.match(/\$\d+/g) || [])); assert.ok(x.labFlags && used.size === x.params.length, mode + ' abnormal: every parameter is used'); }
    bad(q([Object.assign({}, lab, { pick: 'last', at_least: 2 })]), /Which result/);
    // cohort criteria (P7b): golden pieces, literals only, the guard accepts them, refusals name the block
    const guard = require('./security').sqlGuard, kc = compileCriteria(good(q([dm, { op: 'not', children: [{ block: 'demographic', id: 'z', sex: 'female' }] }], 'v2')), { asOf: '2025-12-20' });
    assert.ok(kc.criteria.startsWith("(EXISTS (SELECT 1 FROM fhir_diagnosis x WHERE x.patient_id = fhir_patient.patient_id AND ((x.code IN ('44054006') AND (CASE WHEN btrim("));
    assert.ok(kc.criteria.endsWith("= 'snomed'))) AND NOT ((COALESCE(lower(fhir_patient.gender), 'unknown') = 'female')))"));
    assert.ok(guard.prepareCriteria(kc.criteria).ok && !/\$\d|\bdx\b|\bp\b/.test(kc.criteria.replace(/'[^']*'/g, '')));
    const kn = compileCriteria(good(q([{ block: 'condition', codes: [{ sys: 'snomed', code: "1'; DROP TABLE x--", display: "o'brien" }] }], 'v1')), { asOf: '2025-12-20' });
    assert.ok(kn.criteria.includes("'%o''brien%'") && guard.prepareCriteria(kn.criteria).ok && guard.prepareCriteria(kn.criteria).sql === kn.criteria);
    const kw = compileCriteria(good(q([Object.assign({}, lab, { window_days: 30, pick: 'last' }), { block: 'utilization', count: { op: 'gte', value: 2 } }], 'v4')), { asOf: '2025-12-20' });
    assert.ok(kw.criteria.includes("effective_date::date > '2025-12-20'::date - 30 AND x.effective_date::date <= '2025-12-20'::date") && kw.criteria.includes('ORDER BY x.effective_date::date DESC, x.value DESC LIMIT 1) >= 8'), kw.criteria);
    const refused = (m, o, re) => assert.throws(() => compileCriteria(good(m), o), e => e.status === 400 && re.test(e.message));
    refused(q([{ block: 'high_cost', percent: 10 }]), { asOf: '2025-12-20' }, /"High-cost[^"]*" block/);
    refused(q([Object.assign({}, lab, { value: undefined, abnormal: true })]), { asOf: '2025-12-20' }, /reference range/);
    refused(q([dm]), {}, /data date/);
    const ic = good(q([{ block: 'condition', id: 'i', codes: [{ sys: 'icd10', code: 'E11.0' }, { sys: 'icd10', code: 'E11.9' }, { sys: 'icd10', code: 'I10' }] }], 'v2')), ki = compileCriteria(ic, { asOf: '2025-12-20', prefixes: { i: ['E11'] } });
    assert.ok(ki.criteria.includes("(x.code LIKE 'E11%' OR x.code IN ('I10')) AND") && !ki.criteria.includes("'E11.0'"), ki.criteria);
    console.log('pattern-query selftest OK');
  }

  const api = { validate, compile, compileCriteria, icdCat, explain, comparisons, LIMITS, OPS, OP_ALIAS, CODED, COUNTABLE, EVENTS, RELS, DATED };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Object.assign(api, { selftest }); if (require.main === module && process.argv.includes('--selftest')) selftest(); }
  else root.VRQuery = api;
})(typeof window !== 'undefined' ? window : globalThis);
