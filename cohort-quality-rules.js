'use strict';
// Data Quality, Cohort: rules per catalog analytic (docs/DATA_QUALITY.md section 7). PROTOTYPE. Synthetic data only. Not for clinical use.
// S34.33c1: family P1 (patients): demographics, equity_check, region_payer, multimorbidity, high_utilizers, risk_stratification.
// S34.33c2: family P2 (condition group); S34.33c3: family P5 (records); S34.33d1: family P3, lab_vital_summary and lab_ranges;
// S34.33d2: the rest of P3, chronic_control, guideline_adherence and derived_values;
// S34.33d3: family P4 (eligibility rule), preventive_screening and vaccination_coverage;
// S34.33d4a: family P6 (follow-up), readmission_drivers and medication_adherence;
// S34.33d4b: the rest of P6, pico_study, peco_study and kaplan_meier;
// S34.33d5a: family P7 (insurance), the four coverage analytics, see below.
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

// ---- S34.33c2: family P2 (condition group). No record is not an exclusion for a "% with X" output: elements are reported only.
// Codes are matched as the store does (first coding of the Condition). V3 / V5 check the source codes, not the enriched ones.
const codeOf = r => { const c = r.code && list(r.code.coding)[0]; return c && c.code; };
const onset = r => String(r.onsetDateTime || r.recordedDate || '').slice(0, 10);
const daysBefore = (asOf, n) => new Date(Date.parse(`${asOf}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
const hasDx = (m, codes, latest) => m.records.some(r => r.resourceType === 'Condition' && (!codes || codes.includes(codeOf(r))) && codeOf(r) && (!latest || (onset(r) && onset(r) <= latest)));
const dated = seen('condition', 'Conditions', 'Condition', ['code', 'date']);

function group({ elements, eligible }) {
  return { types: ['Condition', ...(elements.includes(drugs) ? DRUG_TYPES : []), ...(elements.some(e => e.resource === 'Encounter') ? ['Encounter'] : [])], elements, eligible: eligible || (() => 'yes') };
}
const inGroup = (codes, latest) => m => (hasDx(m, codes, latest) ? 'yes' : 'no');
const pick = a => require('./analytics').pickCondition(a).codes;   // the analytic's own choice of condition codes

Object.assign(RULES, {
  condition_prevalence: ({ mode }) => (mode === 'v1' ? TEXT : group({ elements: [mode === 'v4' || mode === 'v5' ? dated : conditions] })),
  comorbidity: ({ mode }) => (mode === 'v1' ? TEXT : group({ elements: [mode === 'v4' || mode === 'v5' ? dated : conditions] })),
  // onset known and at least 2 years of follow-up
  chronic_candidates: ({ asOf }) => group({ elements: [dated, drugs], eligible: inGroup(null, daysBefore(asOf, 730)) }),
  treatment_patterns: ({ mode, args = {} }) => (mode === 'v1' ? TEXT : group({ elements: [conditions, drugs], eligible: inGroup(pick({ concept: args.concept, dxcodes: args.dxcodes })) })),
  treatment_links: () => group({ elements: [dated, drugs] }),
  medication_sequence: ({ args = {}, firstLine }) => {
    const one = args.concept && args.concept !== 'all' ? args.concept : null;
    let codes = null;
    if (String(args.dxcodes || '').trim()) codes = pick({ dxcodes: args.dxcodes });
    else if (one) codes = pick({ concept: one });
    else if (!String(args.earlier || '').trim()) {   // every condition of the treatment map that has a drug pair
      const T = require('./knowledge').terminology;
      codes = Object.entries(firstLine || T.TREATMENT_MAP).filter(([k, d]) => T.CONDITIONS[k] && d.length > 1).map(([k]) => T.CONDITIONS[k].code);
    }
    return group({ elements: [conditions, drugs], eligible: codes ? inGroup(codes) : null });
  },
  // index = first dated diagnosis; only patients with a full window before the as-of date
  checkpoint_timing: ({ asOf, args = {} }) => {
    const codes = pick(args), n = Math.floor(Number(args.window)), w = Math.min(1825, Math.max(7, n || 90));
    const cut = daysBefore(asOf, w);
    return group({ elements: [dated, encounters], eligible: m => {
      const first = m.records.filter(r => r.resourceType === 'Condition' && codes.includes(codeOf(r)) && onset(r)).map(onset).sort()[0];
      return first && first <= cut ? 'yes' : 'no';
    } });
  },
});

// ---- S34.33c3: family P5 (records). Unit = record: usable for code (and date where the analytic orders or windows by it).
const FILTERED = { notComputed: 'a code or condition filter is set; no data quality check for a filtered list' };
const isSet = (args, ...keys) => keys.some(k => String((args && args[k]) || '').trim());
const later = mode => mode === 'v4' || mode === 'v5';
const rec = (key, label, resource, needs) => ({ key, label, resource, needs, required: true });
const RX = ['MedicationRequest', 'MedicationStatement'];
const coded = withDate => (withDate ? ['code', 'date'] : ['code']);
const drugRec = d => rec('drug', 'Drug records', RX, coded(d));
const obsRec = d => rec('result', 'Lab and vital results', 'Observation', coded(d));
const procRec = d => rec('procedure', 'Procedures', 'Procedure', coded(d));
const dxRec = d => rec('condition', 'Conditions', 'Condition', coded(d));
const visitRec = needs => rec('encounter', 'Encounters', 'Encounter', needs);

function records(elements, eligible) {
  const types = elements.flatMap(e => [].concat(e.resource)).filter(t => t !== 'MedicationStatement');   // the reader has one medication source
  return { unit: 'record', types: [...new Set(types)], elements, eligible: eligible || (() => 'yes') };
}
const classOf = r => r.class && r.class.code;

Object.assign(RULES, {
  medication_utilization: ({ mode, args }) => (mode === 'v1' ? TEXT : isSet(args, 'concept', 'code', 'term') ? FILTERED : records([drugRec(later(mode))])),
  procedure_volume: ({ mode, args }) => (mode === 'v1' ? TEXT : isSet(args, 'code', 'term') ? FILTERED : records([procRec(later(mode))])),
  allergy_profile: ({ mode }) => (mode === 'v1' ? TEXT : records([rec('allergy', 'Allergy records', 'AllergyIntolerance', coded(later(mode))), drugRec(later(mode))])),
  polypharmacy: ({ mode }) => (mode === 'v1' ? TEXT : records([drugRec(later(mode))])),
  coprescription_candidates: () => records([drugRec(true)]),
  learned_terms: () => records([dxRec(false)]),
  test_ordering: ({ mode, args }) => (isSet(args, 'code') ? FILTERED : records([obsRec(later(mode))])),
  lab_cooccurrence: () => records([obsRec(true)]),
  encounter_utilization: ({ mode }) => (mode === 'v1' ? TEXT : records([visitRec(later(mode) ? ['date'] : [])])),
  seasonal_pattern: ({ args = {} }) => {
    if (args.source === 'ob') return isSet(args, 'code') ? FILTERED : records([obsRec(true)]);
    return records([visitRec(['date'])], m => (!args.cls || classOf(m.records[0]) === args.cls ? 'yes' : 'no'));
  },
  // one episode = one inpatient discharge (class IMP with an end date)
  inpatient_trajectory: () => records([visitRec(['date'])], m => (classOf(m.records[0]) === 'IMP' && m.records[0].period && m.records[0].period.end ? 'yes' : 'no')),
  pathway_frequencies: () => records([dxRec(true), drugRec(true), procRec(true), visitRec(['date'])]),
});

// ---- S34.33d1: family P3 (measured value), the two lab analytics. Eligible = patients with a result of the test; usable = a number.
// As the importer fills the value column (server.js): valueQuantity.value, else valueInteger, else valueString, when it reads as a number.
const numericOnly = r => {
  if (r.resourceType !== 'Observation') return r;
  const q = r.valueQuantity, raw = q?.value ?? r.valueInteger ?? r.valueString;
  if (raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw))) return typeof q?.value === 'number' ? r : { ...r, valueQuantity: { ...q, value: Number(raw) } };
  return Object.fromEntries(Object.entries(r).filter(([k]) => !/^(value[A-Z]|component$)/.test(k)));
};
function measured(label, codes) {
  return {
    types: ['Observation'],
    elements: [{ key: 'result', label, resource: 'Observation', ...(codes ? { codes } : {}), needs: ['value', 'code'], required: true }],
    eligible: m => (m.records.some(r => r.resourceType === 'Observation' && codeOf(r) && (!codes || codes.includes(codeOf(r)))) ? 'yes' : 'no'),
    prepare: numericOnly,
  };
}

Object.assign(RULES, {
  // the test is chosen as the analytic does: typed codes, else the LOINC code of the picked lab
  lab_vital_summary: ({ mode, args = {} }) => {
    if (mode === 'v1') return TEXT;
    const labs = require('./knowledge').terminology.LABS, l = labs[args.lab || 'hba1c'] || labs.hba1c;
    const typed = String(args.code || '').split(',').map(s => s.trim()).filter(Boolean);
    return measured(l.display, typed.length ? typed : [l.code]);
  },
  lab_ranges: () => measured('Lab and vital results', null),
});

// ---- S34.33d2: the rest of P3. A time window of the analytic is applied before the check: a result outside it is not there (`noRecord`).
const CUSTOM = { notComputed: 'a measure of your own is set; no data quality check for a custom measure' };
const know = () => require('./knowledge').terminology;
const resultDate = r => String(r.effectiveDateTime || r.issued || '').slice(0, 10);   // as the importer fills effective_date
const monthsBefore = (asOf, n) => { const d = new Date(`${asOf}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };
const within = (asOf, from) => r => r.resourceType !== 'Observation' || (resultDate(r) > from && resultDate(r) <= asOf);
const resultEl = (key, label, code, needs, extra) => ({ key, label, resource: 'Observation', codes: [code], needs, required: true, ...extra });
// each measure's prepare keeps the other resource types as they are
const inWindow = keep => r => (keep(r) ? numericOnly(r) : { resourceType: 'OutOfWindow' });

// elements apply to the patients with that measure's condition; a patient with two conditions needs both results
function measures(list, { dated, from, asOf }) {
  const T = know(), has = (m, x) => hasDx(m, [T.CONDITIONS[x.condition].code]);
  return {
    types: ['Condition', 'Observation'],
    elements: list.map(x => resultEl(x.lab, T.LABS[x.lab].display, T.LABS[x.lab].code, dated ? ['value', 'date', 'code'] : ['value', 'code'], { appliesTo: m => has(m, x) })),
    eligible: m => (list.some(x => has(m, x)) ? 'yes' : 'no'),
    prepare: dated ? inWindow(within(asOf, from)) : numericOnly,
  };
}

// CKD-EPI inputs: latest creatinine (mg/dL or no unit, above 0) in the window, birth date, sex female or male; under 18 at the result = excluded
function egfr(asOf, months) {
  const code = know().LABS.creatinine.code, from = monthsBefore(asOf, months);
  const creatinine = m => m.records.filter(r => r.resourceType === 'Observation' && codeOf(r) === code);
  const patient = m => m.records.find(r => r.resourceType === 'Patient') || {};
  const keep = inWindow(within(asOf, from));
  return {
    types: ['Patient', 'Observation'],
    elements: [
      resultEl('creatinine', 'eGFR: creatinine', code, ['value', 'date', 'code'], { unit: 'mg/dL' }),
      { key: 'birthDate', label: 'eGFR: birth date', resource: 'Patient', field: 'birthDate', required: true },
      { key: 'sex', label: 'eGFR: sex (female or male)', resource: 'Patient', field: '_q_sex', required: true },
    ],
    // a patient with any creatinine result is in the test group; one with results only outside the window is `noRecord`
    eligible: m => {
      const found = creatinine(m), outside = m.records.some(r => r.resourceType === 'OutOfWindow' && r.creatinine);
      if (!found.length && !outside) return 'no';
      const born = String(patient(m).birthDate || ''), last = found.map(resultDate).sort().pop();
      return born && last && Number(last.slice(0, 4)) - Number(born.slice(0, 4)) - (last.slice(5) < born.slice(5, 10) ? 1 : 0) < 18 ? 'no' : 'yes';
    },
    prepare: r => {
      if (r.resourceType === 'Patient') {
        const sex = String(r.gender || '').toLowerCase();
        return { ...r, ...(sex === 'female' || sex === 'male' ? { _q_sex: sex } : sex ? { _q_sex: 'unknown' } : {}) };
      }
      const kept = keep(r);
      if (kept.resourceType === 'OutOfWindow') return { ...kept, creatinine: codeOf(r) === code };
      const q = kept.valueQuantity;
      if (codeOf(kept) !== code || !q) return kept;
      if (!(q.value > 0)) { const { valueQuantity, ...rest } = kept; return rest; }
      return q.unit || q.code ? kept : { ...kept, valueQuantity: { ...q, unit: 'mg/dL' } };
    },
  };
}

Object.assign(RULES, {
  chronic_control: ({ mode, asOf, args = {} }) => {
    if (mode === 'v1') return TEXT;
    if (args.measure === 'custom') return CUSTOM;
    const all = know().CONTROL_MEASURES, m = all[args.measure] || all.diabetes_hba1c;
    // V4 / V5: latest result within 365 days; V2 / V3: all results, no date needed
    return measures([m], later(mode) ? { dated: true, asOf, from: daysBefore(asOf, 366) } : { dated: false });
  },
  guideline_adherence: ({ asOf, args = {} }) => {
    if (isSet(args, 'test', 'loinc')) return CUSTOM;
    return measures(Object.values(know().CONTROL_MEASURES), { dated: true, asOf, from: monthsBefore(asOf, 12) });
  },
  // V4 / V5: the eGFR inputs only (CHA2DS2-VASc has its own group and is not covered). V2 / V3: CHA2DS2-VASc age and sex.
  derived_values: ({ mode, asOf, args = {} }) => {
    if (later(mode)) return egfr(asOf, Math.min(Math.max(Math.round(Number(args.months) || 12), 1), 120));
    const af = know().CONDITIONS.afib.code;
    const els = patientParts(['age', 'gender']);
    return { ...els, types: ['Patient', 'Condition'], elements: els.elements.map(e => ({ ...e, label: `CHA2DS2-VASc: ${e.label.toLowerCase()}` })), eligible: inGroup([af]) };
  },
});

// ---- S34.33d3: family P4 (eligibility rule). Age, sex and condition decide; a fact the rule needs but the record lacks = unresolved.
// No screening or vaccine record is the gap being counted, never an exclusion: records are reported only (any date).
const VAX_MIN_AGE = { influenza: 0.5, tdap: 11, covid19: 5 };   // as VAX_MIN_AGE in analytics.js
const completedYears = (born, asOf) => Number(asOf.slice(0, 4)) - Number(born.slice(0, 4)) - (asOf.slice(5) < born.slice(5) ? 1 : 0);
const yearsByDays = (born, asOf) => (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${born}T00:00:00Z`)) / 86400000 / 365.25;
const fullDate = d => (/^\d{4}/.test(d || '') ? `${d}-01-01`.slice(0, 10) : null);
const typedCodes = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
const number = (v, d) => (String(v ?? '').trim() === '' ? d : Number(v));
const conditionCode = key => { const k = String(key || '').trim(), C = know().CONDITIONS; return k && (Object.prototype.hasOwnProperty.call(C, k) ? C[k].code : k); };

function eligibility({ asOf, sex, minAge = 0, maxAge = null, age = completedYears, condition, record }) {
  return {
    types: ['Patient', record.resource, ...(condition ? ['Condition'] : [])],
    elements: [{ ...record, required: false }],
    eligible: m => {
      if (condition && !hasDx(m, [condition])) return 'no';
      const p = m.records.find(r => r.resourceType === 'Patient') || {};
      const born = fullDate(p.birthDate), g = String(p.gender || '').toLowerCase();
      let open = false;
      if (sex) { if (g === 'female' || g === 'male') { if (g !== sex) return 'no'; } else open = true; }
      if (!born) open = true;
      else { const a = age(born, asOf); if (a < minAge || (maxAge !== null && a > maxAge)) return 'no'; }
      return open ? 'unknown' : 'yes';
    },
  };
}
const KIND_RESOURCE = { pr: 'Procedure', ob: 'Observation', im: 'Immunization' };
const recordEl = (label, resource, codes, dated) => ({ key: 'record', label: `${label} (any date)`, resource, codes, needs: dated ? ['code', 'date'] : ['code'] });

Object.assign(RULES, {
  preventive_screening: ({ mode, asOf, args = {} }) => {
    if (mode === 'v1') return TEXT;
    const T = know();
    if (args.screen !== 'custom') {
      const sc = T.SCREENINGS[args.screen] || T.SCREENINGS.mammogram;
      return eligibility({ asOf, sex: sc.gender, minAge: sc.minAge, maxAge: sc.maxAge, record: recordEl('Screening procedures', 'Procedure', [T.PROCEDURES[sc.proc].code], later(mode)) });
    }
    const [pickKind, pickCode] = String(args.item || '').split('|');
    const typed = typedCodes(args.codes), codes = typed.length ? typed : typedCodes(pickCode);
    const resource = KIND_RESOURCE[typed.length ? (args.kind || 'pr') : pickKind];
    if (!resource || !codes.length) return { notComputed: 'no screening code chosen' };
    return eligibility({ asOf, sex: args.sex || null, minAge: number(args.minAge, 0), maxAge: number(args.maxAge, 120), condition: conditionCode(args.condition), record: recordEl('Screening records', resource, codes, later(mode)) });
  },
  // one object for all chosen vaccines: eligible = old enough for at least one of them
  vaccination_coverage: ({ mode, asOf, args = {} }) => {
    if (mode === 'v1') return TEXT;
    if (args.vaccine === 'custom') {
      const typed = typedCodes(args.vxcodes), codes = typed.length ? typed : typedCodes(args.vxitem);
      if (!codes.length) return { notComputed: 'no vaccine code chosen' };
      return eligibility({ asOf, sex: args.vsex || null, minAge: number(args.vminAge, 0), maxAge: number(args.vmaxAge, 120), age: (b, d) => Math.floor(yearsByDays(b, d)),
        condition: conditionCode(args.vcondition), record: recordEl('Immunization records', 'Immunization', codes, later(mode)) });
    }
    const V = know().IMMUNIZATIONS;
    const keys = Object.prototype.hasOwnProperty.call(V, args.vaccine) ? [args.vaccine] : Object.keys(V);
    const codes = keys.flatMap(k => [V[k].code, ...(V[k].snomedDraft || [])]);
    return eligibility({ asOf, minAge: Math.min(...keys.map(k => VAX_MIN_AGE[k] || 0)), age: yearsByDays, record: recordEl('Immunization records', 'Immunization', codes, later(mode)) });
  },
});

// ---- S34.33d4a: family P6 (follow-up). The index rule is the analytic's own.
const RXS = ['MedicationRequest', 'MedicationStatement'];
const fillDate = r => String(r.effectiveDateTime || r.authoredOn || '').slice(0, 10);   // as the importer fills prescribed_date
const drugCodeOf = r => { const c = r.medicationCodeableConcept && list(r.medicationCodeableConcept.coding)[0]; return c && c.code; };

Object.assign(RULES, {
  // eligible: any inpatient stay with an end date (the analytic excludes no discharge for short follow-up). Unit = patient, not discharge.
  readmission_drivers: () => {
    const base = patientParts(['age', 'gender'], ['Encounter', 'Condition', ...DRUG_TYPES], [conditions, drugs]);
    return { ...base, eligible: m => (m.records.some(r => r.resourceType === 'Encounter' && classOf(r) === 'IMP' && r.period && r.period.end) ? 'yes' : 'no') };
  },
  // eligible: a fill of the drug; a first fill less than one supply period before the as-of date = excluded (not evaluable)
  medication_adherence: ({ asOf, args = {} }) => {
    const typed = typedCodes(args.drugcodes), picked = typed.length ? typed : typedCodes(args.rxdrug);
    const known = know().MEDICATIONS[args.drug || 'metformin'];
    const codes = picked.length ? picked : known && [known.code];
    if (!codes) return { notComputed: 'unknown medication' };
    const supply = Math.min(Math.max(Math.round(number(args.supply, 30) || 30), 7), 180);
    const mine = r => RXS.includes(r.resourceType) && codes.includes(drugCodeOf(r));
    return {
      types: DRUG_TYPES,
      elements: [{ key: 'fill', label: 'Fills of the drug', resource: RXS, codes, needs: ['code', 'date'], required: true }],
      eligible: m => {
        if (!m.records.some(mine)) return 'no';
        const first = m.records.filter(mine).map(fillDate).filter(Boolean).sort()[0];
        return first && first > daysBefore(asOf, supply) ? 'no' : 'yes';
      },
      // a fill dated after the as-of date is not read by the analytic
      prepare: r => (mine(r) && fillDate(r) > asOf ? { resourceType: 'AfterAsOf' } : r),
    };
  },
});

// ---- S34.33d4b: the rest of P6. Index = first dated diagnosis of the condition; a condition with no date is `missing`, not guessed.
const addDays = (d, n) => daysBefore(d, -n);
const firstDx = (m, codes) => m.records.filter(r => r.resourceType === 'Condition' && codes.includes(codeOf(r)) && onset(r)).map(onset).sort()[0];
const indexEl = codes => ({ key: 'index', label: 'Index diagnosis (dated)', resource: 'Condition', codes, needs: ['code', 'date'], required: true });

// PICO / PECO: excluded = under 90 + days of follow-up, or exposure before the index date. Arms and early outcomes are not applied.
const study = peco => ({ asOf, args = {} }) => {
  const codes = pick(args), etype = peco && args.etype ? String(args.etype) : 'drug';
  const iv = typedCodes(args.iv === undefined ? (etype === 'drug' ? '861007' : know().CONDITIONS.hypertension.code) : args.iv);
  if (!iv.length || (etype !== 'drug' && etype !== 'dx')) return { notComputed: 'no exposure chosen' };
  const days = Math.round(Math.min(Math.max(number(args.days, 365) || 365, 30), 1825));
  const prior = (r, idx) => (etype === 'dx'
    ? r.resourceType === 'Condition' && iv.includes(codeOf(r)) && onset(r) && onset(r) < idx
    : RXS.includes(r.resourceType) && iv.includes(drugCodeOf(r)) && fillDate(r) && fillDate(r) < idx);
  return {
    types: ['Condition', ...(etype === 'drug' ? DRUG_TYPES : [])],
    elements: [indexEl(codes)],
    eligible: m => {
      if (!m.records.some(r => r.resourceType === 'Condition' && codes.includes(codeOf(r)))) return 'no';
      const idx = firstDx(m, codes);
      if (!idx) return 'yes';
      return addDays(idx, 90 + days) > asOf || m.records.some(r => prior(r, idx)) ? 'no' : 'yes';
    },
  };
};

Object.assign(RULES, {
  pico_study: study(false),
  peco_study: study(true),
  // no minimum follow-up (censored instead). Excluded: index after the as-of date, death before the origin, and for readmission no discharge on or after the diagnosis.
  kaplan_meier: ({ asOf, args = {} }) => {
    const codes = pick(args), readmission = args.event === 'readmission';
    return {
      types: ['Patient', 'Condition', ...(readmission ? ['Encounter'] : [])],
      elements: [indexEl(codes)],
      eligible: m => {
        if (!m.records.some(r => r.resourceType === 'Condition' && codes.includes(codeOf(r)))) return 'no';
        let origin = firstDx(m, codes);
        if (!origin) return 'yes';
        if (readmission) {
          origin = m.records.filter(r => r.resourceType === 'Encounter' && classOf(r) === 'IMP').map(r => String((r.period && r.period.end) || '').slice(0, 10)).filter(d => d && d >= origin).sort()[0];
          if (!origin) return 'no';
        }
        const p = m.records.find(r => r.resourceType === 'Patient') || {}, died = String(p.deceasedDateTime || '').slice(0, 10);
        return origin > asOf || (died.length === 10 && died < origin) ? 'no' : 'yes';
      },
    };
  },
});

// ---- S34.33d5a: family P7, coverage analytics. Unit = record. Records come from the cv view (see cohort-quality-read.js).
// A patient with no coverage record ('no_coverage_record' in the analytic) has no record here, so is not counted.
const fieldEl = (key, label, resource, field) => ({ key, label, resource, field, required: true });
const payerEl = fieldEl('payer', 'Payer type', 'Coverage', 'payer');
const startEl = fieldEl('start', 'Coverage start date', 'Coverage', 'start');
const IGNORED = ['entered-in-error', 'draft'];
// `on` set = only coverage in force that day; one with no start date stays eligible and shows as missing
const coverageOk = (r, on) => !IGNORED.includes(r.status) && !(on && ((r.start && r.start > on) || (r.end && r.end < on)));
function coverage(elements, on) {
  return { unit: 'record', types: ['Coverage'], elements, eligible: m => (coverageOk(m.records[0], on) ? 'yes' : 'no') };
}

Object.assign(RULES, {
  payer_mix: ({ mode, asOf, args = {} }) => (later(mode)
    ? coverage([payerEl, startEl], /^\d{4}-\d{2}-\d{2}$/.test(args.on || '') ? args.on : asOf)
    : coverage([payerEl])),
  coverage_continuity: () => coverage([payerEl, startEl]),
  utilization_by_payer: ({ mode, asOf }) => (later(mode) ? coverage([payerEl, startEl], asOf) : coverage([payerEl])),
  // two kinds of record: inpatient discharges (end date) and coverage periods (payer, start)
  readmission_by_payer: () => ({
    unit: 'record',
    types: ['Encounter', 'Coverage'],
    elements: [{ key: 'discharge', label: 'Inpatient discharges', resource: 'Encounter', needs: ['date'], required: true }, payerEl, startEl],
    eligible: m => {
      const r = m.records[0];
      if (r.resourceType === 'Coverage') return coverageOk(r) ? 'yes' : 'no';
      return classOf(r) === 'IMP' && r.period && r.period.end ? 'yes' : 'no';
    },
  }),
});

function registerQualityRules() { for (const [id, rule] of Object.entries(RULES)) setQualityRule(id, rule); }

module.exports = { RULES, registerQualityRules };
