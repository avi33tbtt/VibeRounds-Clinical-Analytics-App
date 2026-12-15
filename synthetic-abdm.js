'use strict';
// S34.15a to c: synthetic ABDM (Ayushman Bharat Digital Mission) FHIR R4 document bundles, hiTypes OPConsultation, Prescription, DiagnosticReport, DischargeSummary, ImmunizationRecord, WellnessRecord (all six; S34.15a to c).
// Shapes follow Nirmitee-tech/abdm-fhir-bundle-examples (MIT, Copyright (c) 2026 Nirmitee.io; see NOTICE-ABDM.md).
// PROTOTYPE. Synthetic data only. Not for clinical use. Fake ABHA numbers (prefix 00-), invented people and facility.
// Not claimed: NRCES profile validation or ABDM certification. Wired into synthetic.js by S34.15d (option `abdm`, off by default).
const NRCES = 'https://nrces.in/ndhm/fhir/r4/StructureDefinition/';
const SCT = 'http://snomed.info/sct', LOINC = 'http://loinc.org', ICD10 = 'http://hl7.org/fhir/sid/icd-10', UCUM = 'http://unitsofmeasure.org';
function hashSeed(s) { let h = 1779033703 ^ String(s).length; for (const c of String(s)) { h = Math.imul(h ^ c.charCodeAt(0), 3432918353); h = (h << 13) | (h >>> 19); } return h >>> 0; }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const coding = (system, code, display) => ({ system, code, display });
const cc = (system, code, display, text) => ({ coding: [coding(system, code, display)], ...(text ? { text } : {}) });
const ref = id => ({ reference: `urn:uuid:${id}` });
const entry = r => ({ fullUrl: `urn:uuid:${r.id}`, resource: r });
const IST = ms => new Date(ms + 19800000).toISOString().replace(/\.\d+Z$/, '+05:30');

const GIVEN = { male: ['Arjun', 'Ravi', 'Sanjay', 'Imran'], female: ['Meera', 'Sunita', 'Fatima', 'Anjali'] };
const FAMILY = ['Sharma', 'Patel', 'Iyer', 'Khan', 'Das', 'Reddy'];
// demo diagnosis list: SNOMED + ICD-10, a complaint, a drug set (SNOMED substance codes)
const DX = [
  { sct: ['38362002', 'Dengue'], icd: ['A90', 'Dengue fever [classical dengue]'], complaint: [['386661006', 'Fever'], 'Fever for 3 days with body ache'], drugs: [['387207008', 'Paracetamol', 'Paracetamol 500mg', 'Take 1 tablet every 6 hours as needed for fever', 4, 5]] },
  { sct: ['59621000', 'Essential hypertension'], icd: ['I10', 'Essential (primary) hypertension'], complaint: [['25064002', 'Headache'], 'Headache and dizziness for a week'], drugs: [['386864001', 'Amlodipine', 'Amlodipine 5mg', 'Take 1 tablet once a day', 1, 30]] },
  { sct: ['44054006', 'Type 2 diabetes mellitus'], icd: ['E11', 'Type 2 diabetes mellitus'], complaint: [['162301006', 'Excessive thirst'], 'Increased thirst and urination'], drugs: [['372567009', 'Metformin', 'Metformin 500mg', 'Take 1 tablet twice a day after meals', 2, 30]] },
  { sct: ['10509002', 'Acute bronchitis'], icd: ['J20', 'Acute bronchitis'], complaint: [['49727002', 'Cough'], 'Cough with phlegm for 5 days'], drugs: [['387207008', 'Paracetamol', 'Paracetamol 500mg', 'Take 1 tablet every 8 hours as needed', 3, 3]] }
];

// The four shared actors, reused by every hiType (S34.15b and c). `seed` + `n` make the same bundle every time.
function actors(seed, n, tag) {
  const r = mulberry32(hashSeed(`${seed}:abdm:${n}`)), pick = a => a[Math.floor(r() * a.length)];
  const gender = r() < 0.5 ? 'male' : 'female', given = pick(GIVEN[gender]), family = pick(FAMILY);
  const digits = k => Array.from({ length: k }, () => Math.floor(r() * 10)).join('');
  // patient, practitioner and organization are shared by all six documents of a patient; every other id carries the document tag, so importing a whole set never overwrites a resource (S34.15e)
  const id = p => (['patient', 'practitioner', 'organization'].includes(p) || !tag) ? `${p}-${n}` : `${p}-${tag}-${n}`;
  const patient = { resourceType: 'Patient', id: id('patient'), meta: { profile: [NRCES + 'Patient'] },
    identifier: [{ type: cc('http://terminology.hl7.org/CodeSystem/v2-0203', 'MR', 'Medical record number'), system: 'https://synthetic-hospital.example.in/patient-ids', value: `SYN-${digits(6)}` },
      { type: cc('http://terminology.hl7.org/CodeSystem/v2-0203', 'SB', 'Social Beneficiary Identifier'), system: 'https://healthid.ndhm.gov.in', value: `00-${digits(4)}-${digits(4)}-${digits(4)}` }],
    name: [{ use: 'official', text: `${given} ${family}`, family, given: [given] }], gender,
    birthDate: `${1950 + Math.floor(r() * 55)}-${String(1 + Math.floor(r() * 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}` };
  const practitioner = { resourceType: 'Practitioner', id: id('practitioner'), meta: { profile: [NRCES + 'Practitioner'] },
    identifier: [{ type: cc('http://terminology.hl7.org/CodeSystem/v2-0203', 'MD', 'Medical License number'), system: 'https://doctor.ndhm.gov.in', value: `SYN-${digits(5)}` }],
    name: [{ use: 'official', text: `Dr. ${pick(GIVEN.female)} ${pick(FAMILY)}`, prefix: ['Dr.'] }] };
  const organization = { resourceType: 'Organization', id: id('organization'), meta: { profile: [NRCES + 'Organization'] },
    identifier: [{ type: cc('http://terminology.hl7.org/CodeSystem/v2-0203', 'PRN', 'Provider number'), system: 'https://facility.ndhm.gov.in', value: `SYN${digits(9)}` }], name: 'Synthetic Demo Hospital' };
  return { r, pick, id, patient, practitioner, organization };
}
const sec = (title, code, ids) => ({ title, code, entry: ids.map(ref) });
const base = (a, when, composition, resources) => ({ resourceType: 'Bundle', id: a.id('bundle'), identifier: { system: 'https://synthetic.example/bundle-ids', value: a.id('bundle') },
  type: 'document', timestamp: IST(when), meta: { versionId: '1', lastUpdated: IST(when), profile: [NRCES + 'DocumentBundle'] },
  entry: [entry(composition), entry(a.patient), entry(a.practitioner), entry(a.organization), ...resources.map(entry)] });

function opConsultation({ seed = 42, n = 1, when = Date.UTC(2026, 0, 15, 5, 0) } = {}) {
  const a = actors(seed, n, 'opc'), dx = a.pick(DX), at = k => IST(when + k * 60000);
  const enc = { resourceType: 'Encounter', id: a.id('encounter'), status: 'finished', class: coding('http://terminology.hl7.org/CodeSystem/v3-ActCode', 'AMB', 'ambulatory'),
    type: [cc(SCT, '185349003', 'Encounter for check up')], subject: ref(a.patient.id), participant: [{ individual: ref(a.practitioner.id) }],
    period: { start: at(-60), end: at(-15) }, serviceProvider: ref(a.organization.id) };
  const cond = (id, status, code, text, extra = []) => ({ resourceType: 'Condition', id: a.id(id), meta: { profile: [NRCES + 'Condition'] },
    clinicalStatus: cc('http://terminology.hl7.org/CodeSystem/condition-clinical', 'active', 'Active'), verificationStatus: cc('http://terminology.hl7.org/CodeSystem/condition-ver-status', status, status),
    category: [cc('http://terminology.hl7.org/CodeSystem/condition-category', 'encounter-diagnosis', 'Encounter Diagnosis')],
    code: { coding: [coding(SCT, code[0], code[1]), ...extra], text }, subject: ref(a.patient.id), encounter: ref(enc.id) });
  const complaint = cond('condition-complaint', 'provisional', dx.complaint[0], dx.complaint[1]);
  const diagnosis = cond('condition-diagnosis', 'confirmed', dx.sct, dx.icd[1], [coding(ICD10, dx.icd[0], dx.icd[1])]);
  const vital = (id, code, name, value, unit, ucum, extra = {}) => ({ resourceType: 'Observation', id: a.id(id), meta: { profile: [NRCES + 'ObservationVitalSigns'] }, status: 'final',
    category: [cc('http://terminology.hl7.org/CodeSystem/observation-category', 'vital-signs', 'Vital Signs')], code: cc(LOINC, code, name), subject: ref(a.patient.id), encounter: ref(enc.id),
    effectiveDateTime: at(-45), ...(value === undefined ? extra : { valueQuantity: { value, unit, system: UCUM, code: ucum } }) });
  const q = (code, name, value) => ({ code: cc(LOINC, code, name), valueQuantity: { value, unit: 'mmHg', system: UCUM, code: 'mm[Hg]' } });
  const sys = 110 + Math.floor(a.r() * 50), dia = 70 + Math.floor(a.r() * 25);
  const obs = [vital('observation-bp', '85354-9', 'Blood pressure panel with all children optional', undefined, 0, 0, { component: [q('8480-6', 'Systolic blood pressure', sys), q('8462-4', 'Diastolic blood pressure', dia)] }),
    vital('observation-temp', '8310-5', 'Body temperature', +(97.5 + a.r() * 4.5).toFixed(1), 'degF', '[degF]'),
    vital('observation-pulse', '8867-4', 'Heart rate', 66 + Math.floor(a.r() * 40), '/min', '/min')];
  const meds = dx.drugs.map((d, i) => ({ resourceType: 'MedicationRequest', id: a.id(`medication-request-${i + 1}`), meta: { profile: [NRCES + 'MedicationRequest'] }, status: 'active', intent: 'order',
    medicationCodeableConcept: cc(SCT, d[0], d[1], d[2]), subject: ref(a.patient.id), encounter: ref(enc.id), authoredOn: at(-10), requester: ref(a.practitioner.id),
    dosageInstruction: [{ text: d[3], timing: { repeat: { frequency: d[4], period: 1, periodUnit: 'd', boundsDuration: { value: d[5], unit: 'days', system: UCUM, code: 'd' } } }, route: cc(SCT, '26643006', 'Oral route') }] }));
  const proc = { resourceType: 'Procedure', id: a.id('procedure'), meta: { profile: [NRCES + 'Procedure'] }, status: 'completed', code: cc(SCT, '396550006', 'Blood test', 'Blood test ordered'),
    subject: ref(a.patient.id), encounter: ref(enc.id), performedDateTime: at(-20), performer: [{ actor: ref(a.practitioner.id) }] };
  const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'OPConsultRecord'] }, status: 'final', type: cc(SCT, '371530004', 'Clinical consultation report'),
    subject: ref(a.patient.id), date: at(0), author: [ref(a.practitioner.id)], title: 'OP Consultation Record', custodian: ref(a.organization.id), encounter: ref(enc.id),
    section: [sec('Chief Complaint', cc(SCT, '422843007', 'Chief complaint section'), [complaint.id]), sec('Diagnosis', cc(SCT, '148006', 'Preliminary diagnosis'), [diagnosis.id]),
      sec('Vital Signs', cc(LOINC, '8716-3', 'Vital signs'), obs.map(o => o.id)), sec('Medications', cc(SCT, '721981007', 'Medication list'), meds.map(m => m.id)),
      sec('Procedures', cc(SCT, '371525003', 'Clinical procedure report'), [proc.id])] };
  return base(a, when, comp, [enc, complaint, diagnosis, ...obs, ...meds, proc]);
}

// S34.15b: Prescription. Separate Medication resources, referenced from each MedicationRequest (shape of the example bundle).
const RX = [
  { sct: ['769289007', 'Metformin hydrochloride 500 mg oral tablet'], text: 'Metformin 500mg tablet', reason: ['73211009', 'Diabetes mellitus'], mg: 500, freq: 2, when: 'PC', how: 'Take 1 tablet twice daily after meals' },
  { sct: ['318475005', 'Amlodipine 5 mg oral tablet'], text: 'Amlodipine 5mg tablet', reason: ['38341003', 'Hypertension'], mg: 5, freq: 1, when: 'MORN', how: 'Take 1 tablet once daily in the morning' },
  { sct: ['376988009', 'Atorvastatin 10 mg oral tablet'], text: 'Atorvastatin 10mg tablet', reason: ['13644009', 'Hypercholesterolaemia'], mg: 10, freq: 1, when: 'HS', how: 'Take 1 tablet at bedtime' },
  { sct: ['777067000', 'Pantoprazole 40 mg gastro-resistant tablet'], text: 'Pantoprazole 40mg tablet', reason: ['235595009', 'Gastroesophageal reflux disease'], mg: 40, freq: 1, when: 'ACM', how: 'Take 1 tablet once daily 30 minutes before breakfast' }
];
function prescription({ seed = 42, n = 1, when = Date.UTC(2026, 0, 15, 6, 0) } = {}) {
  const a = actors(seed, n, 'rx'), count = 1 + Math.floor(a.r() * RX.length), start = Math.floor(a.r() * RX.length), days = a.pick([30, 60, 90]);
  const chosen = Array.from({ length: count }, (_, i) => RX[(start + i) % RX.length]);
  const day = ms => IST(ms).slice(0, 10);
  const meds = chosen.map((d, i) => ({ resourceType: 'Medication', id: a.id(`medication-${i + 1}`), code: cc(SCT, d.sct[0], d.sct[1], d.text), form: cc(SCT, '385055001', 'Tablet') }));
  const reqs = chosen.map((d, i) => ({ resourceType: 'MedicationRequest', id: a.id(`medication-request-${i + 1}`), meta: { profile: [NRCES + 'MedicationRequest'] }, status: 'active', intent: 'order',
    medicationReference: ref(meds[i].id), subject: ref(a.patient.id), authoredOn: IST(when), requester: ref(a.practitioner.id), reasonCode: [cc(SCT, d.reason[0], d.reason[1])],
    dosageInstruction: [{ sequence: 1, text: d.how, timing: { repeat: { frequency: d.freq, period: 1, periodUnit: 'd', when: [d.when] } }, route: cc(SCT, '26643006', 'Oral route'), doseAndRate: [{ doseQuantity: { value: d.mg, unit: 'mg', system: UCUM, code: 'mg' } }] }],
    dispenseRequest: { validityPeriod: { start: day(when), end: day(when + days * 86400000) }, quantity: { value: d.freq * days, unit: 'tablets', system: UCUM, code: '{tbl}' } } }));
  const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'PrescriptionRecord'] }, status: 'final', type: cc(SCT, '440545006', 'Prescription record'),
    subject: ref(a.patient.id), date: IST(when), author: [ref(a.practitioner.id)], title: 'Prescription', custodian: ref(a.organization.id),
    section: [sec('Prescription', cc(SCT, '440545006', 'Prescription record'), reqs.map(r => r.id))] };
  return base(a, when, comp, [...meds, ...reqs]);
}

// S34.15b: DiagnosticReport (a blood count: ServiceRequest, Specimen, report, six laboratory Observations). Interpretation H / L / N follows the range.
const CBC = [
  { id: 'hemoglobin', loinc: ['718-7', 'Hemoglobin [Mass/volume] in Blood'], text: 'Hemoglobin', unit: 'g/dL', ucum: 'g/dL', range: { male: [13, 17], female: [12, 15.5] }, dp: 1 },
  { id: 'wbc', loinc: ['6690-2', 'Leukocytes [#/volume] in Blood by Automated count'], text: 'White Blood Cell Count (WBC)', unit: '/uL', ucum: '/uL', range: { male: [4000, 11000], female: [4000, 11000] }, dp: 0 },
  { id: 'rbc', loinc: ['789-8', 'Erythrocytes [#/volume] in Blood by Automated count'], text: 'Red Blood Cell Count (RBC)', unit: 'million/uL', ucum: '10*6/uL', range: { male: [4.5, 5.5], female: [4, 5] }, dp: 1 },
  { id: 'platelet', loinc: ['777-3', 'Platelets [#/volume] in Blood by Automated count'], text: 'Platelet Count', unit: '/uL', ucum: '/uL', range: { male: [150000, 400000], female: [150000, 400000] }, dp: 0 },
  { id: 'hematocrit', loinc: ['4544-3', 'Hematocrit [Volume Fraction] of Blood by Automated count'], text: 'Hematocrit (HCT)', unit: '%', ucum: '%', range: { male: [38.3, 48.6], female: [35.5, 44.9] }, dp: 1 },
  { id: 'mcv', loinc: ['787-2', 'MCV [Entitic volume] by Automated count'], text: 'Mean Corpuscular Volume (MCV)', unit: 'fL', ucum: 'fL', range: { male: [80, 100], female: [80, 100] }, dp: 1 }
];
function diagnosticReport({ seed = 42, n = 1, when = Date.UTC(2026, 0, 15, 7, 0) } = {}) {
  const a = actors(seed, n, 'dr'), at = k => IST(when + k * 60000), g = a.patient.gender, qty = (v, u, c) => ({ value: v, unit: u, system: UCUM, code: c });
  const obs = CBC.map(t => {
    const [lo, hi] = t.range[g], span = hi - lo, v = +(lo - 0.2 * span + a.r() * 1.4 * span).toFixed(t.dp), flag = v < lo ? ['L', 'Low'] : v > hi ? ['H', 'High'] : ['N', 'Normal'];
    return { resourceType: 'Observation', id: a.id(`observation-${t.id}`), meta: { profile: [NRCES + 'ObservationGeneralAssessment'] }, status: 'final',
      category: [cc('http://terminology.hl7.org/CodeSystem/observation-category', 'laboratory', 'Laboratory')], code: cc(LOINC, t.loinc[0], t.loinc[1], t.text), subject: ref(a.patient.id), effectiveDateTime: at(0),
      valueQuantity: qty(v, t.unit, t.ucum), referenceRange: [{ low: qty(lo, t.unit, t.ucum), high: qty(hi, t.unit, t.ucum), text: `${lo} - ${hi} ${t.unit} (${g})` }],
      interpretation: [cc('http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', flag[0], flag[1])] };
  });
  const cbc = cc(LOINC, '58410-2', 'Complete blood count (CBC) panel - Blood by Automated count', 'Complete Blood Count (CBC)');
  const sr = { resourceType: 'ServiceRequest', id: a.id('service-request'), status: 'completed', intent: 'order', code: cbc, subject: ref(a.patient.id), authoredOn: at(-240), requester: ref(a.practitioner.id) };
  const sp = { resourceType: 'Specimen', id: a.id('specimen'), type: cc(SCT, '119297000', 'Blood specimen'), subject: ref(a.patient.id), receivedTime: at(-165),
    collection: { collectedDateTime: at(-180), method: cc(SCT, '82078001', 'Collection of blood specimen for laboratory'), bodySite: cc(SCT, '7311008', 'Anterior cubital vein') } };
  const abnormal = obs.filter(o => o.interpretation[0].coding[0].code !== 'N').map(o => o.code.text);
  const dr = { resourceType: 'DiagnosticReport', id: a.id('diagnostic-report'), meta: { profile: [NRCES + 'DiagnosticReportLab'] }, status: 'final', category: [cc('http://terminology.hl7.org/CodeSystem/v2-0074', 'HM', 'Hematology')],
    code: cbc, subject: ref(a.patient.id), effectiveDateTime: at(0), issued: at(120), performer: [ref(a.organization.id)], resultsInterpreter: [ref(a.practitioner.id)], specimen: [ref(sp.id)], basedOn: [ref(sr.id)],
    result: obs.map(o => ref(o.id)), conclusion: abnormal.length ? `Out of range: ${abnormal.join(', ')}.` : 'All values within the reference range.' };
  const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'DiagnosticReportRecord'] }, status: 'final', type: cc(SCT, '721981007', 'Diagnostic studies report'),
    subject: ref(a.patient.id), date: at(120), author: [ref(a.practitioner.id)], title: 'Diagnostic Report - Complete Blood Count', custodian: ref(a.organization.id),
    section: [sec('Diagnostic Report', cc(SCT, '721981007', 'Diagnostic studies report'), [dr.id])] };
  return base(a, when, comp, [sr, sp, dr, ...obs]);
}

// S34.15c: DischargeSummary (inpatient stay of 2 to 6 days: Encounter, diagnosis, procedure, discharge medicines, CarePlan with advice).
function dischargeSummary({ seed = 42, n = 1, when = Date.UTC(2026, 0, 20, 9, 0) } = {}) {
  const a = actors(seed, n, 'ds'), dx = a.pick(DX), nights = 2 + Math.floor(a.r() * 5), admit = when - nights * 86400000, at = ms => IST(ms);
  const enc = { resourceType: 'Encounter', id: a.id('encounter'), status: 'finished', class: coding('http://terminology.hl7.org/CodeSystem/v3-ActCode', 'IMP', 'inpatient encounter'),
    type: [cc(SCT, '32485007', 'Hospital admission')], subject: ref(a.patient.id), participant: [{ individual: ref(a.practitioner.id) }], period: { start: at(admit), end: at(when) },
    hospitalization: { dischargeDisposition: cc(SCT, '306689006', 'Discharge to home') }, serviceProvider: ref(a.organization.id) };
  const cond = (id, status, code, text, extra = []) => ({ resourceType: 'Condition', id: a.id(id), meta: { profile: [NRCES + 'Condition'] },
    clinicalStatus: cc('http://terminology.hl7.org/CodeSystem/condition-clinical', 'active', 'Active'), verificationStatus: cc('http://terminology.hl7.org/CodeSystem/condition-ver-status', status, status),
    category: [cc('http://terminology.hl7.org/CodeSystem/condition-category', 'encounter-diagnosis', 'Encounter Diagnosis')], code: { coding: [coding(SCT, code[0], code[1]), ...extra], text },
    subject: ref(a.patient.id), encounter: ref(enc.id) });
  const complaint = cond('condition-complaint', 'provisional', dx.complaint[0], dx.complaint[1]);
  const diagnosis = cond('condition-diagnosis', 'confirmed', dx.sct, dx.icd[1], [coding(ICD10, dx.icd[0], dx.icd[1])]);
  const proc = { resourceType: 'Procedure', id: a.id('procedure'), meta: { profile: [NRCES + 'Procedure'] }, status: 'completed', code: cc(SCT, '430193006', 'Medication administration', 'Intravenous fluids and monitoring'),
    subject: ref(a.patient.id), encounter: ref(enc.id), performedDateTime: at(admit + 3600000), performer: [{ actor: ref(a.practitioner.id) }] };
  const meds = dx.drugs.map((d, i) => ({ resourceType: 'MedicationRequest', id: a.id(`medication-request-${i + 1}`), meta: { profile: [NRCES + 'MedicationRequest'] }, status: 'active', intent: 'order',
    medicationCodeableConcept: cc(SCT, d[0], d[1], d[2]), subject: ref(a.patient.id), encounter: ref(enc.id), authoredOn: at(when - 1800000), requester: ref(a.practitioner.id),
    dosageInstruction: [{ text: d[3], timing: { repeat: { frequency: d[4], period: 1, periodUnit: 'd', boundsDuration: { value: d[5], unit: 'days', system: UCUM, code: 'd' } } }, route: cc(SCT, '26643006', 'Oral route') }] }));
  const plan = { resourceType: 'CarePlan', id: a.id('care-plan'), meta: { profile: [NRCES + 'CarePlan'] }, status: 'active', intent: 'plan', title: 'Follow-up after discharge',
    description: 'Rest, drink plenty of fluids, take medicines as written, review in the outpatient clinic in 7 days; return at once if fever, bleeding or breathlessness.',
    subject: ref(a.patient.id), encounter: ref(enc.id), created: at(when - 1200000), author: ref(a.practitioner.id), period: { start: at(when), end: at(when + 7 * 86400000) } };
  const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'DischargeSummaryRecord'] }, status: 'final', type: cc(SCT, '373942005', 'Discharge summary'),
    subject: ref(a.patient.id), date: at(when), author: [ref(a.practitioner.id)], title: 'Discharge Summary', custodian: ref(a.organization.id), encounter: ref(enc.id),
    section: [sec('Chief Complaints', cc(SCT, '422843007', 'Chief complaint section'), [complaint.id]), sec('Diagnosis', cc(SCT, '148006', 'Preliminary diagnosis'), [diagnosis.id]),
      sec('Procedures', cc(SCT, '371525003', 'Clinical procedure report'), [proc.id]), sec('Medications at discharge', cc(SCT, '721981007', 'Medication list'), meds.map(m => m.id)),
      sec('Care Plan', cc(SCT, '734163000', 'Care plan'), [plan.id])] };
  return base(a, when, comp, [enc, complaint, diagnosis, proc, ...meds, plan]);
}

// S34.15c: ImmunizationRecord (two or three Immunization resources and an ImmunizationRecommendation for the next dose). Vaccine codes are demo codes.
const VAX = [
  { sct: ['66071002', 'Type B viral hepatitis vaccine'], text: 'Hepatitis B vaccine', site: ['368208006', 'Left upper arm structure'], route: ['78421000', 'Intramuscular route'], doses: 3, gapDays: 30 },
  { sct: ['396429000', 'Tetanus vaccine'], text: 'Tetanus toxoid', site: ['368208006', 'Left upper arm structure'], route: ['78421000', 'Intramuscular route'], doses: 2, gapDays: 28 },
  { sct: ['396435000', 'Measles vaccine'], text: 'Measles vaccine', site: ['368209003', 'Right upper arm structure'], route: ['34206005', 'Subcutaneous route'], doses: 2, gapDays: 90 },
  { sct: ['396452008', 'Influenza vaccine'], text: 'Seasonal influenza vaccine', site: ['368208006', 'Left upper arm structure'], route: ['78421000', 'Intramuscular route'], doses: 1, gapDays: 365 }
];
function immunizationRecord({ seed = 42, n = 1, when = Date.UTC(2026, 0, 25, 6, 0) } = {}) {
  const a = actors(seed, n, 'imm'), v = a.pick(VAX), given = 1 + Math.floor(a.r() * Math.max(1, v.doses)), at = ms => IST(ms), day = ms => IST(ms).slice(0, 10);
  const shots = Array.from({ length: given }, (_, i) => ({ resourceType: 'Immunization', id: a.id(`immunization-${i + 1}`), meta: { profile: [NRCES + 'Immunization'] }, status: 'completed',
    vaccineCode: cc(SCT, v.sct[0], v.sct[1], v.text), patient: ref(a.patient.id), occurrenceDateTime: at(when - (given - 1 - i) * v.gapDays * 86400000), primarySource: true,
    lotNumber: `SYN-LOT-${Math.floor(a.r() * 90000 + 10000)}`, expirationDate: day(when + 365 * 86400000), site: cc(SCT, v.site[0], v.site[1]), route: cc(SCT, v.route[0], v.route[1]),
    doseQuantity: { value: 0.5, unit: 'mL', system: UCUM, code: 'mL' }, performer: [{ actor: ref(a.practitioner.id) }], protocolApplied: [{ doseNumberPositiveInt: i + 1, ...(v.doses > 1 ? { seriesDosesPositiveInt: v.doses } : {}) }] }));
  const rec = given < v.doses ? { resourceType: 'ImmunizationRecommendation', id: a.id('immunization-recommendation'), meta: { profile: [NRCES + 'ImmunizationRecommendation'] }, patient: ref(a.patient.id), date: at(when), authority: ref(a.organization.id),
    recommendation: [{ vaccineCode: [cc(SCT, v.sct[0], v.sct[1], v.text)], forecastStatus: cc('http://terminology.hl7.org/CodeSystem/immunization-recommendation-status', 'due', 'Due'),
      dateCriterion: [{ code: cc('http://terminology.hl7.org/CodeSystem/immunization-recommendation-date-criterion', 'due', 'Due'), value: day(when + v.gapDays * 86400000) }], doseNumberPositiveInt: given + 1, seriesDosesPositiveInt: v.doses }] } : null;
  const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'ImmunizationRecord'] }, status: 'final', type: cc(SCT, '41000179103', 'Immunization record'),
    subject: ref(a.patient.id), date: at(when), author: [ref(a.practitioner.id)], title: 'Immunization Record', custodian: ref(a.organization.id),
    section: [sec('Immunization', cc(SCT, '41000179103', 'Immunization record'), shots.map(s => s.id)), ...(rec ? [sec('Immunization Recommendation', cc(SCT, '713404003', 'Vaccination schedule'), [rec.id])] : [])] };
  return base(a, when, comp, [...shots, ...(rec ? [rec] : [])]);
}

// S34.15c: WellnessRecord (type is text only: no SNOMED code was checked for it; vital signs, body measurements, a physical activity and a sleep observation; values in plain ranges, BMI worked out from height and weight).
function wellnessRecord({ seed = 42, n = 1, when = Date.UTC(2026, 0, 30, 4, 0) } = {}) {
  const a = actors(seed, n, 'well'), at = IST(when), male = a.patient.gender === 'male';
  const cat = (c, d) => [cc('http://terminology.hl7.org/CodeSystem/observation-category', c, d)];
  const ob = (id, category, code, name, value, unit, ucum) => ({ resourceType: 'Observation', id: a.id(id), meta: { profile: [NRCES + (category[0].coding[0].code === 'vital-signs' ? 'ObservationVitalSigns' : 'ObservationGeneralAssessment')] }, status: 'final',
    category, code: cc(LOINC, code, name), subject: ref(a.patient.id), effectiveDateTime: at, valueQuantity: { value, unit, system: UCUM, code: ucum } });
  const vs = cat('vital-signs', 'Vital Signs'), act = cat('activity', 'Activity');
  const heightCm = Math.round((male ? 160 : 148) + a.r() * 25), weightKg = +((male ? 55 : 45) + a.r() * 40).toFixed(1), bmi = +(weightKg / ((heightCm / 100) ** 2)).toFixed(1);
  const sys = 105 + Math.floor(a.r() * 40), dia = 65 + Math.floor(a.r() * 25), q = (code, name, value) => ({ code: cc(LOINC, code, name), valueQuantity: { value, unit: 'mmHg', system: UCUM, code: 'mm[Hg]' } });
  const bp = { ...ob('observation-bp', vs, '85354-9', 'Blood pressure panel with all children optional', 0, 'mmHg', 'mm[Hg]'), component: [q('8480-6', 'Systolic blood pressure', sys), q('8462-4', 'Diastolic blood pressure', dia)] }; delete bp.valueQuantity;
  const body = [ob('observation-height', vs, '8302-2', 'Body height', heightCm, 'cm', 'cm'), ob('observation-weight', vs, '29463-7', 'Body weight', weightKg, 'kg', 'kg'), ob('observation-bmi', vs, '39156-5', 'Body mass index (BMI) [Ratio]', bmi, 'kg/m2', 'kg/m2')];
  const vitals = [bp, ob('observation-pulse', vs, '8867-4', 'Heart rate', 58 + Math.floor(a.r() * 40), '/min', '/min'), ob('observation-resp', vs, '9279-1', 'Respiratory rate', 12 + Math.floor(a.r() * 8), '/min', '/min'),
    ob('observation-spo2', vs, '2708-6', 'Oxygen saturation in Arterial blood', 94 + Math.floor(a.r() * 6), '%', '%')];
  const lifestyle = [ob('observation-steps', act, '41950-7', 'Number of steps in 24 hour Measured', 1500 + Math.floor(a.r() * 11000), 'steps', '{steps}'), ob('observation-sleep', cat('activity', 'Activity'), '93832-4', 'Sleep duration', +(4.5 + a.r() * 4).toFixed(1), 'h', 'h')];
  const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'WellnessRecord'] }, status: 'final', type: { text: 'Wellness record' },
    subject: ref(a.patient.id), date: at, author: [ref(a.practitioner.id)], title: 'Wellness Record', custodian: ref(a.organization.id),
    section: [sec('Vital Signs', cc(LOINC, '8716-3', 'Vital signs'), vitals.map(o => o.id)), sec('Body Measurement', cc(LOINC, '8716-3', 'Vital signs'), body.map(o => o.id)), sec('Physical Activity', cc(SCT, '68130003', 'Physical activity'), [lifestyle[0].id]), sec('Sleep', cc(SCT, '258158006', 'Sleep'), [lifestyle[1].id])] };
  return base(a, when, comp, [...vitals, ...body, ...lifestyle]);
}

// S34.15d: one bundle per hiType per patient. Uses its own seeds (never the generator's random stream), so it cannot change anything else.
const HI_TYPES = [['OPConsultation', opConsultation], ['Prescription', prescription], ['DiagnosticReport', diagnosticReport], ['DischargeSummary', dischargeSummary], ['ImmunizationRecord', immunizationRecord], ['WellnessRecord', wellnessRecord]];
const MAX_PATIENTS = 1000;   // 0b.3g: most patients whose documents are returned (format abdm); above it the run still counts everything but returns the summary only
function generateSet({ seed = 42, patients = 20, end = Date.now() } = {}) {
  const count = Math.min(MAX_PATIENTS, Math.max(1, parseInt(patients, 10) || 1)), day = 86400000, bundles = [];
  const stamp = (n, k) => Math.floor((end - (1 + ((n * 7 + k * 3) % 300)) * day) / day) * day + 5 * 3600000;   // a day in the last 300 days, 05:00 UTC
  for (let n = 1; n <= count; n++) HI_TYPES.forEach(([hiType, build], k) => bundles.push({ hiType, patient: n, bundle: build({ seed, n, when: stamp(n, k) }) }));
  return { bundles, summary: { patients: count, hiTypes: HI_TYPES.map(h => h[0]), bundles: bundles.length, note: 'Synthetic. Not NRCES-validated, not ABDM-certified.' } };
}

// Document rules from the programme row: type document, Composition first, every reference resolves inside the bundle. Returns problems ([] = fine).
function check(bundle) {
  const bad = [], urls = new Set((bundle.entry || []).map(e => e.fullUrl));
  if (bundle.resourceType !== 'Bundle' || bundle.type !== 'document') bad.push('not a document Bundle');
  if (!bundle.entry || !bundle.entry[0] || bundle.entry[0].resource.resourceType !== 'Composition') bad.push('Composition is not the first entry');
  const walk = (o, from) => { if (Array.isArray(o)) o.forEach(x => walk(x, from)); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'reference' && typeof v === 'string' && !urls.has(v)) bad.push(`${from}: broken reference ${v}`); else walk(v, from); } };
  (bundle.entry || []).forEach(e => walk(e.resource, e.resource.resourceType));
  return bad;
}

module.exports = { hashSeed, mulberry32, opConsultation, prescription, diagnosticReport, dischargeSummary, immunizationRecord, wellnessRecord, generateSet, HI_TYPES, MAX_PATIENTS, check, actors, sec, base, entry, ref, cc, coding, IST, NRCES, SCT, LOINC, UCUM };

if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('assert'), b = opConsultation({ seed: 7, n: 1 });
  assert.deepStrictEqual(check(b), []);
  assert.strictEqual(b.entry[0].resource.resourceType, 'Composition');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(opConsultation({ seed: 7, n: 1 }))), 'same seed, same bundle');
  assert.notStrictEqual(JSON.stringify(b), JSON.stringify(opConsultation({ seed: 8, n: 1 })), 'other seed, other bundle');
  assert.ok(/^00-\d{4}-\d{4}-\d{4}$/.test(b.entry[1].resource.identifier[1].value), 'fake ABHA prefix 00-');
  const broken = JSON.parse(JSON.stringify(b)); broken.entry[0].resource.subject.reference = 'urn:uuid:nope';
  assert.ok(check(broken).some(x => /broken reference/.test(x)), 'planted broken reference is caught');
  const moved = JSON.parse(JSON.stringify(b)); moved.entry.reverse(); assert.ok(check(moved).length > 0, 'Composition not first is caught');
  for (const f of [opConsultation, prescription, diagnosticReport, dischargeSummary, immunizationRecord, wellnessRecord]) for (let n = 1; n <= 30; n++) assert.deepStrictEqual(check(f({ seed: 5, n })), [], `${f.name} ${n}`);
  const rx = prescription({ seed: 7, n: 1 }), meds = rx.entry.filter(e => e.resource.resourceType === 'Medication'), reqs = rx.entry.filter(e => e.resource.resourceType === 'MedicationRequest');
  assert.ok(meds.length >= 1 && meds.length === reqs.length, 'one Medication per request');
  const dr = diagnosticReport({ seed: 7, n: 1 }), obs = dr.entry.filter(e => e.resource.resourceType === 'Observation');
  assert.strictEqual(obs.length, 6); assert.strictEqual(dr.entry.find(e => e.resource.resourceType === 'DiagnosticReport').resource.result.length, 6);
  const flags = new Set(); for (let n = 1; n <= 40; n++) diagnosticReport({ seed: 9, n }).entry.forEach(e => { if (e.resource.resourceType === 'Observation') { const v = e.resource.valueQuantity.value, r = e.resource.referenceRange[0], f = e.resource.interpretation[0].coding[0].code; flags.add(f); assert.strictEqual(f, v < r.low.value ? 'L' : v > r.high.value ? 'H' : 'N'); } });
  assert.ok(flags.has('L') && flags.has('H') && flags.has('N'), 'all three flags occur');
  assert.strictEqual(JSON.stringify(prescription({ seed: 7, n: 1 })), JSON.stringify(prescription({ seed: 7, n: 1 })), 'prescription deterministic');
  // S34.15c
  const ds = dischargeSummary({ seed: 7, n: 1 }), enc = ds.entry.find(e => e.resource.resourceType === 'Encounter').resource;
  assert.strictEqual(ds.entry[0].resource.title, 'Discharge Summary'); assert.ok(enc.period.end > enc.period.start, 'discharge after admission'); assert.ok(ds.entry.some(e => e.resource.resourceType === 'CarePlan'), 'care plan present');
  const shotsSeen = new Set(), recSeen = new Set(); for (let n = 1; n <= 40; n++) { const im = immunizationRecord({ seed: 9, n }), shots = im.entry.filter(e => e.resource.resourceType === 'Immunization'), hasRec = im.entry.some(e => e.resource.resourceType === 'ImmunizationRecommendation');
    assert.ok(shots.length >= 1); shotsSeen.add(shots.length); recSeen.add(hasRec); shots.forEach((s, i) => assert.strictEqual(s.resource.protocolApplied[0].doseNumberPositiveInt, i + 1)); }
  assert.ok(shotsSeen.size > 1 && recSeen.has(true) && recSeen.has(false), 'immunization record varies (1 or more doses, with and without a next-dose recommendation)');
  const wl = wellnessRecord({ seed: 7, n: 1 }), W = id => wl.entry.find(e => e.resource.id.startsWith(id)).resource.valueQuantity.value;
  assert.strictEqual(W('observation-bmi'), +(W('observation-weight') / ((W('observation-height') / 100) ** 2)).toFixed(1), 'BMI follows height and weight');
  for (const f of [dischargeSummary, immunizationRecord, wellnessRecord]) { assert.strictEqual(JSON.stringify(f({ seed: 7, n: 2 })), JSON.stringify(f({ seed: 7, n: 2 })), f.name + ' deterministic'); assert.ok(/^00-\d{4}-\d{4}-\d{4}$/.test(f({ seed: 7, n: 2 }).entry[1].resource.identifier[1].value)); }
  // S34.15d
  const set = generateSet({ seed: 3, patients: 4, end: Date.UTC(2026, 11, 1) });
  assert.strictEqual(set.bundles.length, 24); assert.strictEqual(set.summary.bundles, 24);
  assert.deepStrictEqual([...new Set(set.bundles.map(b => b.hiType))], HI_TYPES.map(h => h[0]));
  set.bundles.forEach(b => assert.deepStrictEqual(check(b.bundle), [], b.hiType));
  assert.strictEqual(JSON.stringify(set), JSON.stringify(generateSet({ seed: 3, patients: 4, end: Date.UTC(2026, 11, 1) })), 'set deterministic');
  assert.strictEqual(generateSet({ patients: 9999 }).summary.patients, MAX_PATIENTS, 'patient cap');
  const one = set.bundles.filter(b => b.patient === 1).map(b => b.bundle.entry[1].resource.identifier[0].value); assert.strictEqual(new Set(one).size, 1, 'same patient in all six bundles');
  { const ids = new Map(); set.bundles.forEach(b => b.bundle.entry.forEach(e => { const k = e.resource.id, j = JSON.stringify(e.resource); if (ids.has(k) && ids.get(k) !== j) assert.fail('same id, different resource: ' + k); ids.set(k, j); }));
    const mine = set.bundles.filter(b => b.patient === 1); for (const t of ['Condition', 'MedicationRequest', 'Observation']) { const x = mine.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === t).map(e => e.resource.id)); assert.strictEqual(new Set(x).size, x.length, t + ' ids unique across the six documents'); } }
  console.log('synthetic-abdm selftest ok');
}
