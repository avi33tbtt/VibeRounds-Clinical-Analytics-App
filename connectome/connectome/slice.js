'use strict';
// Connectome slice contract, S6.13 (program/CONNECTOME_SLICES.md in the EMR repo, docs/SLICES.md here). Pure, no dependencies.
//   validateSlice(x)   -> { ok, errors: ["path: what is wrong"] }   checks shape, relations, and the checksum
//   sliceChecksum(x)   -> "sha256:<hex>" of the canonical bytes (sorted keys, no whitespace) of the slice without its `checksum`
//   mergeSlices([x])   -> { nodes, relations, concepts, requirements, checksums, conflicts }
// A slice holds knowledge only, never patient data. Relations use the Marketplace relation format (Market scripts/relation-schema.js,
// relation-set/1, as at Market dccbbe9) and element ids from the Marketplace encyclopedia; there is no second format. The relation rules
// below restate that validator (same types, end kinds, reviewed needs reviewer and evidence, no coOccursWith, no derived) and the selftest
// pins the table so a change in one place is noticed in the other.
// Self-test:  node src/connectome/slice.js --selftest

const crypto = require('crypto');

const FORMAT = 'connectome-slice/1';
const STATUSES = ['draft', 'released'];
const PACKAGE_TYPES = ['pathway', 'analytics-package', 'disease-module', 'profile', 'form', 'rule'];
const KINDS = ['element', 'group', 'pathway', 'form', 'rule', 'analytics-spec', 'fhir-path'];
const RELATION_TYPES = {
  requires:   { from: ['element', 'pathway', 'rule', 'analytics-spec'], to: ['element'] },
  signals:    { from: ['element', 'group'], to: ['pathway', 'element'] },
  memberOf:   { from: ['element'], to: ['group'] },
  measuredBy: { from: ['element'], to: ['form', 'fhir-path'] },
  involves:   { from: ['pathway'], to: ['pathway'] }
};
const SYSTEMS = ['http://snomed.info/sct', 'http://loinc.org', 'http://www.nlm.nih.gov/research/umls/rxnorm'];
const ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/;
const REL_ID = /^[a-z][a-z0-9-]*$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const CODE = /^[^\s|]{1,64}$/;
const SHA = /^sha256:[0-9a-f]{64}$/;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim() !== '' && v.length <= 1000;

function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
function sliceChecksum(slice) {
  const { checksum, ...rest } = slice;
  return 'sha256:' + crypto.createHash('sha256').update(canonical(rest)).digest('hex');
}

function validateSlice(s) {
  const errors = [];
  const bad = (at, m) => { errors.push(`${at}: ${m}`); };
  const fields = (o, at, req, opt = []) => {
    if (!isObj(o)) { bad(at, 'must be an object'); return false; }
    for (const k of req) if (!(k in o)) bad(`${at}.${k}`, 'is required');
    for (const k of Object.keys(o)) if (!req.includes(k) && !opt.includes(k)) bad(`${at}.${k}`, 'is not a field of this schema');
    return true;
  };
  const text = (v, at) => { if (!isText(v)) bad(at, 'must be non-empty text'); };
  const oneOf = (v, list, at) => { if (!list.includes(v)) bad(at, `must be one of: ${list.join(', ')}`); };
  const semver = (v, at) => { if (typeof v !== 'string' || !VERSION.test(v)) bad(at, 'must be MAJOR.MINOR.PATCH'); };
  const list = (v, at, each, nonEmpty) => {
    if (!Array.isArray(v) || (nonEmpty && !v.length)) { bad(at, nonEmpty ? 'must be a non-empty list' : 'must be a list'); return; }
    v.forEach((x, i) => each(x, `${at}[${i}]`, i));
  };

  if (!fields(s, 'slice', ['format', 'id', 'version', 'status', 'package', 'nodes', 'relations', 'concepts', 'requirements', 'checksum'])) return { ok: false, errors };
  if (s.format !== FORMAT) bad('slice.format', `must be "${FORMAT}"`);
  if (typeof s.id !== 'string' || !ID.test(s.id)) bad('slice.id', 'must be lower-case words with hyphens and dots');
  semver(s.version, 'slice.version');
  oneOf(s.status, STATUSES, 'slice.status');
  if (fields(s.package, 'slice.package', ['id', 'type', 'version'])) {
    if (typeof s.package.id !== 'string' || !ID.test(s.package.id)) bad('slice.package.id', 'must be a package id');
    oneOf(s.package.type, PACKAGE_TYPES, 'slice.package.type');
    semver(s.package.version, 'slice.package.version');
  }

  const nodeKeys = new Set();
  list(s.nodes, 'slice.nodes', (n, at) => {
    if (!fields(n, at, ['kind', 'id', 'version', 'name'])) return;
    oneOf(n.kind, KINDS, `${at}.kind`);
    if (n.kind === 'fhir-path') text(n.id, `${at}.id`);
    else if (typeof n.id !== 'string' || !ID.test(n.id)) bad(`${at}.id`, 'must be the id of an encyclopedia thing');
    semver(n.version, `${at}.version`);
    text(n.name, `${at}.name`);
    const k = `${n.kind}|${n.id}`;
    if (nodeKeys.has(k)) bad(`${at}.id`, 'is listed twice');
    nodeKeys.add(k);
  }, true);

  const relIds = new Set();
  list(s.relations, 'slice.relations', (r, at) => {
    if (!fields(r, at, ['id', 'relationType', 'from', 'to', 'rationale', 'source', 'reviewStatus', 'version'], ['reviewer', 'evidence'])) return;
    if (typeof r.id !== 'string' || !REL_ID.test(r.id)) bad(`${at}.id`, 'must be lower-case words with hyphens');
    else if (relIds.has(r.id)) bad(`${at}.id`, 'is used twice in this slice');
    else relIds.add(r.id);
    if (r.relationType === 'coOccursWith') bad(`${at}.relationType`, 'coOccursWith is derived and never a relation (D6)');
    else oneOf(r.relationType, Object.keys(RELATION_TYPES), `${at}.relationType`);
    const t = RELATION_TYPES[r.relationType];
    const keys = [];
    for (const side of ['from', 'to']) {
      const e = r[side];
      if (!fields(e, `${at}.${side}`, ['kind', 'id'], ['version'])) { keys.push(null); continue; }
      oneOf(e.kind, t ? t[side] : KINDS, `${at}.${side}.kind`);
      if ('version' in e) semver(e.version, `${at}.${side}.version`);
      const k = `${e.kind}|${e.id}`;
      if (!nodeKeys.has(k)) bad(`${at}.${side}`, 'is not listed in slice.nodes');
      keys.push(k);
    }
    if (keys[0] && keys[0] === keys[1]) bad(`${at}.to`, 'a thing cannot be related to itself');
    text(r.rationale, `${at}.rationale`);
    if (r.source === 'derived') bad(`${at}.source`, 'derived relations are not in v1 (D6)');
    else oneOf(r.source, ['authored'], `${at}.source`);
    semver(r.version, `${at}.version`);
    oneOf(r.reviewStatus, ['draft', 'reviewed'], `${at}.reviewStatus`);
    if (r.reviewStatus === 'reviewed') {
      if (!isText(r.reviewer)) bad(`${at}.reviewer`, 'a reviewed relation names its reviewer');
      if (!isText(r.evidence)) bad(`${at}.evidence`, 'a reviewed relation gives its evidence');
    } else {
      if ('reviewer' in r) bad(`${at}.reviewer`, 'a draft relation has no reviewer');
      if ('evidence' in r) text(r.evidence, `${at}.evidence`);
    }
  });

  // concepts: which codes stand for which element, so a matcher can go from a patient's code to the element.
  const codeOwner = new Set();
  list(s.concepts, 'slice.concepts', (c, at) => {
    if (!fields(c, at, ['element', 'codes'])) return;
    if (!nodeKeys.has(`element|${c.element}`)) bad(`${at}.element`, 'is not an element listed in slice.nodes');
    list(c.codes, `${at}.codes`, (x, cat) => {
      if (!fields(x, cat, ['system', 'code', 'version'])) return;
      oneOf(x.system, SYSTEMS, `${cat}.system`);
      if (typeof x.code !== 'string' || !CODE.test(x.code)) bad(`${cat}.code`, 'must be a code without spaces');
      text(x.version, `${cat}.version`);
      const k = `${x.system}|${x.code}`;
      if (codeOwner.has(k)) bad(`${cat}.code`, 'is already given to an element in this slice');
      codeOwner.add(k);
    }, true);
  });

  // requirements: what data a package needs, in element terms (the fever chart needs temperature readings at an interval).
  const reqIds = new Set();
  list(s.requirements, 'slice.requirements', (q, at) => {
    if (!fields(q, at, ['id', 'element', 'minReadings'], ['maxIntervalHours', 'note'])) return;
    if (typeof q.id !== 'string' || !REL_ID.test(q.id)) bad(`${at}.id`, 'must be lower-case words with hyphens');
    else if (reqIds.has(q.id)) bad(`${at}.id`, 'is used twice in this slice');
    else reqIds.add(q.id);
    if (!nodeKeys.has(`element|${q.element}`)) bad(`${at}.element`, 'is not an element listed in slice.nodes');
    if (!Number.isInteger(q.minReadings) || q.minReadings < 1) bad(`${at}.minReadings`, 'must be a whole number of 1 or more');
    if ('maxIntervalHours' in q && !(Number.isFinite(q.maxIntervalHours) && q.maxIntervalHours > 0)) bad(`${at}.maxIntervalHours`, 'must be a number above 0');
    if ('note' in q) text(q.note, `${at}.note`);
  });

  if (typeof s.checksum !== 'string' || !SHA.test(s.checksum)) bad('slice.checksum', 'must be sha256:<64 hex>');
  else if (!errors.length && s.checksum !== sliceChecksum(s)) bad('slice.checksum', 'does not match the content');
  return { ok: errors.length === 0, errors };
}

// Merge the slices of the installed packages. Same id and same content is kept once. Same id with different content (another version of a
// relation, node or requirement, or one code for two elements) is reported as a conflict and left out of the result, never merged silently.
function mergeSlices(slices) {
  const conflicts = [];
  const out = { nodes: [], relations: [], concepts: [], requirements: [], checksums: [], conflicts };
  const pick = (kind, key, items, label) => {
    const byKey = new Map();
    for (const { item, from } of items) {
      const k = key(item);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push({ item, from });
    }
    const kept = [];
    for (const [k, group] of [...byKey].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
      const forms = new Set(group.map(g => canonical(g.item)));
      if (forms.size === 1) kept.push(group[0].item);
      else conflicts.push({ kind, key: k, slices: [...new Set(group.map(g => g.from))].sort(), detail: label(group) });
    }
    return kept;
  };
  const all = f => slices.flatMap(s => f(s).map(item => ({ item, from: s.id })));
  out.checksums = slices.map(s => ({ id: s.id, version: s.version, checksum: s.checksum })).sort((a, b) => a.id < b.id ? -1 : 1);
  out.nodes = pick('node', n => `${n.kind}|${n.id}`, all(s => s.nodes), g => `versions ${g.map(x => x.item.version).join(', ')}`);
  out.relations = pick('relation', r => r.id, all(s => s.relations), g => `versions ${g.map(x => x.item.version).join(', ')}`);
  out.requirements = pick('requirement', q => q.id, all(s => s.requirements), () => 'different content');
  // concepts: one entry per element, codes unioned; one code for two elements is a conflict for that code.
  const owners = new Map();
  for (const s of slices) for (const c of s.concepts) for (const x of c.codes) {
    const k = `${x.system}|${x.code}`;
    if (!owners.has(k)) owners.set(k, []);
    owners.get(k).push({ element: c.element, x, from: s.id });
  }
  const byElement = new Map();
  for (const [k, list] of [...owners].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    if (new Set(list.map(l => l.element)).size > 1) { conflicts.push({ kind: 'code', key: k, slices: [...new Set(list.map(l => l.from))].sort(), detail: `elements ${[...new Set(list.map(l => l.element))].join(', ')}` }); continue; }
    if (new Set(list.map(l => l.x.version)).size > 1) { conflicts.push({ kind: 'code', key: k, slices: [...new Set(list.map(l => l.from))].sort(), detail: `versions ${list.map(l => l.x.version).join(', ')}` }); continue; }
    if (!byElement.has(list[0].element)) byElement.set(list[0].element, []);
    byElement.get(list[0].element).push(list[0].x);
  }
  out.concepts = [...byElement].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([element, codes]) => ({ element, codes }));
  return out;
}

module.exports = { FORMAT, RELATION_TYPES, validateSlice, sliceChecksum, mergeSlices, canonical };

if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('assert');
  const fs = require('fs');
  const path = require('path');
  const load = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'examples', 'slice-fever.json'), 'utf8'));
  const seal = s => { s.checksum = sliceChecksum(s); return s; };
  const ok = s => validateSlice(s).errors;

  // the draft fever example is valid and its checksum holds
  assert.deepStrictEqual(ok(load()), []);

  // the relation table is the Marketplace one (relation-set/1): five types, no coOccursWith
  assert.deepStrictEqual(Object.keys(RELATION_TYPES), ['requires', 'signals', 'memberOf', 'measuredBy', 'involves']);

  // each broken slice is refused with the path of the fault
  const cases = [
    ['slice.format', s => { s.format = 'x'; }],
    ['slice.extra', s => { s.extra = 1; }],
    ['slice.status', s => { s.status = 'live'; }],
    ['slice.nodes', s => { s.nodes = []; }],
    ['slice.relations[0].relationType', s => { s.relations[0].relationType = 'coOccursWith'; }],
    ['slice.relations[0].source', s => { s.relations[0].source = 'derived'; }],
    ['slice.relations[0].to.kind', s => { s.relations[0].to.kind = 'pathway'; }],
    ['slice.relations[0].to', s => { s.relations[0].to.id = 'core.unknown'; }],
    ['slice.relations[0].reviewer', s => { s.relations[0].reviewer = 'R'; }],
    ['slice.relations[0].evidence', s => { Object.assign(s.relations[0], { reviewStatus: 'reviewed', reviewer: 'R' }); }],
    ['slice.concepts[0].codes[0].system', s => { s.concepts[0].codes[0].system = 'http://hl7.org/fhir/sid/icd-10'; }],
    ['slice.concepts[0].element', s => { s.concepts[0].element = 'core.unknown'; }],
    ['slice.requirements[0].minReadings', s => { s.requirements[0].minReadings = 0; }],
    ['slice.requirements[0].element', s => { s.requirements[0].element = 'core.unknown'; }],
    ['slice.patient', s => { s.patient = 'Patient/1'; }]
  ];
  for (const [where, mutate] of cases) {
    const s = load(); mutate(s);
    if (where !== 'slice.format' && where !== 'slice.extra' && where !== 'slice.patient') seal(s);
    const e = ok(s);
    assert.ok(e.some(m => m.startsWith(where)), `${where} not reported in ${JSON.stringify(e)}`);
  }
  // an edited slice whose checksum was not recomputed is refused
  { const s = load(); s.nodes[0].name = 'Changed'; assert.ok(ok(s).some(m => m.startsWith('slice.checksum'))); }

  // merge: the same slice twice is kept once; checksums are listed
  { const a = load();
    const m = mergeSlices([a, load()]);
    assert.deepStrictEqual(m.conflicts, []);
    assert.strictEqual(m.relations.length, a.relations.length);
    assert.strictEqual(m.checksums.length, 2);
    assert.deepStrictEqual(mergeSlices([load(), a]), m); }
  // merge: a second version of one relation is reported and left out, not merged silently
  { const a = load(); const b = load();
    b.id = 'fever.slice-b'; b.relations[0].version = '0.2.0'; b.relations[0].rationale = 'Reworded.'; seal(b);
    const m = mergeSlices([a, b]);
    assert.strictEqual(m.conflicts.length, 1);
    assert.strictEqual(m.conflicts[0].kind, 'relation');
    assert.ok(!m.relations.some(r => r.id === a.relations[0].id)); }
  // merge: one code for two elements is a conflict for that code only
  { const a = load(); const b = load();
    b.id = 'fever.slice-b'; b.nodes.push({ kind: 'element', id: 'core.other', version: '0.1.0', name: 'Other' });
    b.concepts = [{ element: 'core.other', codes: [b.concepts[0].codes[0]] }]; seal(b);
    assert.deepStrictEqual(ok(b), []);
    const m = mergeSlices([a, b]);
    assert.ok(m.conflicts.some(c => c.kind === 'code'));
    assert.ok(!m.concepts.some(c => c.element === 'core.other')); }
  // merge: two different slices combine
  { const a = load(); const b = load();
    b.id = 'dm.slice'; b.package = { id: 'dm.chart', type: 'pathway', version: '0.1.0' };
    b.nodes.push({ kind: 'element', id: 'core.hba1c', version: '0.1.0', name: 'HbA1c' });
    b.relations = []; b.concepts = [{ element: 'core.hba1c', codes: [{ system: 'http://loinc.org', code: '4548-4', version: 'demo-1' }] }]; b.requirements = []; seal(b);
    assert.deepStrictEqual(ok(b), []);
    const m = mergeSlices([a, b]);
    assert.deepStrictEqual(m.conflicts, []);
    assert.ok(m.concepts.some(c => c.element === 'core.hba1c')); }
  console.log('connectome slice selftest passed');
}
