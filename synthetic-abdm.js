'use strict';
// S34.15a, b: synthetic ABDM (Ayushman Bharat Digital Mission) FHIR R4 document bundles, hiTypes OPConsultation, Prescription, DiagnosticReport so far (more in S34.15c).
// Shapes follow Nirmitee-tech/abdm-fhir-bundle-examples (MIT, Copyright (c) 2026 Nirmitee.io; see NOTICE-ABDM.md).
// PROTOTYPE. Synthetic data only. Not for clinical use. Fake ABHA numbers (prefix 00-), invented people and facility.
// Not claimed: NRCES profile validation or ABDM certification. Not wired into the generator yet (S34.15d).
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
function actors(seed, n) {
  const r = mulberry32(hashSeed(`${seed}:abdm:${n}`)), pick = a => a[Math.floor(r() * a.length)];
  const gender = r() < 0.5 ? 'male' : 'female', given = pick(GIVEN[gender]), family = pick(FAMILY);
  const digits = k => Array.from({ length: k }, () => Math.floor(r() * 10)).join('');
  const id = p => `${p}-${n}`;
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
  const a = actors(seed, n), dx = a.pick(DX), at = k => IST(when + k * 60000);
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
  const a = actors(seed, n), count = 1 + Math.floor(a.r() * RX.length), start = Math.floor(a.r() * RX.length), days = a.pick([30, 60, 90]);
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
  const a = actors(seed, n), at = k => IST(when + k * 60000), g = a.patient.gender, qty = (v, u, c) => ({ value: v, unit: u, system: UCUM, code: c });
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

// Document rules from the programme row: type document, Composition first, every reference resolves inside the bundle. Returns problems ([] = fine).
function check(bundle) {
  const bad = [], urls = new Set((bundle.entry || []).map(e => e.fullUrl));
  if (bundle.resourceType !== 'Bundle' || bundle.type !== 'document') bad.push('not a document Bundle');
  if (!bundle.entry || !bundle.entry[0] || bundle.entry[0].resource.resourceType !== 'Composition') bad.push('Composition is not the first entry');
  const walk = (o, from) => { if (Array.isArray(o)) o.forEach(x => walk(x, from)); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'reference' && typeof v === 'string' && !urls.has(v)) bad.push(`${from}: broken reference ${v}`); else walk(v, from); } };
  (bundle.entry || []).forEach(e => walk(e.resource, e.resource.resourceType));
  return bad;
}

module.exports = { opConsultation, prescription, diagnosticReport, check, actors, sec, base, entry, ref, cc, coding, IST, NRCES, SCT, LOINC, UCUM };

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
  for (const f of [opConsultation, prescription, diagnosticReport]) for (let n = 1; n <= 30; n++) assert.deepStrictEqual(check(f({ seed: 5, n })), [], `${f.name} ${n}`);
  const rx = prescription({ seed: 7, n: 1 }), meds = rx.entry.filter(e => e.resource.resourceType === 'Medication'), reqs = rx.entry.filter(e => e.resource.resourceType === 'MedicationRequest');
  assert.ok(meds.length >= 1 && meds.length === reqs.length, 'one Medication per request');
  const dr = diagnosticReport({ seed: 7, n: 1 }), obs = dr.entry.filter(e => e.resource.resourceType === 'Observation');
  assert.strictEqual(obs.length, 6); assert.strictEqual(dr.entry.find(e => e.resource.resourceType === 'DiagnosticReport').resource.result.length, 6);
  const flags = new Set(); for (let n = 1; n <= 40; n++) diagnosticReport({ seed: 9, n }).entry.forEach(e => { if (e.resource.resourceType === 'Observation') { const v = e.resource.valueQuantity.value, r = e.resource.referenceRange[0], f = e.resource.interpretation[0].coding[0].code; flags.add(f); assert.strictEqual(f, v < r.low.value ? 'L' : v > r.high.value ? 'H' : 'N'); } });
  assert.ok(flags.has('L') && flags.has('H') && flags.has('N'), 'all three flags occur');
  assert.strictEqual(JSON.stringify(prescription({ seed: 7, n: 1 })), JSON.stringify(prescription({ seed: 7, n: 1 })), 'prescription deterministic');
  console.log('synthetic-abdm selftest ok');
}
