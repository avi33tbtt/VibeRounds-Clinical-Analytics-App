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
    console.log('pattern-query selftest OK');
  }

  const api = { validate, comparisons, LIMITS, OPS, OP_ALIAS, CODED, COUNTABLE, EVENTS, RELS, DATED };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Object.assign(api, { selftest }); if (require.main === module && process.argv.includes('--selftest')) selftest(); }
  else root.VRQuery = api;
})(typeof window !== 'undefined' ? window : globalThis);
