'use strict';
// VCC-FHIR contracts: concept, package node, edge, connectome (T-010). Pure, no dependencies.
//   const S = require('./schema');
//   S.validateNode(x) / S.validateEdge(x) / S.validateConnectome(x)  ->  { ok, errors: [{ code, path, message }] }
// Strict: unknown properties are errors. The JS validator is the authority; docs/schemas/*.schema.json are generated from the
// constants below (node scripts/gen-schemas.js) and checked by the selftest.
// Edge class rules (T-011): type per class, origin per class, reviewer / evidence / context for reviewed-clinical.
// Self-test:  node src/connectome/schema.js --selftest

const FORMATS = {
  concept: 'vcc-fhir/concept/1', edge: 'vcc-fhir/edge/1', connectome: 'vcc-fhir/connectome/1'
};
const SYSTEMS = {
  snomed: 'http://snomed.info/sct',
  loinc: 'http://loinc.org',
  icd10: 'http://hl7.org/fhir/sid/icd-10',
  rxnorm: 'http://www.nlm.nih.gov/research/umls/rxnorm'
};
const CONCEPT_STATUSES = ['active', 'inactive', 'unverified'];
// FHIR-section packages, then CCIS-market packages (T-041b). Rules (signal-rule/1 appliesTo) still reference the FHIR types only (V-020).
const PACKAGE_TYPES = ['pathway', 'analytic', 'disease-module', 'profile', 'ccis-pathway', 'ccis-element', 'ccis-element-group', 'ccis-analytics-package'];
const EDGE_CLASSES = ['terminology', 'structural', 'reviewed-clinical', 'proposed'];
const EDGE_STATUSES = ['derived', 'proposed', 'reviewed', 'retired'];
// Which statuses each class may carry. Machine-derived classes are 'derived'; only reviewed-clinical can be reviewed.
const CLASS_STATUSES = {
  terminology: ['derived'], structural: ['derived'],
  'reviewed-clinical': ['reviewed', 'retired'], proposed: ['proposed']
};
const EDGE_TYPES = [
  'is-a',                                                         // terminology
  'uses', 'reports-on', 'requires-data', 'applies-to',            // structural (from package metadata)
  'associated-with', 'monitored-by', 'treated-by', 'leads-to',    // clinical (reviewed-clinical / proposed)
  'risk-factor-for', 'interacts-with', 'screened-by'
];
// Which edge types each class may use, and which provenance origins each class may claim (T-011).
const CLINICAL_TYPES = ['associated-with', 'monitored-by', 'treated-by', 'leads-to', 'risk-factor-for', 'interacts-with', 'screened-by'];
const CLASS_TYPES = {
  terminology: ['is-a'],
  structural: ['uses', 'reports-on', 'requires-data', 'applies-to'],
  'reviewed-clinical': CLINICAL_TYPES,
  proposed: CLINICAL_TYPES
};
const CLASS_ORIGINS = {
  terminology: ['terminology-release'],
  structural: ['marketplace-package'],
  'reviewed-clinical': ['human-authored'],
  proposed: ['human-authored', 'machine-suggested']
};
const EVIDENCE_TYPES = ['guideline', 'publication', 'marketplace-package', 'terminology', 'expert-opinion', 'other'];
const PROVENANCE_ORIGINS = ['terminology-release', 'marketplace-package', 'human-authored', 'machine-suggested'];
const SOURCE_KINDS = ['terminology', 'marketplace', 'fhir'];
const CONNECTOME_STATUSES = ['draft', 'released'];
const CONTEXT_KEYS = ['condition', 'population', 'setting', 'note'];

const RE = {
  code: /^[^\s|]+$/,
  key: /^[a-z0-9][a-z0-9-]*$/,
  packageKey: /^[a-z0-9][a-z0-9.-]*$/,   // package keys may contain dots (CCIS ids such as dm.glycaemic-monitoring); other keys may not
  semver: /^\d+\.\d+\.\d+$/,
  sha256: /^[0-9a-f]{64}$/,
  commit: /^[0-9a-f]{40}$/,
  id: /^[^\s]{1,300}$/
};

// ---- tiny validation kit ------------------------------------------------------------------------------------------------
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = v => typeof v === 'string' && v.trim() !== '';
function ctx() {
  const errors = [];
  return { errors, add: (code, path, message) => errors.push({ code, path, message }) };
}
function shape(c, obj, path, required, optional = []) {
  if (!isObj(obj)) { c.add('not-object', path, 'must be an object'); return false; }
  for (const k of required) if (!(k in obj)) c.add('missing-field', `${path}.${k}`, `"${k}" is required`);
  for (const k of Object.keys(obj)) if (!required.includes(k) && !optional.includes(k)) c.add('unknown-property', `${path}.${k}`, `"${k}" is not allowed`);
  return true;
}
function str(c, v, path, { re, max = 500, label } = {}) {
  if (!isStr(v)) { c.add('bad-type', path, `${label || 'value'} must be a non-empty string`); return false; }
  if (v.length > max) { c.add('bad-value', path, `${label || 'value'} is longer than ${max}`); return false; }
  if (re && !re.test(v)) { c.add('bad-value', path, `${label || 'value'} has the wrong form`); return false; }
  return true;
}
function oneOf(c, v, list, path, code = 'bad-value') {
  if (!list.includes(v)) { c.add(code, path, `must be one of: ${list.join(', ')}`); return false; }
  return true;
}
const done = c => ({ ok: c.errors.length === 0, errors: c.errors });

// ---- node: concept ------------------------------------------------------------------------------------------------------
function conceptId(system, code) { return `${system}|${code}`; }

function checkConcept(c, n, path) {
  if (!shape(c, n, path, ['id', 'kind', 'system', 'code', 'display', 'version', 'status'])) return;
  oneOf(c, n.kind, ['concept'], `${path}.kind`);
  const sysOk = oneOf(c, n.system, Object.values(SYSTEMS), `${path}.system`, 'unknown-system');
  const codeOk = str(c, n.code, `${path}.code`, { re: RE.code, max: 64, label: 'code' });
  str(c, n.display, `${path}.display`, { max: 300, label: 'display' });
  str(c, n.version, `${path}.version`, { max: 64, label: 'version' });
  oneOf(c, n.status, CONCEPT_STATUSES, `${path}.status`);
  if (str(c, n.id, `${path}.id`, { re: RE.id, label: 'id' }) && sysOk && codeOk && n.id !== conceptId(n.system, n.code))
    c.add('id-mismatch', `${path}.id`, `id must be "${conceptId(n.system, n.code)}"`);
}

// ---- node: package (a Marketplace pathway / analytic / module / profile) ------------------------------------------------
function packageId(packageType, key) { return `package|${packageType}|${key}`; }

function checkPackage(c, n, path) {
  if (!shape(c, n, path, ['id', 'kind', 'packageType', 'key', 'title', 'version', 'source'])) return;
  oneOf(c, n.kind, ['package'], `${path}.kind`);
  const tOk = oneOf(c, n.packageType, PACKAGE_TYPES, `${path}.packageType`);
  const kOk = str(c, n.key, `${path}.key`, { re: RE.packageKey, max: 100, label: 'key' });
  str(c, n.title, `${path}.title`, { max: 300, label: 'title' });
  if (n.version !== null) str(c, n.version, `${path}.version`, { max: 64, label: 'version (or null)' });
  if (shape(c, n.source, `${path}.source`, ['repo', 'path', 'commit', 'sha256'])) {
    str(c, n.source.repo, `${path}.source.repo`, { label: 'repo' });
    str(c, n.source.path, `${path}.source.path`, { label: 'path' });
    str(c, n.source.commit, `${path}.source.commit`, { re: RE.commit, label: 'commit (40 hex)' });
    str(c, n.source.sha256, `${path}.source.sha256`, { re: RE.sha256, label: 'sha256 (64 hex)' });
  }
  if (str(c, n.id, `${path}.id`, { re: RE.id, label: 'id' }) && tOk && kOk && n.id !== packageId(n.packageType, n.key))
    c.add('id-mismatch', `${path}.id`, `id must be "${packageId(n.packageType, n.key)}"`);
}

function checkNode(c, n, path) {
  if (!isObj(n)) return c.add('not-object', path, 'must be an object');
  if (n.kind === 'concept') return checkConcept(c, n, path);
  if (n.kind === 'package') return checkPackage(c, n, path);
  c.add('bad-value', `${path}.kind`, 'kind must be "concept" or "package"');
}
const validateNode = n => { const c = ctx(); checkNode(c, n, '$'); return done(c); };

// ---- edge ---------------------------------------------------------------------------------------------------------------
function checkEdge(c, e, path) {
  if (!shape(c, e, path, ['id', 'type', 'class', 'from', 'to', 'context', 'evidence', 'provenance', 'status', 'version', 'createdBy'], ['reviewedBy'])) return;
  str(c, e.id, `${path}.id`, { re: RE.id, label: 'id' });
  const typeOk = oneOf(c, e.type, EDGE_TYPES, `${path}.type`, 'unknown-edge-type');
  const clsOk = oneOf(c, e.class, EDGE_CLASSES, `${path}.class`, 'unknown-class');
  const fromOk = str(c, e.from, `${path}.from`, { re: RE.id, label: 'from' });
  const toOk = str(c, e.to, `${path}.to`, { re: RE.id, label: 'to' });
  if (fromOk && toOk && e.from === e.to) c.add('self-loop', `${path}.to`, 'an edge cannot point to its own node');

  if (shape(c, e.context, `${path}.context`, [], CONTEXT_KEYS))
    for (const k of Object.keys(e.context)) if (CONTEXT_KEYS.includes(k)) str(c, e.context[k], `${path}.context.${k}`, { max: 500, label: k });

  if (!Array.isArray(e.evidence)) c.add('bad-type', `${path}.evidence`, 'evidence must be an array');
  else e.evidence.forEach((ev, i) => {
    const p = `${path}.evidence[${i}]`;
    if (!shape(c, ev, p, ['type', 'ref'], ['note'])) return;
    oneOf(c, ev.type, EVIDENCE_TYPES, `${p}.type`, 'unknown-evidence-type');
    str(c, ev.ref, `${p}.ref`, { label: 'ref' });
    if ('note' in ev) str(c, ev.note, `${p}.note`, { label: 'note' });
  });

  const pr = e.provenance;
  if (shape(c, pr, `${path}.provenance`, ['origin', 'source'], ['sourceVersion', 'sourceSha256'])) {
    oneOf(c, pr.origin, PROVENANCE_ORIGINS, `${path}.provenance.origin`);
    str(c, pr.source, `${path}.provenance.source`, { label: 'source' });
    if ('sourceVersion' in pr) str(c, pr.sourceVersion, `${path}.provenance.sourceVersion`, { max: 64, label: 'sourceVersion' });
    if ('sourceSha256' in pr) str(c, pr.sourceSha256, `${path}.provenance.sourceSha256`, { re: RE.sha256, label: 'sourceSha256' });
  }

  const stOk = oneOf(c, e.status, EDGE_STATUSES, `${path}.status`, 'unknown-status');
  if (clsOk && stOk && !CLASS_STATUSES[e.class].includes(e.status))
    c.add('class-status-mismatch', `${path}.status`, `class "${e.class}" may only have status: ${CLASS_STATUSES[e.class].join(', ')}`);
  // Class rules (T-011). Only reviewed-clinical edges are human-reviewed knowledge; every other class is machine-derived or a draft.
  if (clsOk) {
    if (typeOk && !CLASS_TYPES[e.class].includes(e.type))
      c.add('type-not-allowed-for-class', `${path}.type`, `class "${e.class}" may only use types: ${CLASS_TYPES[e.class].join(', ')}`);
    if (isObj(pr) && CLASS_ORIGINS[e.class] && typeof pr.origin === 'string' && PROVENANCE_ORIGINS.includes(pr.origin) && !CLASS_ORIGINS[e.class].includes(pr.origin))
      c.add('origin-class-mismatch', `${path}.provenance.origin`, `class "${e.class}" needs provenance origin: ${CLASS_ORIGINS[e.class].join(' or ')}`);
    if (e.class !== 'reviewed-clinical') {
      if ('reviewedBy' in e) c.add('reviewer-not-allowed', `${path}.reviewedBy`, `class "${e.class}" cannot carry reviewedBy`);
    } else {
      if (!('reviewedBy' in e)) c.add('reviewer-required', `${path}.reviewedBy`, 'a reviewed-clinical edge needs reviewedBy');
      if (Array.isArray(e.evidence) && e.evidence.length === 0) c.add('evidence-required', `${path}.evidence`, 'a reviewed-clinical edge needs at least one evidence entry');
      if (isObj(e.context) && Object.keys(e.context).length === 0) c.add('context-required', `${path}.context`, 'a reviewed-clinical edge needs a non-empty context');
    }
  }
  if (!Number.isInteger(e.version) || e.version < 1) c.add('bad-value', `${path}.version`, 'version must be an integer >= 1');
  str(c, e.createdBy, `${path}.createdBy`, { max: 100, label: 'createdBy' });
  if ('reviewedBy' in e) str(c, e.reviewedBy, `${path}.reviewedBy`, { max: 100, label: 'reviewedBy' });
}
const validateEdge = e => { const c = ctx(); checkEdge(c, e, '$'); return done(c); };

// ---- connectome ---------------------------------------------------------------------------------------------------------
function checkConnectome(c, x, path) {
  if (!shape(c, x, path, ['format', 'id', 'version', 'status', 'nodes', 'edges', 'sources', 'checksum'])) return;
  if (x.format !== FORMATS.connectome) c.add('bad-format', `${path}.format`, `format must be "${FORMATS.connectome}"`);
  str(c, x.id, `${path}.id`, { re: RE.key, max: 100, label: 'id' });
  str(c, x.version, `${path}.version`, { re: RE.semver, label: 'version (x.y.z)' });
  const stOk = oneOf(c, x.status, CONNECTOME_STATUSES, `${path}.status`);

  const nodeIds = new Set();
  if (!Array.isArray(x.nodes)) c.add('bad-type', `${path}.nodes`, 'nodes must be an array');
  else x.nodes.forEach((n, i) => {
    checkNode(c, n, `${path}.nodes[${i}]`);
    if (isObj(n) && typeof n.id === 'string') {
      if (nodeIds.has(n.id)) c.add('duplicate-id', `${path}.nodes[${i}].id`, `node id "${n.id}" is used twice`);
      nodeIds.add(n.id);
    }
  });

  const edgeIds = new Set();
  if (!Array.isArray(x.edges)) c.add('bad-type', `${path}.edges`, 'edges must be an array');
  else x.edges.forEach((e, i) => {
    const p = `${path}.edges[${i}]`;
    checkEdge(c, e, p);
    if (!isObj(e)) return;
    if (typeof e.id === 'string') {
      if (edgeIds.has(e.id)) c.add('duplicate-id', `${p}.id`, `edge id "${e.id}" is used twice`);
      edgeIds.add(e.id);
    }
    for (const end of ['from', 'to'])
      if (typeof e[end] === 'string' && Array.isArray(x.nodes) && !nodeIds.has(e[end])) c.add('dangling-edge', `${p}.${end}`, `"${e[end]}" is not a node of this connectome`);
    if (x.status === 'released' && e.class === 'proposed') c.add('proposed-in-released', `${p}.class`, 'a released connectome cannot contain proposed edges');
  });

  if (!Array.isArray(x.sources)) c.add('bad-type', `${path}.sources`, 'sources must be an array');
  else {
    if (x.status === 'released' && x.sources.length === 0) c.add('missing-sources', `${path}.sources`, 'a released connectome must list its sources');
    x.sources.forEach((s, i) => {
      const p = `${path}.sources[${i}]`;
      if (!shape(c, s, p, ['kind', 'name', 'version'], ['commit', 'sha256'])) return;
      oneOf(c, s.kind, SOURCE_KINDS, `${p}.kind`);
      str(c, s.name, `${p}.name`, { label: 'name' });
      str(c, s.version, `${p}.version`, { max: 64, label: 'version' });
      if ('commit' in s) str(c, s.commit, `${p}.commit`, { re: RE.commit, label: 'commit (40 hex)' });
      if ('sha256' in s) str(c, s.sha256, `${p}.sha256`, { re: RE.sha256, label: 'sha256 (64 hex)' });
    });
  }

  // checksum: null while draft; a 64-hex string once released. Its correctness is checked by the publisher (T-054), not here.
  if (x.checksum !== null && !(typeof x.checksum === 'string' && RE.sha256.test(x.checksum))) c.add('bad-value', `${path}.checksum`, 'checksum must be null or 64 hex characters');
  if (stOk && x.status === 'released' && x.checksum === null) c.add('released-without-checksum', `${path}.checksum`, 'a released connectome needs a checksum');
  if (stOk && x.status === 'draft' && typeof x.checksum === 'string') c.add('draft-with-checksum', `${path}.checksum`, 'a draft connectome has checksum null');
}
const validateConnectome = x => { const c = ctx(); checkConnectome(c, x, '$'); return done(c); };

// ---- JSON Schema (documentation; generated, not hand-edited) ----------------------------------------------------------------
function jsonSchemas() {
  const str_ = (extra = {}) => Object.assign({ type: 'string', minLength: 1 }, extra);
  const pat = re => ({ pattern: re.source });
  const concept = {
    $schema: 'https://json-schema.org/draft/2020-12/schema', $id: FORMATS.concept, title: 'VCC-FHIR concept node',
    description: 'id must equal "<system>|<code>". Authoritative checks are in src/connectome/schema.js.',
    type: 'object', additionalProperties: false, required: ['id', 'kind', 'system', 'code', 'display', 'version', 'status'],
    properties: {
      id: str_(), kind: { const: 'concept' }, system: { enum: Object.values(SYSTEMS) }, code: str_(Object.assign({ maxLength: 64 }, pat(RE.code))),
      display: str_({ maxLength: 300 }), version: str_({ maxLength: 64 }), status: { enum: CONCEPT_STATUSES }
    }
  };
  const pkg = {
    $schema: concept.$schema, $id: 'vcc-fhir/package-node/1', title: 'VCC-FHIR package node (Marketplace item)',
    description: 'id must equal "package|<packageType>|<key>". For an analytic, source is the Marketplace file that references it.',
    type: 'object', additionalProperties: false, required: ['id', 'kind', 'packageType', 'key', 'title', 'version', 'source'],
    properties: {
      id: str_(), kind: { const: 'package' }, packageType: { enum: PACKAGE_TYPES }, key: str_(Object.assign({ maxLength: 100 }, pat(RE.packageKey))),
      title: str_({ maxLength: 300 }), version: { oneOf: [str_({ maxLength: 64 }), { type: 'null' }] },
      source: { type: 'object', additionalProperties: false, required: ['repo', 'path', 'commit', 'sha256'],
        properties: { repo: str_(), path: str_(), commit: str_(pat(RE.commit)), sha256: str_(pat(RE.sha256)) } }
    }
  };
  const edge = {
    $schema: concept.$schema, $id: FORMATS.edge, title: 'VCC-FHIR edge',
    description: 'Cross-field rules (class/status pairing, type and origin per class, reviewer/evidence/context for reviewed-clinical, no self-loop, node existence) are enforced by the JS validator, not by this schema.',
    type: 'object', additionalProperties: false,
    required: ['id', 'type', 'class', 'from', 'to', 'context', 'evidence', 'provenance', 'status', 'version', 'createdBy'],
    properties: {
      id: str_({ maxLength: 300 }), type: { enum: EDGE_TYPES }, class: { enum: EDGE_CLASSES }, from: str_(), to: str_(),
      context: { type: 'object', additionalProperties: false, properties: Object.fromEntries(CONTEXT_KEYS.map(k => [k, str_({ maxLength: 500 })])) },
      evidence: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['type', 'ref'],
        properties: { type: { enum: EVIDENCE_TYPES }, ref: str_(), note: str_() } } },
      provenance: { type: 'object', additionalProperties: false, required: ['origin', 'source'],
        properties: { origin: { enum: PROVENANCE_ORIGINS }, source: str_(), sourceVersion: str_({ maxLength: 64 }), sourceSha256: str_(pat(RE.sha256)) } },
      status: { enum: EDGE_STATUSES }, version: { type: 'integer', minimum: 1 }, createdBy: str_({ maxLength: 100 }), reviewedBy: str_({ maxLength: 100 })
    }
  };
  const connectome = {
    $schema: concept.$schema, $id: FORMATS.connectome, title: 'VCC-FHIR connectome',
    description: 'draft: checksum null. released: checksum 64 hex, at least one source, no proposed edges. Node ids unique; every edge end is a node.',
    type: 'object', additionalProperties: false, required: ['format', 'id', 'version', 'status', 'nodes', 'edges', 'sources', 'checksum'],
    properties: {
      format: { const: FORMATS.connectome }, id: str_(Object.assign({ maxLength: 100 }, pat(RE.key))), version: str_(pat(RE.semver)), status: { enum: CONNECTOME_STATUSES },
      nodes: { type: 'array', items: { oneOf: [{ $ref: FORMATS.concept }, { $ref: 'vcc-fhir/package-node/1' }] } },
      edges: { type: 'array', items: { $ref: FORMATS.edge } },
      sources: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'name', 'version'],
        properties: { kind: { enum: SOURCE_KINDS }, name: str_(), version: str_({ maxLength: 64 }), commit: str_(pat(RE.commit)), sha256: str_(pat(RE.sha256)) } } },
      checksum: { oneOf: [{ type: 'null' }, str_(pat(RE.sha256))] }
    }
  };
  return { 'concept.schema.json': concept, 'package-node.schema.json': pkg, 'edge.schema.json': edge, 'connectome.schema.json': connectome };
}

module.exports = {
  FORMATS, SYSTEMS, CONCEPT_STATUSES, PACKAGE_TYPES, EDGE_CLASSES, EDGE_STATUSES, CLASS_STATUSES, CLASS_TYPES, CLASS_ORIGINS, EDGE_TYPES, EVIDENCE_TYPES,
  PROVENANCE_ORIGINS, SOURCE_KINDS, CONNECTOME_STATUSES, CONTEXT_KEYS,
  conceptId, packageId, validateNode, validateEdge, validateConnectome, jsonSchemas,
  _kit: { isObj, isStr, ctx, shape, str, oneOf, done, RE }   // shared with src/signals/rule-schema.js
};

// ---- self-test ----------------------------------------------------------------------------------------------------------
module.exports.selftest = () => {
  const assert = require('assert');
  const fs = require('fs');
  const path = require('path');
  const clone = x => JSON.parse(JSON.stringify(x));
  const H = 'a'.repeat(64), COMMIT = 'b'.repeat(40);

  // good fixtures
  const dm2 = { id: conceptId(SYSTEMS.snomed, '44054006'), kind: 'concept', system: SYSTEMS.snomed, code: '44054006', display: 'Diabetes mellitus type 2', version: 'demo-1', status: 'unverified' };
  const a1c = { id: conceptId(SYSTEMS.loinc, '4548-4'), kind: 'concept', system: SYSTEMS.loinc, code: '4548-4', display: 'Hemoglobin A1c', version: 'demo-1', status: 'unverified' };
  const pkgN = { id: packageId('disease-module', 'dm2'), kind: 'package', packageType: 'disease-module', key: 'dm2', title: 'Type 2 diabetes', version: '0.1.0',
    source: { repo: 'avi33tbtt/Vibe-Rounds---Marketplace', path: 'fhir/cohort/modules/dm2.json', commit: COMMIT, sha256: H } };
  const ccisN = { id: packageId('ccis-element', 'dm.glycaemic-monitoring'), kind: 'package', packageType: 'ccis-element', key: 'dm.glycaemic-monitoring', title: 'Glycaemic monitoring', version: '0.1.0',
    source: { repo: 'avi33tbtt/Vibe-Rounds---Marketplace', path: 'artefacts/dm.glycaemic-monitoring/0.1.0.json', commit: COMMIT, sha256: H } };
  const mkEdge = (over) => Object.assign({
    id: 'e1', type: 'uses', class: 'structural', from: pkgN.id, to: a1c.id, context: {}, evidence: [],
    provenance: { origin: 'marketplace-package', source: 'fhir/cohort/modules/dm2.json', sourceSha256: H }, status: 'derived', version: 1, createdBy: 'builder'
  }, over || {});
  const isa = mkEdge({ id: 'e2', type: 'is-a', class: 'terminology', from: dm2.id, to: a1c.id, provenance: { origin: 'terminology-release', source: 'demo subset' } });
  const clinical = mkEdge({ id: 'e3', type: 'monitored-by', class: 'reviewed-clinical', from: dm2.id, to: a1c.id, status: 'reviewed', reviewedBy: 'reviewer-1',
    context: { condition: dm2.id, note: 'Example only' }, evidence: [{ type: 'other', ref: 'example', note: 'not clinical evidence' }], provenance: { origin: 'human-authored', source: 'example' } });
  const proposed = mkEdge({ id: 'e4', type: 'associated-with', class: 'proposed', from: dm2.id, to: a1c.id, status: 'proposed', provenance: { origin: 'machine-suggested', source: 'example' } });
  const draft = { format: FORMATS.connectome, id: 'dm2-htn-demo', version: '0.1.0', status: 'draft', nodes: [dm2, a1c, pkgN], edges: [mkEdge(), isa, clinical, proposed],
    sources: [{ kind: 'marketplace', name: 'Vibe-Rounds---Marketplace', version: 'x', commit: COMMIT }], checksum: null };
  const released = clone(draft); released.status = 'released'; released.checksum = H; released.edges = released.edges.filter(e => e.class !== 'proposed');

  for (const [name, fn, x] of [['concept', validateNode, dm2], ['package', validateNode, pkgN], ['ccis package (dotted key)', validateNode, ccisN], ['structural edge', validateEdge, mkEdge()], ['terminology edge', validateEdge, isa],
    ['reviewed-clinical edge', validateEdge, clinical], ['proposed edge', validateEdge, proposed], ['draft connectome', validateConnectome, draft], ['released connectome', validateConnectome, released]]) {
    const r = fn(x); assert.deepStrictEqual(r.errors, [], `good fixture "${name}" must pass`); assert.ok(r.ok);
  }

  // bad cases: [name, validator, base, mutate, expected error code]
  const bad = [
    ['wrong connectome format string',      validateConnectome, draft,    x => { x.format = 'vcc-fhir/connectome/2'; }, 'bad-format'],
    ['concept id does not match system|code', validateNode,   dm2,        x => { x.id = 'snomed|44054006'; }, 'id-mismatch'],
    ['unknown terminology system',          validateNode,     dm2,        x => { x.system = 'http://example.org/made-up'; }, 'unknown-system'],
    ['code with whitespace',                validateNode,     dm2,        x => { x.code = '4405 4006'; }, 'bad-value'],
    ['concept without version',             validateNode,     dm2,        x => { delete x.version; }, 'missing-field'],
    ['concept with unknown status',         validateNode,     dm2,        x => { x.status = 'verified'; }, 'bad-value'],
    ['package id does not match type|key',  validateNode,     pkgN,       x => { x.id = 'package|pathway|dm2'; }, 'id-mismatch'],
    ['package of unknown type',             validateNode,     pkgN,       x => { x.packageType = 'ccis-widget'; x.id = 'package|ccis-widget|dm2'; }, 'bad-value'],
    ['package key with uppercase letters',  validateNode,     ccisN,      x => { x.key = 'Dm.Glycaemic'; x.id = 'package|ccis-element|Dm.Glycaemic'; }, 'bad-value'],
    ['package key starts with a dot',       validateNode,     ccisN,      x => { x.key = '.dm'; x.id = 'package|ccis-element|.dm'; }, 'bad-value'],
    ['package source commit not 40 hex',    validateNode,     pkgN,       x => { x.source.commit = 'abc'; }, 'bad-value'],
    ['node of unknown kind',                validateNode,     dm2,        x => { x.kind = 'drug'; }, 'bad-value'],
    ['edge with unknown class',             validateEdge,     mkEdge(),   x => { x.class = 'guess'; }, 'unknown-class'],
    ['edge without provenance',             validateEdge,     mkEdge(),   x => { delete x.provenance; }, 'missing-field'],
    ['proposed-class edge marked reviewed', validateEdge,     proposed,   x => { x.status = 'reviewed'; }, 'class-status-mismatch'],
    ['terminology edge marked reviewed',    validateEdge,     isa,        x => { x.status = 'reviewed'; }, 'class-status-mismatch'],
    ['unknown edge type',                   validateEdge,     mkEdge(),   x => { x.type = 'causes'; }, 'unknown-edge-type'],
    ['self-loop edge',                      validateEdge,     mkEdge(),   x => { x.to = x.from; }, 'self-loop'],
    ['unknown evidence type',               validateEdge,     clinical,   x => { x.evidence[0].type = 'blog'; }, 'unknown-evidence-type'],
    ['extra property on edge',              validateEdge,     mkEdge(),   x => { x.confidence = 0.9; }, 'unknown-property'],
    ['unknown context key',                 validateEdge,     mkEdge(),   x => { x.context.mood = 'x'; }, 'unknown-property'],
    ['edge version 0',                      validateEdge,     mkEdge(),   x => { x.version = 0; }, 'bad-value'],
    ['edge points to a missing node',       validateConnectome, draft,    x => { x.edges[0].to = 'http://loinc.org|0000-0'; }, 'dangling-edge'],
    ['duplicate node id',                   validateConnectome, draft,    x => { x.nodes.push(clone(x.nodes[0])); }, 'duplicate-id'],
    ['duplicate edge id',                   validateConnectome, draft,    x => { x.edges[1].id = x.edges[0].id; }, 'duplicate-id'],
    ['released connectome without checksum', validateConnectome, released, x => { x.checksum = null; }, 'released-without-checksum'],
    ['released connectome with proposed edge', validateConnectome, released, x => { x.edges.push(clone(proposed)); }, 'proposed-in-released'],
    ['released connectome without sources',  validateConnectome, released, x => { x.sources = []; }, 'missing-sources'],
    ['draft connectome with a checksum',    validateConnectome, draft,    x => { x.checksum = H; }, 'draft-with-checksum'],
    ['semver version malformed',            validateConnectome, draft,    x => { x.version = '1.0'; }, 'bad-value'],
    ['not an object',                       validateEdge,     mkEdge(),   () => 'oops', 'not-object'],
    // T-011: class rules
    ['terminology edge with a structural type', validateEdge,   isa,        x => { x.type = 'uses'; }, 'type-not-allowed-for-class'],
    ['structural edge with a clinical type',  validateEdge,     mkEdge(),   x => { x.type = 'treated-by'; }, 'type-not-allowed-for-class'],
    ['reviewed-clinical edge with is-a',      validateEdge,     clinical,   x => { x.type = 'is-a'; }, 'type-not-allowed-for-class'],
    ['proposed edge with a structural type',  validateEdge,     proposed,   x => { x.type = 'uses'; }, 'type-not-allowed-for-class'],
    ['terminology edge with a reviewer',      validateEdge,     isa,        x => { x.reviewedBy = 'r'; }, 'reviewer-not-allowed'],
    ['structural edge with a reviewer',       validateEdge,     mkEdge(),   x => { x.reviewedBy = 'r'; }, 'reviewer-not-allowed'],
    ['proposed edge with a reviewer',         validateEdge,     proposed,   x => { x.reviewedBy = 'r'; }, 'reviewer-not-allowed'],
    ['reviewed-clinical edge without reviewer', validateEdge,   clinical,   x => { delete x.reviewedBy; }, 'reviewer-required'],
    ['retired reviewed-clinical edge without reviewer', validateEdge, clinical, x => { x.status = 'retired'; delete x.reviewedBy; }, 'reviewer-required'],
    ['reviewed-clinical edge without evidence', validateEdge,   clinical,   x => { x.evidence = []; }, 'evidence-required'],
    ['reviewed-clinical edge with empty context', validateEdge, clinical,   x => { x.context = {}; }, 'context-required'],
    ['reviewed-clinical edge from a machine', validateEdge,     clinical,   x => { x.provenance.origin = 'machine-suggested'; }, 'origin-class-mismatch'],
    ['structural edge claiming human origin', validateEdge,     mkEdge(),   x => { x.provenance.origin = 'human-authored'; }, 'origin-class-mismatch'],
    ['proposed edge claiming a terminology release', validateEdge, proposed, x => { x.provenance.origin = 'terminology-release'; }, 'origin-class-mismatch']
  ];
  assert.ok(bad.length >= 10);
  for (const [name, fn, base, mutate, code] of bad) {
    let x = clone(base); const r = mutate(x); if (r !== undefined) x = r;
    const res = fn(x);
    assert.ok(!res.ok, `bad case must fail: ${name}`);
    assert.ok(res.errors.some(e => e.code === code), `bad case "${name}" expected code ${code}, got ${JSON.stringify(res.errors.map(e => e.code))}`);
    for (const e of res.errors) assert.ok(e.code && e.path && e.message, 'every error has code, path, message');
  }

  // class tables are consistent with the enumerations
  assert.deepStrictEqual([...new Set(Object.values(CLASS_TYPES).flat())].sort(), [...EDGE_TYPES].sort(), 'every edge type belongs to a class and vice versa');
  assert.deepStrictEqual(Object.keys(CLASS_TYPES).sort(), [...EDGE_CLASSES].sort());
  assert.deepStrictEqual(Object.keys(CLASS_ORIGINS).sort(), [...EDGE_CLASSES].sort());
  assert.deepStrictEqual(Object.keys(CLASS_STATUSES).sort(), [...EDGE_CLASSES].sort());

  // a valid edge for every class x type x status combination, and refusal of the others
  const validFor = (cls, type, status) => {
    const o = { class: cls, type, status, provenance: { origin: CLASS_ORIGINS[cls][0], source: 'x' } };
    if (cls === 'reviewed-clinical') Object.assign(o, { reviewedBy: 'r', context: { note: 'n' }, evidence: [{ type: 'other', ref: 'x' }] });
    return mkEdge(o);
  };
  let combos = 0;
  for (const cls of EDGE_CLASSES) for (const type of EDGE_TYPES) for (const status of EDGE_STATUSES) {
    const legal = CLASS_TYPES[cls].includes(type) && CLASS_STATUSES[cls].includes(status);
    assert.strictEqual(validateEdge(validFor(cls, type, status)).ok, legal, `${cls}/${type}/${status} should be ${legal ? 'accepted' : 'refused'}`);
    combos++;
  }
  for (const cls of EDGE_CLASSES) for (const origin of PROVENANCE_ORIGINS)
    assert.strictEqual(validateEdge(Object.assign(validFor(cls, CLASS_TYPES[cls][0], CLASS_STATUSES[cls][0]), { provenance: { origin, source: 'x' } })).ok, CLASS_ORIGINS[cls].includes(origin), `${cls} with origin ${origin}`);

  // generated JSON Schemas on disk are up to date, and the docs examples validate
  const root = path.join(__dirname, '..', '..');
  for (const [file, schema] of Object.entries(jsonSchemas())) {
    const p = path.join(root, 'docs', 'schemas', file);
    assert.ok(fs.existsSync(p), `${file} missing: run node scripts/gen-schemas.js`);
    assert.strictEqual(fs.readFileSync(p, 'utf8'), JSON.stringify(schema, null, 2) + '\n', `${file} is out of date: run node scripts/gen-schemas.js`);
  }
  const ex = f => JSON.parse(fs.readFileSync(path.join(root, 'docs', 'examples', f), 'utf8'));
  assert.deepStrictEqual(validateNode(ex('concept.json')).errors, []);
  assert.deepStrictEqual(validateEdge(ex('edge-reviewed-clinical.json')).errors, []);
  assert.deepStrictEqual(validateConnectome(ex('connectome-draft.json')).errors, []);

  console.log(`schema.js selftest: ok (${bad.length} bad cases)`);
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest();
