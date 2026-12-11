'use strict';
// Encyclopedia chunk 2.3: inbound resolver, a code from any system -> element. By code only, no LLM, no network, no patient data.
// PROTOTYPE. Synthetic data only. Not for clinical use.
//   resolveCode(elements, { system, code }, opts)  -> { input, status, matches, reason? }
//   resolveCodes(elements, [{ system, code }], opts)
//   status: "anchor"     the code is an anchor code of one or more elements (SNOMED CT, LOINC, RxNorm)
//           "crosswalk"  no anchor, but a crosswalk entry (ICD-10) names it: each match carries mapType, reviewStatus and matchedBy
//           "ambiguous"  more than one element matches; every one is listed, none is chosen
//           "unmapped"   nothing matches (reason: unknown-system, bad-code, or no-match); never a guess
// An ICD-10 code with a dot (E11.9) is also tried without it (E11): that match says matchedBy "parent-code". No other fuzzy matching.
// A match from a draft crosswalk or a draft element is labelled `draft: true`; opts.reviewedOnly drops them.
//   node scripts/resolve-inbound.js <system|code> [...]     system may be snomed, loinc, rxnorm, icd-10 or the full URI
const SYSTEMS = {
  snomed: 'http://snomed.info/sct', loinc: 'http://loinc.org', rxnorm: 'http://www.nlm.nih.gov/research/umls/rxnorm',
  'icd-10': 'http://hl7.org/fhir/sid/icd-10',
};
const URIS = new Set(Object.values(SYSTEMS));
const CODE = /^[^\s|]{1,64}$/;

function systemUri(s) {
  if (typeof s !== 'string') return null;
  const k = s.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const short = { snomed: 'snomed', snomedct: 'snomed', sct: 'snomed', loinc: 'loinc', rxnorm: 'rxnorm', icd10: 'icd-10' }[k];
  if (short) return SYSTEMS[short];
  return URIS.has(s.trim()) ? s.trim() : null;
}

function resolveCode(elements, input, opts = {}) {
  const system = systemUri(input && input.system);
  const code = input && typeof input.code === 'string' ? input.code.trim() : '';
  const out = { input: { system: (input && input.system) ?? null, code: (input && input.code) ?? null }, status: 'unmapped', matches: [] };
  if (!system) return { ...out, reason: 'unknown-system' };
  if (!CODE.test(code)) return { ...out, reason: 'bad-code' };
  const candidates = [{ code, by: null }];
  if (system === SYSTEMS['icd-10'] && code.includes('.')) candidates.push({ code: code.slice(0, code.indexOf('.')), by: 'parent-code' });

  const anchors = [], cross = [];
  for (const el of elements) {
    for (const c of (el.anchor && el.anchor.codes) || []) {
      if (c.system === system && c.code === code) anchors.push({ element: el.id, via: 'anchor', draft: el.status === 'draft', elementStatus: el.status });
    }
    for (const x of el.crosswalks || []) {
      if (x.system !== system) continue;
      const hit = candidates.find(c => c.code === x.code);
      if (hit) cross.push({ element: el.id, via: 'crosswalk', mapType: x.mapType, reviewStatus: x.reviewStatus, matchedBy: hit.by || 'code', matchedCode: x.code, draft: x.reviewStatus === 'draft' || el.status === 'draft', elementStatus: el.status });
    }
  }
  // an exact crosswalk hit beats a parent-code hit for the same element
  const exact = new Set(cross.filter(m => m.matchedBy === 'code').map(m => m.element));
  let matches = [...anchors, ...(anchors.length ? [] : cross.filter(m => m.matchedBy === 'code' || !exact.has(m.element)))];
  if (opts.reviewedOnly) matches = matches.filter(m => !m.draft);
  matches.sort((a, b) => a.element.localeCompare(b.element) || String(a.matchedCode).localeCompare(String(b.matchedCode)));
  if (!matches.length) return { ...out, reason: 'no-match' };
  const distinct = new Set(matches.map(m => m.element));
  return { ...out, status: distinct.size > 1 ? 'ambiguous' : anchors.length ? 'anchor' : 'crosswalk', matches };
}

const resolveCodes = (elements, list, opts) => (Array.isArray(list) ? list : []).map(c => resolveCode(elements, c, opts));

module.exports = { resolveCode, resolveCodes, systemUri, SYSTEMS };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.length) { console.error('Usage: node scripts/resolve-inbound.js <system|code> [...]   (system: snomed, loinc, rxnorm, icd-10 or a URI)'); process.exit(2); }
  const { load } = require('./graph-queries');
  const { elements } = load();
  const list = args.map(a => { const i = a.lastIndexOf('|'); return { system: a.slice(0, i), code: a.slice(i + 1) }; });
  console.log(JSON.stringify(resolveCodes(elements, list), null, 2));
}
