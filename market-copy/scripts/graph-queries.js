'use strict';
// Encyclopedia chunk 3.4: graph queries over the relation sets. By code and id only, no LLM, no patient data kept. Prototype, synthetic data only.
//   buildGraph({ sets, elements })              -> graph
//   fromElement(g, id, opts)                    bottom-up: what an element points at, and what points at it
//   fromDisease(g, id, opts)                    top-down: from a condition element, everything it reaches (signals, requires, measuredBy), with the path
//   fromAvailable(g, codes, opts)               context-driven: codes a patient has [{system, code}] -> matched elements, and elements those signal that are not yet available
// opts.includeDraft (default false): draft relations are left out unless asked; every result line carries its reviewStatus either way.
// opts.depth (fromDisease, default 3, at most 6).
//   node scripts/graph-queries.js element <id> | disease <id> | codes <system|code> [...]   (draft included, for looking)

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FOLLOW = ['signals', 'requires', 'measuredBy'];   // memberOf and involves are not followed top-down

function load() {
  const read = type => {
    const dir = path.join(ROOT, 'encyclopedia', type);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort().flatMap(id => fs.readdirSync(path.join(dir, id)).sort().map(f => JSON.parse(fs.readFileSync(path.join(dir, id, f), 'utf8'))));
  };
  return { sets: read('relation-set'), elements: read('encyclopedia-element') };
}

function buildGraph({ sets, elements }) {
  const g = { elements: new Map(), relations: [], out: new Map(), inn: new Map(), byCode: new Map() };
  for (const e of elements) {
    g.elements.set(e.id, e);
    for (const c of (e.anchor && e.anchor.codes) || []) {
      const k = `${c.system}|${c.code}`;
      if (!g.byCode.has(k)) g.byCode.set(k, []);
      g.byCode.get(k).push(e.id);
    }
  }
  const add = (m, k, r) => { if (!m.has(k)) m.set(k, []); m.get(k).push(r); };
  for (const s of sets) for (const r of s.relations) {
    const rel = { set: s.id, id: r.id, relationType: r.relationType, from: `${r.from.kind}:${r.from.id}`, to: `${r.to.kind}:${r.to.id}`, reviewStatus: r.reviewStatus };
    g.relations.push(rel);
    add(g.out, rel.from, rel);
    add(g.inn, rel.to, rel);
  }
  return g;
}

const use = (list, opts) => (list || []).filter(r => (opts && opts.includeDraft) || r.reviewStatus !== 'draft');
const view = r => ({ set: r.set, relation: r.id, relationType: r.relationType, reviewStatus: r.reviewStatus });

function fromElement(g, id, opts = {}) {
  const key = `element:${id}`;
  if (!g.elements.has(id)) return { found: false, id, outgoing: [], incoming: [] };
  return {
    found: true, id,
    outgoing: use(g.out.get(key), opts).map(r => ({ ...view(r), to: r.to })),
    incoming: use(g.inn.get(key), opts).map(r => ({ ...view(r), from: r.from })),
  };
}

function fromDisease(g, id, opts = {}) {
  const el = g.elements.get(id);
  if (!el) return { found: false, id, reached: [] };
  if (el.kind !== 'condition') return { found: true, id, notCondition: true, reached: [] };
  const depth = Math.min(Math.max(opts.depth || 3, 1), 6);
  const seen = new Set([`element:${id}`]), reached = [];
  let layer = [{ node: `element:${id}`, via: [] }];
  for (let d = 1; d <= depth && layer.length; d++) {
    const next = [];
    for (const { node, via } of layer) for (const r of use(g.out.get(node), opts)) {
      if (!FOLLOW.includes(r.relationType) || seen.has(r.to)) continue;
      seen.add(r.to);
      const path2 = [...via, r.id];
      reached.push({ to: r.to, depth: d, path: path2, ...view(r) });
      next.push({ node: r.to, via: path2 });
    }
    layer = next;
  }
  return { found: true, id, reached };
}

// codes: [{ system, code }]. An element is "available" when one of its anchor codes is among them.
function fromAvailable(g, codes, opts = {}) {
  const matched = new Set(), unmatched = [];
  for (const c of codes || []) {
    const hit = g.byCode.get(`${c && c.system}|${c && c.code}`);
    if (hit) hit.forEach(id => matched.add(id)); else unmatched.push(c);
  }
  const have = new Set([...matched].map(id => `element:${id}`));
  const found = new Map();
  for (const id of matched) for (const r of use(g.out.get(`element:${id}`), opts)) {
    if (r.relationType !== 'signals' || !r.to.startsWith('element:') || have.has(r.to)) continue;
    const toId = r.to.slice(8);
    if (!found.has(toId)) found.set(toId, { element: toId, because: [] });
    found.get(toId).because.push({ from: id, ...view(r) });
  }
  const suggestions = [...found.values()].sort((a, b) => a.element.localeCompare(b.element));
  return { matched: [...matched].sort(), unmatched, suggestions, anyDraft: suggestions.some(s => s.because.some(b => b.reviewStatus === 'draft')) };
}

module.exports = { load, buildGraph, fromElement, fromDisease, fromAvailable };

if (require.main === module) {
  const [kind, ...rest] = process.argv.slice(2);
  const g = buildGraph(load()), opts = { includeDraft: true };
  let out;
  if (kind === 'element' && rest[0]) out = fromElement(g, rest[0], opts);
  else if (kind === 'disease' && rest[0]) out = fromDisease(g, rest[0], opts);
  else if (kind === 'codes' && rest.length) out = fromAvailable(g, rest.map(x => { const i = x.lastIndexOf('|'); return { system: x.slice(0, i), code: x.slice(i + 1) }; }), opts);
  else { console.error('Usage: node scripts/graph-queries.js element <id> | disease <id> | codes <system|code> [...]'); process.exit(2); }
  console.log(JSON.stringify(out, null, 2));
}
