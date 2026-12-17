'use strict';
// Data Quality, Cohort: rules per catalog analytic (docs/DATA_QUALITY.md section 7). PROTOTYPE. Synthetic data only. Not for clinical use.
// S34.33c1: family P1 (patients): demographics, equity_check, region_payer, multimorbidity, high_utilizers, risk_stratification.
// Eligibility follows the analytic's own query. Where it cannot be repeated here (text mode, condition or date filter) the answer is not computed.
const { setQualityRule } = require('./cohort-quality');

const EXT = 'http://vibe-rounds/fhir/ext/';
const OMB = 'http://hl7.org/fhir/us/core/StructureDefinition/us-core-';
const list = x => (Array.isArray(x) ? x : []);
const ext = (r, url) => list(r.extension).find(e => e && e.url === url);
const own = (r, name) => { const e = ext(r, EXT + name); return e && (e.valueString ?? e.valueBoolean); };
function omb(r, kind) {   // as RACE / ETHN in analytics.js: ombCategory display, else text
  const e = ext(r, OMB + kind);
  const c = e && ext(e, 'ombCategory'), t = e && ext(e, 'text');
  return (c && c.valueCoding && c.valueCoding.display) || (t && t.valueString);
}
// grouping field: [label, how to read it from a Patient]
const FIELDS = {
  gender: ['Gender', r => r.gender], age: ['Birth date', r => r.birthDate],
  race: ['Race', r => omb(r, 'race')], ethnicity: ['Ethnicity', r => omb(r, 'ethnicity')],
  state: ['State', r => { const a = list(r.address)[0]; return a && a.state; }],
  payer: ['Payer', r => own(r, 'payer')], income: ['Income band', r => own(r, 'income-band')],
  housing: ['Housing instability', r => own(r, 'housing-instability')], food: ['Food insecurity', r => own(r, 'food-insecurity')],
};

// grouping fields are copied to `_q_<name>` so data-quality.js can read any of them as a Patient attribute
function patientParts(names, types = [], extra = []) {
  return {
    types: ['Patient', ...types],
    eligible: () => 'yes',
    elements: [...names.map(n => ({ key: n, label: FIELDS[n][0], resource: 'Patient', field: n === 'age' ? 'birthDate' : `_q_${n}`, required: true })), ...extra],
    prepare: r => {
      if (r.resourceType !== 'Patient') return r;
      const out = { ...r };
      for (const n of names) {
        if (n === 'age') continue;
        const v = FIELDS[n][1](r);
        if (v !== undefined && v !== null && v !== '') out[`_q_${n}`] = String(v).toLowerCase() === 'unknown' ? 'unknown' : String(v);
      }
      return out;
    },
  };
}

const TEXT = { notComputed: 'this mode reads narrative text; no data quality check' };
// reported, never an exclusion: no record is not a gap for a count
const seen = (key, label, resource, needs) => ({ key, label, resource, needs, required: false });
const conditions = seen('condition', 'Conditions', 'Condition', ['code']);
const drugs = seen('drug', 'Drugs', ['MedicationRequest', 'MedicationStatement'], ['code']);
const encounters = seen('encounter', 'Encounters', 'Encounter', ['date']);
const DRUG_TYPES = ['MedicationRequest'];   // the store's medication table (the reader labels it so)

const RULES = {
  demographics: ({ mode, args = {} }) => {
    if (mode === 'v1') return TEXT;
    if (args.concept || args.code || args.term || args.from || args.to) return { notComputed: 'a condition or date filter is set; no data quality check for a filtered group' };
    const dims = args.dim && args.dim !== 'all' ? [args.dim] : ['gender', 'age', 'race', 'ethnicity'];
    if (!dims.every(d => Object.prototype.hasOwnProperty.call(FIELDS, d))) return { notComputed: 'unknown dimension' };
    if (mode !== 'v4' && mode !== 'v5') return patientParts(dims);
    // V4 / V5 count patients with a dated encounter (demoIdx)
    return { ...patientParts(dims, ['Encounter']), eligible: m => (m.records.some(r => r.resourceType === 'Encounter' && r.period && r.period.start) ? 'yes' : 'no') };
  },
  equity_check: ({ args = {} }) => {
    const by = args.by || 'race';
    return Object.prototype.hasOwnProperty.call(FIELDS, by) ? patientParts([by]) : { notComputed: 'unknown grouping' };
  },
  region_payer: () => patientParts(['state', 'payer']),
  multimorbidity: ({ mode }) => (mode === 'v1' ? TEXT : patientParts([], ['Condition'], [conditions])),
  high_utilizers: () => patientParts([], ['Encounter'], [encounters]),
  risk_stratification: () => patientParts([], ['Condition', ...DRUG_TYPES], [conditions, drugs]),
};

function registerQualityRules() { for (const [id, rule] of Object.entries(RULES)) setQualityRule(id, rule); }

module.exports = { RULES, registerQualityRules };
