'use strict';
// S34.15a: synthetic ABDM (Ayushman Bharat Digital Mission) FHIR R4 document bundles, hiType OPConsultation first.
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

// Document rules from the programme row: type document, Composition first, every reference resolves inside the bundle. Returns problems ([] = fine).
function check(bundle) {
  const bad = [], urls = new Set((bundle.entry || []).map(e => e.fullUrl));
  if (bundle.resourceType !== 'Bundle' || bundle.type !== 'document') bad.push('not a document Bundle');
  if (!bundle.entry || !bundle.entry[0] || bundle.entry[0].resource.resourceType !== 'Composition') bad.push('Composition is not the first entry');
  const walk = (o, from) => { if (Array.isArray(o)) o.forEach(x => walk(x, from)); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'reference' && typeof v === 'string' && !urls.has(v)) bad.push(`${from}: broken reference ${v}`); else walk(v, from); } };
  (bundle.entry || []).forEach(e => walk(e.resource, e.resource.resourceType));
  return bad;
}

module.exports = { opConsultation, check, actors, sec, base, entry, ref, cc, coding, IST, NRCES, SCT, LOINC, UCUM };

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
  console.log('synthetic-abdm selftest ok');
}
