'use strict';
// S27.03a (W158): the source adapter: capability discovery and one canonical read of one patient from any source described in registry/. PROTOTYPE. Synthetic data only. Not for clinical use.
// It is not a connector: it holds no credential and does no sign-in. The caller's existing connector passes `fetch`, which adds whatever auth the source needs. Reads only.
// discover(config, { base, fetch }) -> { fhirVersion, resources: { Type: [read, search-type] }, problems }   (only what BOTH the registry and the server's /metadata state)
// readPatient(config, patientId, { base, fetch }) -> { source_id, patient_id, complete, records: [{ resource, provenance }], problems: [words] }
// Canonical: the six types of D-19b, sorted by type and id; codings untouched (original kept); the server's own meta.versionId and lastUpdated move to `provenance`.
// Fail safe: anything missing, refused or odd is said in `problems` and `complete` is false; a partial read is never passed off as the whole chart.
// No dependencies: Case and Cohort hold a pinned byte copy of this file (D-26f).
const FHIR_TYPES = Object.freeze(['Patient', 'Encounter', 'Condition', 'Observation', 'MedicationRequest', 'AllergyIntolerance']);   // D-19b; a test keeps it equal to the EMR's list

const ID = /^[A-Za-z0-9.-]{1,64}$/;
const MAX_PAGES = 50;

async function getJson(url, fetchImpl) {
  const r = await fetchImpl(url, { headers: { accept: 'application/fhir+json' }, redirect: 'error' });
  if (!r.ok) throw new Error(`the server answered ${r.status}`);
  try { return await r.json(); } catch { throw new Error('the server answer is not JSON'); }
}

async function discover(config, { base, fetch: f = fetch }) {
  const m = await getJson(`${base}/metadata`, f);
  if (!m || m.resourceType !== 'CapabilityStatement') throw new Error('/metadata is not a CapabilityStatement');
  const problems = [], resources = {};
  if (m.fhirVersion !== config.fhir_version) problems.push(`the server states FHIR ${m.fhirVersion}, the registry ${config.fhir_version}`);
  const served = new Map((m.rest || []).filter((x) => x.mode === 'server').flatMap((x) => x.resource || []).map((r) => [r.type, (r.interaction || []).map((i) => i.code)]));
  for (const [type, list] of Object.entries(config.capabilities.resources)) {
    const both = list.filter((i) => (served.get(type) || []).includes(i));
    if (both.length) resources[type] = both;
    for (const i of list) if (!both.includes(i)) problems.push(`the server does not state ${i} for ${type}`);
  }
  return { fhirVersion: m.fhirVersion, resources, problems };
}

function canonical(resource, config) {
  const { meta = {}, ...rest } = resource;
  const { versionId, lastUpdated, source, ...kept } = meta;
  return {
    resource: Object.keys(kept).length ? { ...rest, meta: kept } : rest,
    provenance: { source_id: config.source_id, reference: `${resource.resourceType}/${resource.id}`, versionId: versionId || null, lastUpdated: lastUpdated || null },
  };
}

const enteredInError = (r) => r.status === 'entered-in-error' || ((r.verificationStatus && r.verificationStatus.coding) || []).some((c) => c.code === 'entered-in-error');
const belongsTo = (r, id) => (r.resourceType === 'Patient' ? r.id === id : [`Patient/${id}`].includes(((r.subject || r.patient) || {}).reference));

// All pages of one search. A next link is followed only under the source's own base, so the connector's credential never goes elsewhere.
async function searchAll(base, first, f) {
  const out = [], root = new URL(base + '/');
  let url = new URL(first, root), pages = 0;
  while (url) {
    if (url.origin !== root.origin || !(url.pathname === root.pathname.slice(0, -1) || url.pathname.startsWith(root.pathname))) throw new Error('a next link points outside the source');
    if (++pages > MAX_PAGES) throw new Error(`more than ${MAX_PAGES} pages`);
    const b = await getJson(url.href, f);
    if (!b || b.resourceType !== 'Bundle') throw new Error('the search answer is not a Bundle');
    out.push(...(b.entry || []));
    const next = (b.link || []).find((l) => l.relation === 'next');
    url = next ? new URL(next.url, root) : null;
  }
  return out;
}

async function readPatient(config, patientId, { base, fetch: f = fetch }) {
  if (!ID.test(patientId)) throw new Error('the patient id must be 1 to 64 letters, digits, "-" or "."');
  const found = await discover(config, { base, fetch: f });
  const problems = [...found.problems], records = new Map();
  let complete = problems.length === 0;
  const fail = (words) => { problems.push(words); complete = false; };
  for (const type of FHIR_TYPES) {
    const need = type === 'Patient' ? 'read' : 'search-type';
    if (!(found.resources[type] || []).includes(need)) { fail(`${type} was not read: ${need} is not available`); continue; }
    let list;
    try {
      list = type === 'Patient' ? [{ resource: await getJson(`${base}/Patient/${patientId}`, f) }]
        : await searchAll(base, `${type}?patient=${encodeURIComponent(patientId)}&_count=100`, f);
    } catch (e) { fail(`${type} was not read: ${e.message}`); continue; }
    for (const entry of list) {
      const r = entry && entry.resource;
      if (entry && entry.search && entry.search.mode && entry.search.mode !== 'match') { if (r && r.resourceType === 'OperationOutcome') fail(`${type}: the server added a warning or error to the search`); continue; }
      if (!r || r.resourceType !== type || typeof r.id !== 'string') { fail(`${type}: an entry is not a ${type} with an id`); continue; }
      if (!belongsTo(r, patientId)) { fail(`${type}/${r.id} is not this patient's and was left out`); continue; }
      if (enteredInError(r)) { problems.push(`${type}/${r.id} is entered in error and was left out`); continue; }   // left out by rule, the read is still complete
      records.set(`${type}/${r.id}`, canonical(r, config));
    }
  }
  const order = (x) => `${FHIR_TYPES.indexOf(x.resource.resourceType)}/${x.resource.id}`;
  return { source_id: config.source_id, patient_id: patientId, complete, records: [...records.values()].sort((a, b) => (order(a) < order(b) ? -1 : 1)), problems };
}

module.exports = { discover, readPatient, FHIR_TYPES };
