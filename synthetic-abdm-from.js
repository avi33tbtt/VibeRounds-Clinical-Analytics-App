'use strict';
// S34.16b (CIO row 0b.1a): ABDM people made from the generated patients of the default generator, not invented ones.
// This file only makes the shared actors: one ABDM Patient per generated Patient (same id, gender, birthDate, deceasedDateTime),
// plus one Practitioner and one Organization (0b.1a). 0b.1b: one OPConsultation per generated AMB and EMER encounter (IMP waits for S34.16d).
// Conditions and wiring come in rows 0b.1c and d.
// Names and fake identifiers come from their own seeded stream, so the generator's main random stream is never touched.
// PROTOTYPE. Synthetic data only. Not for clinical use. Fake ABHA numbers (prefix 00-). Not NRCES-validated, not ABDM-certified.
const { NRCES, SCT, LOINC, cc, coding, ref, sec, base, IST, check, hashSeed, mulberry32 } = require('./synthetic-abdm');
const actorSet = (patient, actors, tag) => ({ id: p => (['patient', 'practitioner', 'organization'].includes(p) ? { patient: patient.id, practitioner: actors.practitioner.id, organization: actors.organization.id }[p] : `${p}-${tag}`), patient, practitioner: actors.practitioner, organization: actors.organization });
const whoIs = x => String(x.subject && x.subject.reference || x.patient && x.patient.reference).split(/[\/:]/).pop();
// one group per patient per UTC day: Map key `${patient}|${day}` -> resources (those without a usable date are counted, not placed)
function byDay(list, dateOf, known) { const groups = new Map(); let unplaced = 0; for (const x of list) { const d = dateOf(x), p = whoIs(x); if (!known.has(p) || !/^\d{4}-\d{2}-\d{2}/.test(String(d))) { unplaced++; continue; } const k = `${p}|${String(d).slice(0, 10)}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); } return { groups, unplaced }; }
const V2 = 'http://terminology.hl7.org/CodeSystem/v2-0203';
const GIVEN = { male: ['Arjun', 'Ravi', 'Sanjay', 'Imran'], female: ['Meera', 'Sunita', 'Fatima', 'Anjali'] };
const FAMILY = ['Sharma', 'Patel', 'Iyer', 'Khan', 'Das', 'Reddy'];

function stream(seed, key) {
  const r = mulberry32(hashSeed(`${seed}:abdm-from:${key}`));
  return { r, pick: a => a[Math.floor(r() * a.length)], digits: k => Array.from({ length: k }, () => Math.floor(r() * 10)).join('') };
}

// `bundle` = the default generator's collection Bundle. Returns the actors and a small summary.
function actorsFrom(bundle, { seed = 42 } = {}) {
  const generated = ((bundle && bundle.entry) || []).map(e => e.resource).filter(x => x && x.resourceType === 'Patient');
  const patients = generated.map(g => {
    const s = stream(seed, `patient:${g.id}`), gender = g.gender === 'female' ? 'female' : 'male', given = s.pick(GIVEN[gender]), family = s.pick(FAMILY);
    return { resourceType: 'Patient', id: g.id, meta: { profile: [NRCES + 'Patient'] },
      identifier: [{ type: cc(V2, 'MR', 'Medical record number'), system: 'https://synthetic-hospital.example.in/patient-ids', value: `SYN-${s.digits(6)}` },
        { type: cc(V2, 'SB', 'Social Beneficiary Identifier'), system: 'https://healthid.ndhm.gov.in', value: `00-${s.digits(4)}-${s.digits(4)}-${s.digits(4)}` }],
      name: [{ use: 'official', text: `${given} ${family}`, family, given: [given] }], gender, birthDate: g.birthDate,
      ...(g.deceasedDateTime ? { deceasedDateTime: g.deceasedDateTime } : {}) };
  });
  const p = stream(seed, 'practitioner'), o = stream(seed, 'organization');
  const practitioner = { resourceType: 'Practitioner', id: 'practitioner-1', meta: { profile: [NRCES + 'Practitioner'] },
    identifier: [{ type: cc(V2, 'MD', 'Medical License number'), system: 'https://doctor.ndhm.gov.in', value: `SYN-${p.digits(5)}` }],
    name: [{ use: 'official', text: `Dr. ${p.pick(GIVEN.female)} ${p.pick(FAMILY)}`, prefix: ['Dr.'] }] };
  const organization = { resourceType: 'Organization', id: 'organization-1', meta: { profile: [NRCES + 'Organization'] },
    identifier: [{ type: cc(V2, 'PRN', 'Provider number'), system: 'https://facility.ndhm.gov.in', value: `SYN${o.digits(9)}` }], name: 'Synthetic Demo Hospital' };
  return { patients, practitioner, organization, summary: { patients: patients.length } };
}

// 0b.2d and 0b.2g: vital-signs Observations and Procedures also go into the OPConsultation (see below); 0b.3a: a Procedure inside an admission goes to its DischargeSummary instead (summary.proceduresInStays). 0b.1b and 0b.1c: one OPConsultation document per generated outpatient (AMB) or emergency (EMER) encounter. The Encounter keeps the generated id, class, period and reason.
// Each generated Condition goes once into the first visit on or after its onset (else the patient's last visit). A patient with conditions but no AMB or EMER visit gets one added
// visit (id `<patient>-opc-added`, dated at the first onset), counted in summary.addedEncounters, so no diagnosis is lost. `actors` can be passed in when already made.
const isVital = x => x.resourceType === 'Observation' && (x.category || []).some(c => (c.coding || []).some(k => k.code === 'vital-signs'));
// 0b.3a: a Procedure performed inside an admission (class IMP) of the same patient, from its start to its end, belongs to that admission's DischargeSummary (the earliest admission if stays overlap).
// Returns Map procedure id -> admission id. Procedures outside every stay stay with the OPConsultation rule.
const procDate = o => o.performedDateTime || (o.performedPeriod && o.performedPeriod.start);
const whoOf = x => String((x.subject && x.subject.reference) || (x.patient && x.patient.reference)).split(/[\/:]/).pop();
function stayProcedures(res, known) {
  const stays = new Map(); res.filter(g => g.resourceType === 'Encounter' && g.class && g.class.code === 'IMP' && g.period && Number.isFinite(Date.parse(g.period.start)) && known.has(whoOf(g))).forEach(g => { const p = whoOf(g); if (!stays.has(p)) stays.set(p, []); stays.get(p).push(g); });
  for (const v of stays.values()) v.sort((x, y) => Date.parse(x.period.start) - Date.parse(y.period.start));
  const out = new Map();
  res.filter(x => x.resourceType === 'Procedure').forEach(o => { const vs = stays.get(whoOf(o)), at = Date.parse(procDate(o)); if (!vs || !Number.isFinite(at)) return;
    const g = vs.find(x => Date.parse(x.period.start) <= at && at <= Date.parse((x.period.end || x.period.start))); if (g) out.set(o.id, g.id); });
  return out;
}
const procedureOf = (o, patientId, encId) => ({ resourceType: 'Procedure', id: o.id, meta: { profile: [NRCES + 'Procedure'] }, status: o.status || 'completed', code: o.code, subject: ref(patientId), encounter: ref(encId), ...(o.performedDateTime ? { performedDateTime: o.performedDateTime } : {}), ...(o.performedPeriod ? { performedPeriod: o.performedPeriod } : {}) });
const CAT = 'http://terminology.hl7.org/CodeSystem/condition-category', VER = 'http://terminology.hl7.org/CodeSystem/condition-ver-status';
function opConsultationsFrom(bundle, opts = {}, actors = actorsFrom(bundle, opts)) {
  const byId = new Map(actors.patients.map(p => [p.id, p])), res = ((bundle && bundle.entry) || []).map(e => e.resource).filter(Boolean);
  const pid = x => String(x.subject && x.subject.reference).slice(8), t = x => Date.parse(x.period.start), n = { AMB: 0, EMER: 0 };
  const visits = res.filter(g => g.resourceType === 'Encounter' && g.class && ['AMB', 'EMER'].includes(g.class.code) && byId.has(pid(g))), added = [], placed = new Map();
  const mine = new Map(), conds = new Map(); let unplaced = 0;
  visits.forEach(g => { if (!mine.has(pid(g))) mine.set(pid(g), []); mine.get(pid(g)).push(g); });
  res.filter(c => c.resourceType === 'Condition' && byId.has(pid(c))).forEach(c => { if (!conds.has(pid(c))) conds.set(pid(c), []); conds.get(pid(c)).push(c); });
  for (const [p, cs] of conds) {
    let vs = mine.get(p);
    if (!vs) {
      const onsets = cs.map(c => Date.parse(c.onsetDateTime)).filter(Number.isFinite); if (!onsets.length) { unplaced += cs.length; continue; }
      const at = Math.min(...onsets), g = { resourceType: 'Encounter', id: `${p}-opc-added`, class: { code: 'AMB' }, subject: { reference: `Patient/${p}` }, period: { start: new Date(at).toISOString(), end: new Date(at + 1800000).toISOString() }, reasonCode: [{ text: 'Diagnosis recorded (visit added by the converter)' }] };
      added.push(g); vs = [g];
    }
    const sorted = [...vs].sort((x, y) => t(x) - t(y));
    for (const c of cs) { const on = Date.parse(c.onsetDateTime), v = sorted.find(x => t(x) >= on) || sorted[sorted.length - 1]; if (!placed.has(v.id)) placed.set(v.id, []); placed.get(v.id).push(c); }
  }
  // 0b.2d and 0b.2g: each generated vital-signs Observation and each Procedure goes once into the visit of the same UTC day (the latest one that started at or before it, else the first of that day);
  // no visit that day: the nearest earlier visit; before the patient's first visit: the first visit. One with no visit at all, or no usable date, is counted (summary.unplacedVitals, unplacedProcedures), not hidden.
  const placeByDay = (list, dateOf) => {
    const of = new Map(), out = new Map(); let lost = 0;
    list.forEach(o => { if (byId.has(pid(o))) { if (!of.has(pid(o))) of.set(pid(o), []); of.get(pid(o)).push(o); } else lost++; });
    for (const [p, os] of of) {
      const sorted = [...(mine.get(p) || []), ...added.filter(g => pid(g) === p)].sort((x, y) => t(x) - t(y));
      for (const o of os) {
        const d = dateOf(o), at = Date.parse(d), day = String(d).slice(0, 10); if (!sorted.length || !Number.isFinite(at)) { lost++; continue; }
        const sameDay = sorted.filter(x => x.period.start.slice(0, 10) === day), before = sorted.filter(x => t(x) <= at);
        const v = sameDay.length ? (sameDay.filter(x => t(x) <= at).pop() || sameDay[0]) : (before.pop() || sorted[0]);
        if (!out.has(v.id)) out.set(v.id, []); out.get(v.id).push(o);
      }
    }
    return { placed: out, lost };
  };
  const pv = placeByDay(res.filter(isVital), o => o.effectiveDateTime), inStay = stayProcedures(res, new Set(byId.keys())), pp = placeByDay(res.filter(x => x.resourceType === 'Procedure' && !inStay.has(x.id)), procDate);
  const vplaced = pv.placed, unplacedVitals = pv.lost, pplaced = pp.placed, unplacedProcedures = pp.lost;
  const bundles = [];
  for (const g of [...visits, ...added]) {
    const patient = byId.get(pid(g)), mineC = placed.get(g.id) || [], mineV = vplaced.get(g.id) || [], mineP = pplaced.get(g.id) || [], isAdded = added.includes(g);
    const a = { id: p => (['patient', 'practitioner', 'organization'].includes(p) ? { patient: patient.id, practitioner: actors.practitioner.id, organization: actors.organization.id }[p] : `${p}-${g.id}`), patient, practitioner: actors.practitioner, organization: actors.organization };
    const enc = { resourceType: 'Encounter', id: g.id, status: 'finished', class: coding('http://terminology.hl7.org/CodeSystem/v3-ActCode', g.class.code, g.class.code === 'EMER' ? 'emergency' : 'ambulatory'),
      type: [g.class.code === 'EMER' ? cc(SCT, '4525004', 'Emergency department patient visit') : cc(SCT, '185349003', 'Encounter for check up')], subject: ref(patient.id), participant: [{ individual: ref(a.practitioner.id) }],
      period: g.period, ...(g.reasonCode ? { reasonCode: g.reasonCode } : {}), serviceProvider: ref(a.organization.id) };
    const dx = mineC.map(c => ({ resourceType: 'Condition', id: c.id, meta: { profile: [NRCES + 'Condition'] }, ...(c.clinicalStatus ? { clinicalStatus: c.clinicalStatus } : {}), verificationStatus: cc(VER, 'confirmed', 'Confirmed'),
      category: [cc(CAT, 'encounter-diagnosis', 'Encounter Diagnosis')], code: c.code, subject: ref(patient.id), encounter: ref(g.id), ...(c.onsetDateTime ? { onsetDateTime: c.onsetDateTime } : {}), ...(c.recordedDate ? { recordedDate: c.recordedDate } : {}) }));
    const vs = mineV.map(o => ({ resourceType: 'Observation', id: o.id, meta: { profile: [NRCES + 'ObservationVitalSigns'] }, status: o.status, category: o.category, code: o.code, subject: ref(patient.id), encounter: ref(g.id), effectiveDateTime: o.effectiveDateTime, ...(o.valueQuantity ? { valueQuantity: o.valueQuantity } : {}) }));
    const pr = mineP.map(o => procedureOf(o, patient.id, g.id));
    const sections = [...(dx.length ? [sec('Diagnosis', cc(SCT, '148006', 'Preliminary diagnosis'), dx.map(d => d.id))] : []), ...(vs.length ? [sec('Vital Signs', cc(SCT, '46680005', 'Vital signs'), vs.map(o => o.id))] : []), ...(pr.length ? [sec('Procedures', cc(SCT, '371525003', 'Clinical procedure report'), pr.map(o => o.id))] : [])];
    const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'OPConsultRecord'] }, status: 'final', type: cc(SCT, '371530004', 'Clinical consultation report'),
      subject: ref(patient.id), date: IST(Date.parse(g.period.start)), author: [ref(a.practitioner.id)], title: 'OP Consultation Record', custodian: ref(a.organization.id), encounter: ref(g.id),
      ...(sections.length ? { section: sections } : {}) };
    bundles.push({ hiType: 'OPConsultation', patient: patient.id, encounter: g.id, ...(isAdded ? { added: true } : {}), bundle: base(a, Date.parse(g.period.start), comp, [enc, ...dx, ...vs, ...pr]) }); if (!isAdded) n[g.class.code]++;
  }
  return { bundles, summary: { opConsultations: bundles.length, amb: n.AMB, emer: n.EMER, addedEncounters: added.length, conditions: [...placed.values()].reduce((k, v) => k + v.length, 0), unplacedConditions: unplaced, vitals: [...vplaced.values()].reduce((k, v) => k + v.length, 0), unplacedVitals, procedures: [...pplaced.values()].reduce((k, v) => k + v.length, 0), unplacedProcedures, proceduresInStays: inStay.size } };
}

// 0b.1e: parity between the formats. `defBundle` = the default generator's Bundle, `abdmBundles` = `abdm.bundles` of the same seed and count.
// Returns a list of problems ([] = the same patients, visits (AMB and EMER) and admissions (IMP), conditions and diagnoses per patient, and (0b.2f) the same medications, labs, vaccines and vitals: same id, patient, code, value and date).
// Procedures are compared too (0b.2g). Admissions (IMP, 0b.3a) and ICU stays (ACUTE, 0b.3c) are compared with the visits. Allergies are not compared: they have no ABDM document yet.
// A default patient with no visit and no condition (for example a newborn near the end date) has no document to sit in, so it is not expected in ABDM (summary.patientsWithoutDocuments).
// Visits added by the converter (id ending `-opc-added`) have no default twin and are left out of the visit comparison.
function parityProblems(defBundle, abdmBundles) {
  const bad = [], res = ((defBundle && defBundle.entry) || []).map(e => e.resource), abdm = (abdmBundles || []).flatMap(b => b.bundle.entry.map(e => e.resource));
  const of = (list, t, keep = () => true) => new Map(list.filter(x => x.resourceType === t && keep(x)).map(x => [x.id, x])), who = x => String((x.subject && x.subject.reference) || (x.patient && x.patient.reference)).split(/[\/:]/).pop();
  const dx = c => (c.code && c.code.coding && c.code.coding[0]) ? `${c.code.coding[0].system}|${c.code.coding[0].code}` : 'none';
  const same = (name, a, b, eq) => { for (const [id, x] of a) { const y = b.get(id); if (!y) bad.push(`${name} ${id} missing in ABDM`); else if (!eq(x, y)) bad.push(`${name} ${id} differs`); } for (const id of b.keys()) if (!a.has(id)) bad.push(`${name} ${id} only in ABDM`); };
  const seen = new Set(res.filter(x => (x.resourceType === 'Encounter' && ['AMB', 'EMER', 'IMP'].includes(x.class.code)) || ['Condition', 'MedicationStatement', 'Immunization'].includes(x.resourceType) || isLab(x) || isVital(x)).map(who));
  same('Patient', of(res, 'Patient', x => seen.has(x.id)), of(abdm, 'Patient'), (x, y) => x.gender === y.gender && x.birthDate === y.birthDate && x.deceasedDateTime === y.deceasedDateTime);
  same('Encounter', of(res, 'Encounter', x => ['AMB', 'EMER', 'IMP', 'ACUTE'].includes(x.class.code)), of(abdm, 'Encounter', x => !/-opc-added$/.test(x.id)), (x, y) => x.class.code === y.class.code && x.period.start === y.period.start && x.period.end === y.period.end);   // 0b.3c: ICU stays too
  const dc = of(res, 'Condition'), ac = of(abdm, 'Condition');
  same('Condition', dc, ac, (x, y) => dx(x) === dx(y) && x.onsetDateTime === y.onsetDateTime && who(x) === who(y));
  const per = m => { const o = {}; for (const c of m.values()) (o[who(c)] = o[who(c)] || []).push(dx(c)); for (const k in o) o[k] = [...new Set(o[k])].sort().join(','); return o; };
  const pd = per(dc), pa = per(ac); for (const k of new Set([...Object.keys(pd), ...Object.keys(pa)])) if (pd[k] !== pa[k]) bad.push(`diagnoses of patient ${k} differ`);
  // 0b.2f: medications, labs, vaccines and vitals (each ABDM resource keeps the generated id)
  const ck = c => ((c && c.coding) || []).map(k => `${k.system}|${k.code}`).join(','), qty = q => (q ? `${q.value}|${q.unit}` : 'none');
  const medCode = new Map(abdm.filter(x => x.resourceType === 'Medication').map(m => [m.id, ck(m.code)]));
  same('Medication', of(res, 'MedicationStatement'), of(abdm, 'MedicationRequest'), (x, y) => who(x) === who(y) && ck(x.medicationCodeableConcept) === medCode.get(String(y.medicationReference && y.medicationReference.reference).split(/[\/:]/).pop()) && x.effectiveDateTime === y.authoredOn);
  const obs = (name, keep) => same(name, new Map(res.filter(keep).map(x => [x.id, x])), new Map(abdm.filter(x => keep(x)).map(x => [x.id, x])), (x, y) => who(x) === who(y) && ck(x.code) === ck(y.code) && qty(x.valueQuantity) === qty(y.valueQuantity) && x.effectiveDateTime === y.effectiveDateTime);
  obs('Lab', isLab); obs('Vital', isVital);
  same('Vaccine', of(res, 'Immunization'), of(abdm, 'Immunization'), (x, y) => who(x) === who(y) && ck(x.vaccineCode) === ck(y.vaccineCode) && x.occurrenceDateTime === y.occurrenceDateTime);
  same('Procedure', of(res, 'Procedure'), of(abdm, 'Procedure'), (x, y) => who(x) === who(y) && ck(x.code) === ck(y.code) && x.performedDateTime === y.performedDateTime);   // 0b.2g
  return bad;
}

// 0b.2a: one Prescription document per patient per day from the generated MedicationStatements. Each becomes a MedicationRequest with the statement's id; its Medication keeps the generated coding as it is
// (RxNorm; no invented SNOMED map). Statement status active is kept as active.
function prescriptionsFrom(bundle, opts = {}, actors = actorsFrom(bundle, opts)) {
  const known = new Set(actors.patients.map(p => p.id)), byId = new Map(actors.patients.map(p => [p.id, p])), res = ((bundle && bundle.entry) || []).map(e => e.resource).filter(Boolean);
  const { groups, unplaced } = byDay(res.filter(x => x.resourceType === 'MedicationStatement'), x => x.effectiveDateTime, known), bundles = []; let medications = 0;
  for (const [key, list] of groups) {
    const [pid, day] = key.split('|'), patient = byId.get(pid), a = actorSet(patient, actors, `rx-${pid}-${day}`), first = list.reduce((m, x) => Math.min(m, Date.parse(x.effectiveDateTime)), Infinity);
    const meds = list.map(x => ({ resourceType: 'Medication', id: `medication-${x.id}`, code: x.medicationCodeableConcept }));
    const reqs = list.map(x => ({ resourceType: 'MedicationRequest', id: x.id, meta: { profile: [NRCES + 'MedicationRequest'] }, status: x.status === 'active' ? 'active' : x.status === 'completed' ? 'completed' : 'unknown', intent: 'order',
      medicationReference: ref(`medication-${x.id}`), subject: ref(patient.id), authoredOn: x.effectiveDateTime, requester: ref(a.practitioner.id) }));
    const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'PrescriptionRecord'] }, status: 'final', type: cc(SCT, '440545006', 'Prescription record'), subject: ref(patient.id), date: IST(first),
      author: [ref(a.practitioner.id)], title: 'Prescription', custodian: ref(a.organization.id), section: [sec('Prescription', cc(SCT, '440545006', 'Prescription record'), reqs.map(r => r.id))] };
    bundles.push({ hiType: 'Prescription', patient: pid, day, bundle: base(a, first, comp, [...meds, ...reqs]) }); medications += reqs.length;
  }
  return { bundles, summary: { prescriptions: bundles.length, medications, unplacedMedications: unplaced } };
}

// 0b.2b: one DiagnosticReport document per patient per day from the generated laboratory Observations. Each Observation keeps its id, status, code, value, unit and date; nothing is added
// (the generator makes no reference ranges or interpretations, so none are invented). The report lists them in `result`.
const isLab = x => x.resourceType === 'Observation' && (x.category || []).some(c => (c.coding || []).some(k => k.code === 'laboratory'));
function diagnosticReportsFrom(bundle, opts = {}, actors = actorsFrom(bundle, opts)) {
  const known = new Set(actors.patients.map(p => p.id)), byId = new Map(actors.patients.map(p => [p.id, p])), res = ((bundle && bundle.entry) || []).map(e => e.resource).filter(Boolean);
  const { groups, unplaced } = byDay(res.filter(isLab), x => x.effectiveDateTime, known), bundles = []; let labs = 0;
  for (const [key, list] of groups) {
    const [pid, day] = key.split('|'), patient = byId.get(pid), a = actorSet(patient, actors, `dr-${pid}-${day}`), first = list.reduce((m, x) => Math.min(m, Date.parse(x.effectiveDateTime)), Infinity);
    const obs = list.map(x => ({ resourceType: 'Observation', id: x.id, meta: { profile: [NRCES + 'ObservationGeneralAssessment'] }, status: x.status, category: x.category, code: x.code, subject: ref(patient.id), effectiveDateTime: x.effectiveDateTime, ...(x.valueQuantity ? { valueQuantity: x.valueQuantity } : {}) }));
    const dr = { resourceType: 'DiagnosticReport', id: a.id('diagnostic-report'), meta: { profile: [NRCES + 'DiagnosticReportLab'] }, status: 'final', category: [cc('http://terminology.hl7.org/CodeSystem/v2-0074', 'LAB', 'Laboratory')],
      code: cc(LOINC, '11502-2', 'Laboratory report'), subject: ref(patient.id), effectiveDateTime: IST(first), issued: IST(first), performer: [ref(a.organization.id)], resultsInterpreter: [ref(a.practitioner.id)], result: obs.map(o => ref(o.id)) };
    const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'DiagnosticReportRecord'] }, status: 'final', type: cc(SCT, '721981007', 'Diagnostic studies report'), subject: ref(patient.id), date: IST(first),
      author: [ref(a.practitioner.id)], title: 'Diagnostic Report', custodian: ref(a.organization.id), section: [sec('Diagnostic Report', cc(SCT, '721981007', 'Diagnostic studies report'), [dr.id])] };
    bundles.push({ hiType: 'DiagnosticReport', patient: pid, day, bundle: base(a, first, comp, [dr, ...obs]) }); labs += obs.length;
  }
  return { bundles, summary: { diagnosticReports: bundles.length, labs, unplacedLabs: unplaced } };
}

// 0b.2c: one ImmunizationRecord document per patient per day from the generated Immunizations. Each Immunization keeps its id, status, vaccine code (CVX as generated), date and dose number;
// nothing else is invented (no lot, site, route or recommendation: the generator has none).
function immunizationRecordsFrom(bundle, opts = {}, actors = actorsFrom(bundle, opts)) {
  const known = new Set(actors.patients.map(p => p.id)), byId = new Map(actors.patients.map(p => [p.id, p])), res = ((bundle && bundle.entry) || []).map(e => e.resource).filter(Boolean);
  const { groups, unplaced } = byDay(res.filter(x => x.resourceType === 'Immunization'), x => x.occurrenceDateTime, known), bundles = []; let vaccines = 0;
  for (const [key, list] of groups) {
    const [pid, day] = key.split('|'), patient = byId.get(pid), a = actorSet(patient, actors, `im-${pid}-${day}`), first = list.reduce((m, x) => Math.min(m, Date.parse(x.occurrenceDateTime)), Infinity);
    const shots = list.map(x => ({ resourceType: 'Immunization', id: x.id, meta: { profile: [NRCES + 'Immunization'] }, status: x.status || 'completed', vaccineCode: x.vaccineCode, patient: ref(patient.id), occurrenceDateTime: x.occurrenceDateTime,
      ...(x.primarySource !== undefined ? { primarySource: x.primarySource } : {}), performer: [{ actor: ref(a.practitioner.id) }], ...(x.protocolApplied ? { protocolApplied: x.protocolApplied } : {}) }));
    const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'ImmunizationRecord'] }, status: 'final', type: cc(SCT, '41000179103', 'Immunization record'), subject: ref(patient.id), date: IST(first),
      author: [ref(a.practitioner.id)], title: 'Immunization Record', custodian: ref(a.organization.id), section: [sec('Immunization', cc(SCT, '41000179103', 'Immunization record'), shots.map(s => s.id))] };
    bundles.push({ hiType: 'ImmunizationRecord', patient: pid, day, bundle: base(a, first, comp, shots) }); vaccines += shots.length;
  }
  return { bundles, summary: { immunizationRecords: bundles.length, vaccines, unplacedVaccines: unplaced } };
}

// 0b.3a: one DischargeSummary document per generated admission (class IMP). The Encounter keeps id, class, period and reason. Procedures performed inside the stay are placed here (each once, moved out of the OPConsultation);
// diagnoses stay in the OPConsultation, medications and labs in their own documents, and nothing is invented (no discharge medication list, disposition or care plan). An admission with nothing else gets just the Encounter.
// 0b.3c: ICU stays (class ACUTE, only with the `inpatient` option) go inside the DischargeSummary of the admission they are `partOf` (kept as generated: id, class, type, period, reason); one whose admission is not a placed admission is counted in
// summary.unplacedIcuStays. An admission of an unknown patient or without a start is counted in summary.unplacedAdmissions.
function dischargeSummariesFrom(bundle, opts = {}, actors = actorsFrom(bundle, opts)) {
  const known = new Set(actors.patients.map(p => p.id)), byId = new Map(actors.patients.map(p => [p.id, p])), res = ((bundle && bundle.entry) || []).map(e => e.resource).filter(Boolean);
  const stays = stayProcedures(res, known), mine = new Map(); res.filter(x => x.resourceType === 'Procedure' && stays.has(x.id)).forEach(o => { const k = stays.get(o.id); if (!mine.has(k)) mine.set(k, []); mine.get(k).push(o); });
  const icu = new Map(), parentOf = x => String(x.partOf && x.partOf.reference).split(/[\/:]/).pop(); res.filter(x => x.resourceType === 'Encounter' && x.class && x.class.code === 'ACUTE').forEach(x => { const k = parentOf(x); if (!icu.has(k)) icu.set(k, []); icu.get(k).push(x); });
  const bundles = []; let unplaced = 0, procedures = 0, icuStays = 0;
  for (const g of res.filter(x => x.resourceType === 'Encounter' && x.class && x.class.code === 'IMP')) {
    if (!known.has(whoOf(g)) || !g.period || !Number.isFinite(Date.parse(g.period.start))) { unplaced++; continue; }
    const patient = byId.get(whoOf(g)), a = actorSet(patient, actors, `ds-${g.id}`), end = Date.parse(g.period.end || g.period.start), pr = (mine.get(g.id) || []).map(o => procedureOf(o, patient.id, g.id));
    const enc = { resourceType: 'Encounter', id: g.id, status: 'finished', class: coding('http://terminology.hl7.org/CodeSystem/v3-ActCode', 'IMP', 'inpatient encounter'), type: [cc(SCT, '32485007', 'Hospital admission')], subject: ref(patient.id), participant: [{ individual: ref(a.practitioner.id) }],
      period: g.period, ...(g.reasonCode ? { reasonCode: g.reasonCode } : {}), serviceProvider: ref(a.organization.id) };
    const stays = (icu.get(g.id) || []).filter(x => x.subject && whoOf(x) === patient.id && x.period).map(x => ({ resourceType: 'Encounter', id: x.id, status: 'finished', class: coding('http://terminology.hl7.org/CodeSystem/v3-ActCode', 'ACUTE', 'inpatient acute'), ...(x.type ? { type: x.type } : {}), subject: ref(patient.id), partOf: ref(g.id), period: x.period, ...(x.reasonCode ? { reasonCode: x.reasonCode } : {}) }));
    const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'DischargeSummaryRecord'] }, status: 'final', type: cc(SCT, '373942005', 'Discharge summary'), subject: ref(patient.id), date: IST(end),
      author: [ref(a.practitioner.id)], title: 'Discharge Summary', custodian: ref(a.organization.id), encounter: ref(g.id), ...(pr.length ? { section: [sec('Procedures', cc(SCT, '371525003', 'Clinical procedure report'), pr.map(o => o.id))] } : {}) };
    bundles.push({ hiType: 'DischargeSummary', patient: patient.id, encounter: g.id, bundle: base(a, end, comp, [enc, ...stays, ...pr]) }); procedures += pr.length; icuStays += stays.length;
  }
  const total = res.filter(x => x.resourceType === 'Encounter' && x.class && x.class.code === 'ACUTE').length;
  return { bundles, summary: { dischargeSummaries: bundles.length, admissions: bundles.length, procedures, unplacedAdmissions: unplaced, icuStays, unplacedIcuStays: total - icuStays } };
}

module.exports = { actorsFrom, opConsultationsFrom, prescriptionsFrom, diagnosticReportsFrom, immunizationRecordsFrom, dischargeSummariesFrom, parityProblems };

if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('assert'), { generateBundle } = require('./synthetic');
  const gen = generateBundle({ count: 200, seed: 7, endDate: '2026-06-01' }).bundle, got = actorsFrom(gen, { seed: 7 });
  const src = gen.entry.map(e => e.resource).filter(x => x.resourceType === 'Patient');
  assert.strictEqual(got.patients.length, src.length, 'one ABDM Patient per generated Patient');
  src.forEach((g, i) => { const a = got.patients[i]; assert.strictEqual(a.id, g.id, 'same id'); assert.strictEqual(a.gender, g.gender, 'same gender'); assert.strictEqual(a.birthDate, g.birthDate, 'same birthDate'); assert.strictEqual(a.deceasedDateTime, g.deceasedDateTime, 'same deceasedDateTime'); });
  assert.ok(src.some(g => g.deceasedDateTime) && got.patients.some(a => a.deceasedDateTime), 'a deceased patient stays deceased');
  assert.strictEqual(new Set(got.patients.map(a => a.id)).size, got.patients.length, 'ids unique');
  got.patients.forEach(a => assert.ok(/^00-\d{4}-\d{4}-\d{4}$/.test(a.identifier[1].value), 'fake ABHA prefix 00-'));
  assert.strictEqual(JSON.stringify(got), JSON.stringify(actorsFrom(gen, { seed: 7 })), 'same seed, same output');
  assert.notStrictEqual(JSON.stringify(got.patients.map(a => a.name)), JSON.stringify(actorsFrom(gen, { seed: 8 }).patients.map(a => a.name)), 'other seed, other names');
  assert.strictEqual(got.practitioner.resourceType, 'Practitioner'); assert.strictEqual(got.organization.resourceType, 'Organization');
  assert.strictEqual(JSON.stringify(generateBundle({ count: 200, seed: 7, endDate: '2026-06-01' }).bundle), JSON.stringify(gen), 'generator output untouched');
  assert.deepStrictEqual(actorsFrom({}).patients, [], 'empty input gives no patients');
  // 0b.1b
  { const ops = opConsultationsFrom(gen, { seed: 7 }, got), enc = gen.entry.map(e => e.resource).filter(x => x.resourceType === 'Encounter' && ['AMB', 'EMER'].includes(x.class.code));
    assert.strictEqual(ops.bundles.length, enc.length + ops.summary.addedEncounters, 'one OPConsultation per AMB and EMER encounter, plus added ones'); assert.strictEqual(ops.summary.amb + ops.summary.emer, enc.length); assert.ok(ops.summary.emer > 0 && ops.summary.amb > 0, 'both classes present');
    ops.bundles.forEach((b, i) => { assert.deepStrictEqual(check(b.bundle), [], b.encounter); const E = b.bundle.entry.find(x => x.resource.resourceType === 'Encounter').resource, g = enc[i]; if (!g) return;
      assert.strictEqual(E.id, g.id); assert.strictEqual(E.class.code, g.class.code); assert.deepStrictEqual(E.period, g.period); assert.deepStrictEqual(E.reasonCode, g.reasonCode); assert.strictEqual(E.subject.reference, 'urn:uuid:' + g.subject.reference.slice(8));
      assert.strictEqual(b.bundle.entry[1].resource.id, b.patient, 'the bundle carries its own patient'); assert.strictEqual(b.bundle.entry[0].resource.resourceType, 'Composition'); });
    assert.strictEqual(new Set(ops.bundles.map(b => b.bundle.id)).size, ops.bundles.length, 'bundle ids unique');
    assert.strictEqual(JSON.stringify(ops), JSON.stringify(opConsultationsFrom(gen, { seed: 7 })), 'same seed, same output');
    const inp = generateBundle({ count: 30, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true }).bundle, imp = inp.entry.filter(x => x.resource.resourceType === 'Encounter' && x.resource.class.code === 'IMP').length;
    assert.ok(imp > 0, 'inpatient test data has admissions'); assert.strictEqual(opConsultationsFrom(inp, { seed: 7 }).summary.amb + opConsultationsFrom(inp, { seed: 7 }).summary.emer, inp.entry.filter(x => x.resource.resourceType === 'Encounter' && ['AMB', 'EMER'].includes(x.resource.class.code)).length, 'IMP left out');
    assert.deepStrictEqual(opConsultationsFrom({}).bundles, [], 'empty input'); }
  // 0b.1c
  { const ops = opConsultationsFrom(gen, { seed: 7 }, got), cs = gen.entry.map(e => e.resource).filter(x => x.resourceType === 'Condition'), gc = new Map(cs.map(c => [c.id, c]));
    const placed = ops.bundles.flatMap(b => b.bundle.entry.filter(x => x.resource.resourceType === 'Condition').map(x => ({ c: x.resource, b })));
    assert.strictEqual(placed.length, cs.length, 'every Condition appears'); assert.deepStrictEqual(placed.map(x => x.c.id).sort(), cs.map(c => c.id).sort(), 'none lost, none doubled'); assert.strictEqual(ops.summary.conditions, cs.length); assert.strictEqual(ops.summary.unplacedConditions, 0);
    placed.forEach(({ c, b }) => { const g = gc.get(c.id); assert.deepStrictEqual(c.code, g.code); assert.strictEqual(c.onsetDateTime, g.onsetDateTime); assert.strictEqual(c.subject.reference, 'urn:uuid:' + g.subject.reference.slice(8)); assert.strictEqual(b.patient, g.subject.reference.slice(8)); assert.deepStrictEqual(check(b.bundle), []); });
    const P = id => ({ resourceType: 'Patient', id, gender: 'male', birthDate: '1980-01-01' }), E = (id, pat, start) => ({ resourceType: 'Encounter', id, class: { code: 'AMB' }, subject: { reference: 'Patient/' + pat }, period: { start, end: start } });
    const C = (id, pat, on) => ({ resourceType: 'Condition', id, code: { coding: [{ system: 's', code: '1' }] }, subject: { reference: 'Patient/' + pat }, onsetDateTime: on, clinicalStatus: { coding: [{ code: 'active' }] } });
    const hb = { resourceType: 'Bundle', entry: [P('a'), E('e1', 'a', '2020-01-01T00:00:00Z'), E('e2', 'a', '2022-01-01T00:00:00Z'), C('c1', 'a', '2021-06-01T00:00:00Z'), C('c2', 'a', '2019-01-01T00:00:00Z'), C('c3', 'a', '2023-01-01T00:00:00Z'), P('b'), C('c4', 'b', '2021-03-01T00:00:00Z'), C('c5', 'b', '2020-03-01T00:00:00Z')].map(resource => ({ resource })) };
    const r = opConsultationsFrom(hb, { seed: 1 }), where = id => r.bundles.find(b => b.bundle.entry.some(x => x.resource.id === id)).encounter;
    assert.strictEqual(where('c1'), 'e2', 'first visit on or after onset'); assert.strictEqual(where('c2'), 'e1', 'onset before every visit: first visit'); assert.strictEqual(where('c3'), 'e2', 'onset after every visit: last visit');
    assert.strictEqual(r.summary.addedEncounters, 1); assert.strictEqual(where('c4'), 'b-opc-added'); assert.strictEqual(where('c5'), 'b-opc-added');
    const ad = r.bundles.find(b => b.added).bundle.entry.find(x => x.resource.resourceType === 'Encounter').resource; assert.strictEqual(Date.parse(ad.period.start), Date.parse('2020-03-01T00:00:00Z'), 'added visit dated at the first onset');
    assert.strictEqual(r.summary.conditions, 5); r.bundles.forEach(b => assert.deepStrictEqual(check(b.bundle), [])); }
  // 0b.1e: the two formats of one seed agree (run at the 0b.T test stop)
  for (const seed of [7, 42]) {
    const o = { count: 200, seed, endDate: '2026-06-01' }, d = generateBundle(o), f = generateBundle({ ...o, format: 'abdm' });
    assert.deepStrictEqual(parityProblems(d.bundle, f.abdm.bundles), [], `seed ${seed}: patients, visits, conditions and diagnoses per patient agree`);
    assert.strictEqual(f.summary.patients + f.summary.patientsWithoutDocuments, d.summary.patients); assert.ok(f.summary.patientsWithoutDocuments >= 0); assert.strictEqual(f.summary.conditions, d.summary.conditions); assert.strictEqual(f.summary.encounters + f.summary.admissions + f.summary.encountersNotConverted, d.summary.encounters, 'visits plus admissions plus not-yet-converted stays');
    if (seed === 42) {   // the check can fail: each planted difference is caught
      const copy = () => JSON.parse(JSON.stringify(f.abdm.bundles)), has = (bs, re) => parityProblems(d.bundle, bs).some(x => re.test(x));
      let bs = copy(); const b0 = bs.find(b => b.bundle.entry.some(e => e.resource.resourceType === 'Condition')); b0.bundle.entry = b0.bundle.entry.filter(e => e.resource.resourceType !== 'Condition' || e !== b0.bundle.entry.find(x => x.resource.resourceType === 'Condition'));
      assert.ok(has(bs, /^Condition .* missing/), 'a lost condition is caught');
      bs = copy(); { const pid = bs[0].patient; bs.forEach(b => b.bundle.entry.forEach(e => { if (e.resource.resourceType === 'Patient' && e.resource.id === pid) e.resource.gender = e.resource.gender === 'male' ? 'female' : 'male'; })); } assert.ok(has(bs, /^Patient .* differs/), 'a changed patient is caught');
      bs = copy().slice(1); assert.ok(has(bs, /^Encounter .* missing/), 'a lost visit is caught');
      { const first = f.abdm.bundles[0].patient; bs = copy().filter(b => b.patient !== first); } assert.ok(has(bs, /^Patient .* missing/), 'a lost patient is caught');
      bs = copy(); const c1 = bs.flatMap(b => b.bundle.entry).find(e => e.resource.resourceType === 'Condition').resource; c1.code = { coding: [{ system: 'x', code: 'y' }] }; assert.ok(has(bs, /^Condition .* differs/) && has(bs, /^diagnoses of patient/), 'a changed diagnosis is caught');
      // 0b.2f: a planted difference of each of the four kinds is caught
      { const find = (bs, t, k = () => true) => bs.flatMap(b => b.bundle.entry).map(e => e.resource).find(r => r.resourceType === t && k(r)), drop = (bs, id) => bs.forEach(b => { b.bundle.entry = b.bundle.entry.filter(e => e.resource.id !== id); });
        const lab = r => isLab(r), vit = r => isVital(r);
        bs = copy(); drop(bs, find(bs, 'MedicationRequest').id); assert.ok(has(bs, /^Medication .* missing/), 'a lost medication is caught');
        bs = copy(); { const m = find(bs, 'MedicationRequest'), med = find(bs, 'Medication', r => r.id === 'medication-' + m.id); med.code = { coding: [{ system: 'x', code: 'y' }] }; } assert.ok(has(bs, /^Medication .* differs/), 'a changed medication code is caught');
        bs = copy(); drop(bs, find(bs, 'Observation', lab).id); assert.ok(has(bs, /^Lab .* missing/), 'a lost lab is caught');
        bs = copy(); find(bs, 'Observation', lab).valueQuantity = { value: -1, unit: 'zz' }; assert.ok(has(bs, /^Lab .* differs/), 'a changed lab value is caught');
        bs = copy(); drop(bs, find(bs, 'Observation', vit).id); assert.ok(has(bs, /^Vital .* missing/), 'a lost vital is caught');
        bs = copy(); find(bs, 'Observation', vit).effectiveDateTime = '1999-01-01T00:00:00Z'; assert.ok(has(bs, /^Vital .* differs/), 'a changed vital date is caught');
        bs = copy(); drop(bs, find(bs, 'Immunization').id); assert.ok(has(bs, /^Vaccine .* missing/), 'a lost vaccine is caught');
        bs = copy(); find(bs, 'Immunization').vaccineCode = { coding: [{ system: 'x', code: 'y' }] }; assert.ok(has(bs, /^Vaccine .* differs/), 'a changed vaccine code is caught');
        bs = copy(); drop(bs, find(bs, 'Procedure').id); assert.ok(has(bs, /^Procedure .* missing/), 'a lost procedure is caught');
        bs = copy(); find(bs, 'Procedure').performedDateTime = '1999-01-01T00:00:00Z'; assert.ok(has(bs, /^Procedure .* differs/), 'a changed procedure date is caught');
        bs = copy(); bs.push({ hiType: 'Prescription', patient: 'x', bundle: { entry: [{ resource: { resourceType: 'MedicationRequest', id: 'extra', subject: { reference: 'urn:uuid:x' }, authoredOn: '2020-01-01' } }] } }); assert.ok(has(bs, /^Medication extra only in ABDM/), 'an extra medication is caught'); }
    }
  }
  // 0b.2d
  { const ops = opConsultationsFrom(gen, { seed: 7 }, got), vs = gen.entry.map(e => e.resource).filter(isVital), gv = new Map(vs.map(x => [x.id, x]));
    const out = ops.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Observation').map(e => ({ o: e.resource, b })));
    assert.ok(vs.length > 100, 'test data has vitals'); assert.strictEqual(out.length + ops.summary.unplacedVitals, vs.length, 'every vital placed or counted'); assert.strictEqual(ops.summary.vitals, out.length); assert.strictEqual(ops.summary.unplacedVitals, 0);
    assert.deepStrictEqual(out.map(x => x.o.id).sort(), vs.map(x => x.id).sort(), 'none lost, none doubled');
    out.forEach(({ o, b }) => { const g = gv.get(o.id); assert.deepStrictEqual(o.code, g.code); assert.deepStrictEqual(o.valueQuantity, g.valueQuantity); assert.strictEqual(o.effectiveDateTime, g.effectiveDateTime); assert.strictEqual(o.subject.reference, 'urn:uuid:' + b.patient); assert.strictEqual(o.encounter.reference, 'urn:uuid:' + b.encounter);
      assert.ok(!('interpretation' in o) && !('referenceRange' in o), 'nothing invented'); });
    ops.bundles.forEach(b => { assert.deepStrictEqual(check(b.bundle), [], b.encounter); const c = b.bundle.entry[0].resource, n = b.bundle.entry.filter(e => e.resource.resourceType === 'Observation').length, sc = (c.section || []).find(x => x.title === 'Vital Signs');
      assert.strictEqual(sc ? sc.entry.length : 0, n, 'the Vital Signs section lists exactly its Observations'); });
    assert.strictEqual(JSON.stringify(ops), JSON.stringify(opConsultationsFrom(gen, { seed: 7 })), 'same seed, same output');
    const P = id => ({ resourceType: 'Patient', id, gender: 'male', birthDate: '1980-01-01' }), E = (id, pat, start) => ({ resourceType: 'Encounter', id, class: { code: 'AMB' }, subject: { reference: 'Patient/' + pat }, period: { start, end: start } });
    const V = (id, pat, at) => ({ resourceType: 'Observation', id, status: 'final', category: [{ coding: [{ code: 'vital-signs' }] }], code: { coding: [{ system: 'http://loinc.org', code: '8867-4' }] }, subject: { reference: 'Patient/' + pat }, valueQuantity: { value: 70, unit: '/min' }, effectiveDateTime: at });
    const hb = { entry: [P('a'), E('e1', 'a', '2020-01-01T08:00:00Z'), E('e2', 'a', '2020-01-01T12:00:00Z'), E('e3', 'a', '2020-03-01T08:00:00Z'), V('v1', 'a', '2020-01-01T13:00:00Z'), V('v2', 'a', '2020-01-01T07:00:00Z'), V('v3', 'a', '2020-02-01T08:00:00Z'), V('v4', 'a', '2019-01-01T08:00:00Z'), V('v5', 'a', '2021-01-01T08:00:00Z'), V('v6', 'a', 'bad'), P('b'), V('v7', 'b', '2020-01-01T08:00:00Z'), V('v8', 'zz', '2020-01-01T08:00:00Z')].map(resource => ({ resource })) };
    const r = opConsultationsFrom(hb, { seed: 1 }), where = id => (r.bundles.find(b => b.bundle.entry.some(x => x.resource.id === id)) || {}).encounter;
    assert.strictEqual(where('v1'), 'e2', 'same day: latest visit at or before'); assert.strictEqual(where('v2'), 'e1', 'same day, all visits later: first of that day'); assert.strictEqual(where('v3'), 'e2', 'no visit that day: nearest earlier');
    assert.strictEqual(where('v4'), 'e1', 'before the first visit: first visit'); assert.strictEqual(where('v5'), 'e3', 'after the last visit: last visit'); assert.strictEqual(where('v6'), undefined); assert.strictEqual(where('v7'), undefined);
    assert.strictEqual(r.summary.vitals, 5); assert.strictEqual(r.summary.unplacedVitals, 3, 'bad date, patient with no visit and unknown patient are counted, not hidden');
    const en = generateBundle({ count: 60, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true }).bundle, er = opConsultationsFrom(en, { seed: 7 }); assert.strictEqual(er.summary.vitals + er.summary.unplacedVitals, en.entry.filter(e => isVital(e.resource)).length, 'enriched data too'); }
  // 0b.2g
  { const ops = opConsultationsFrom(gen, { seed: 7 }, got), ps = gen.entry.map(e => e.resource).filter(x => x.resourceType === 'Procedure'), gp = new Map(ps.map(x => [x.id, x]));
    const out = ops.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Procedure').map(e => ({ o: e.resource, b })));
    assert.ok(ps.length > 10, 'test data has procedures'); assert.strictEqual(out.length + ops.summary.unplacedProcedures + ops.summary.proceduresInStays, ps.length, 'every procedure placed, in a stay or counted'); assert.strictEqual(ops.summary.procedures, out.length); assert.strictEqual(new Set(out.map(x => x.o.id)).size, out.length, 'none doubled');
    out.forEach(({ o, b }) => { const g = gp.get(o.id); assert.deepStrictEqual(o.code, g.code); assert.strictEqual(o.performedDateTime, g.performedDateTime); assert.strictEqual(o.subject.reference, 'urn:uuid:' + b.patient); assert.strictEqual(o.encounter.reference, 'urn:uuid:' + b.encounter); });
    ops.bundles.forEach(b => { assert.deepStrictEqual(check(b.bundle), [], b.encounter); const c = b.bundle.entry[0].resource, n = b.bundle.entry.filter(e => e.resource.resourceType === 'Procedure').length, sc = (c.section || []).find(x => x.title === 'Procedures');
      assert.strictEqual(sc ? sc.entry.length : 0, n, 'the Procedures section lists exactly its Procedures'); });
    const P = id => ({ resourceType: 'Patient', id, gender: 'male', birthDate: '1980-01-01' }), E = (id, pat, start) => ({ resourceType: 'Encounter', id, class: { code: 'AMB' }, subject: { reference: 'Patient/' + pat }, period: { start, end: start } });
    const X = (id, pat, at) => ({ resourceType: 'Procedure', id, status: 'completed', code: { coding: [{ system: 's', code: id }] }, subject: { reference: 'Patient/' + pat }, ...(at ? { performedDateTime: at } : {}) });
    const hb = { entry: [P('a'), E('e1', 'a', '2020-01-01T08:00:00Z'), E('e2', 'a', '2020-03-01T08:00:00Z'), X('x1', 'a', '2020-01-01T09:00:00Z'), X('x2', 'a', '2020-02-01T08:00:00Z'), X('x3', 'a', '2019-01-01T08:00:00Z'), X('x4', 'a', '2021-01-01T08:00:00Z'), X('x5', 'a'), P('b'), X('x6', 'b', '2020-01-01T08:00:00Z'), X('x7', 'zz', '2020-01-01T08:00:00Z')].map(resource => ({ resource })) };
    const r = opConsultationsFrom(hb, { seed: 1 }), where = id => (r.bundles.find(b => b.bundle.entry.some(x => x.resource.id === id)) || {}).encounter;
    assert.strictEqual(where('x1'), 'e1', 'same day'); assert.strictEqual(where('x2'), 'e1', 'no visit that day: nearest earlier'); assert.strictEqual(where('x3'), 'e1', 'before the first visit: first visit'); assert.strictEqual(where('x4'), 'e2', 'after the last visit: last visit');
    assert.strictEqual(r.summary.procedures, 4); assert.strictEqual(r.summary.unplacedProcedures, 3, 'no date, patient with no visit and unknown patient are counted, not hidden'); }
  // 0b.3a
  { const ds = dischargeSummariesFrom(gen, { seed: 7 }, got), ops = opConsultationsFrom(gen, { seed: 7 }, got), R = gen.entry.map(e => e.resource), imp = R.filter(x => x.resourceType === 'Encounter' && x.class.code === 'IMP'), ps = R.filter(x => x.resourceType === 'Procedure');
    assert.ok(imp.length > 3, 'test data has admissions'); assert.strictEqual(ds.bundles.length, imp.length, 'one DischargeSummary per admission'); assert.strictEqual(ds.summary.unplacedAdmissions, 0);
    ds.bundles.forEach(b => { assert.deepStrictEqual(check(b.bundle), [], b.encounter); const g = imp.find(x => x.id === b.encounter), E = b.bundle.entry.find(e => e.resource.resourceType === 'Encounter').resource;
      assert.strictEqual(E.class.code, 'IMP'); assert.deepStrictEqual(E.period, g.period); assert.deepStrictEqual(E.reasonCode, g.reasonCode); assert.strictEqual(E.subject.reference, 'urn:uuid:' + b.patient); assert.strictEqual(b.bundle.entry[0].resource.resourceType, 'Composition');
      b.bundle.entry.filter(e => e.resource.resourceType === 'Procedure').forEach(e => { const at = Date.parse(e.resource.performedDateTime); assert.ok(Date.parse(g.period.start) <= at && at <= Date.parse(g.period.end), 'a procedure in a summary was performed inside the stay'); assert.strictEqual(e.resource.encounter.reference, 'urn:uuid:' + g.id); }); });
    const inDs = ds.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Procedure').map(e => e.resource.id)), inOp = ops.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Procedure').map(e => e.resource.id));
    assert.strictEqual(ds.summary.procedures, inDs.length); assert.strictEqual(ops.summary.proceduresInStays, inDs.length, 'the two converters agree on which procedures sit in a stay'); assert.strictEqual(inDs.length + inOp.length + ops.summary.unplacedProcedures, ps.length, 'every procedure once, in total');
    assert.strictEqual(new Set([...inDs, ...inOp]).size, inDs.length + inOp.length, 'none doubled across the two document types');
    assert.strictEqual(new Set(ds.bundles.map(b => b.bundle.id)).size, ds.bundles.length, 'bundle ids unique'); assert.strictEqual(JSON.stringify(ds), JSON.stringify(dischargeSummariesFrom(gen, { seed: 7 })), 'same seed, same output');
    const P = id => ({ resourceType: 'Patient', id, gender: 'male', birthDate: '1980-01-01' }), I = (id, pat, a, b) => ({ resourceType: 'Encounter', id, class: { code: 'IMP' }, subject: { reference: 'Patient/' + pat }, ...(a ? { period: { start: a, ...(b ? { end: b } : {}) } } : {}) });
    const X = (id, pat, at) => ({ resourceType: 'Procedure', id, status: 'completed', code: { coding: [{ system: 's', code: id }] }, subject: { reference: 'Patient/' + pat }, performedDateTime: at });
    const A = (id, pat, start) => ({ resourceType: 'Encounter', id, class: { code: 'AMB' }, subject: { reference: 'Patient/' + pat }, period: { start, end: start } });
    const hb = { entry: [P('a'), I('i1', 'a', '2020-01-10T00:00:00Z', '2020-01-20T00:00:00Z'), I('i2', 'a', '2020-01-15T00:00:00Z', '2020-01-25T00:00:00Z'), A('e1', 'a', '2020-01-01T00:00:00Z'), X('x1', 'a', '2020-01-12T00:00:00Z'), X('x2', 'a', '2020-01-17T00:00:00Z'), X('x3', 'a', '2020-01-20T00:00:00Z'), X('x4', 'a', '2020-01-22T00:00:00Z'), X('x5', 'a', '2020-01-10T00:00:00Z'), X('x6', 'a', '2020-01-26T00:00:00Z'),
      P('b'), I('i3', 'b', '2021-01-01T00:00:00Z'), I('i4', 'zz', '2021-01-01T00:00:00Z', '2021-01-02T00:00:00Z'), I('i5', 'b')].map(resource => ({ resource })) };
    const d = dischargeSummariesFrom(hb, { seed: 1 }), o = opConsultationsFrom(hb, { seed: 1 }), inD = id => (d.bundles.find(b => b.bundle.entry.some(e => e.resource.id === id)) || {}).encounter, inO = id => (o.bundles.find(b => b.bundle.entry.some(e => e.resource.id === id)) || {}).encounter;
    assert.strictEqual(inD('x1'), 'i1', 'inside a stay'); assert.strictEqual(inD('x2'), 'i1', 'overlapping stays: the earliest'); assert.strictEqual(inD('x3'), 'i1', 'on the last moment of the stay'); assert.strictEqual(inD('x5'), 'i1', 'on the first moment of the stay'); assert.strictEqual(inD('x4'), 'i2', 'inside the later stay only');
    assert.strictEqual(inO('x1'), undefined, 'a procedure in a stay is not also in a visit'); assert.strictEqual(inO('x6'), 'e1', 'a procedure after every stay follows the visit rule'); assert.strictEqual(inD('x6'), undefined); assert.strictEqual(o.summary.proceduresInStays, 5);
    assert.strictEqual(d.summary.dischargeSummaries, 3, 'an admission with nothing else still gets its summary'); assert.strictEqual(d.summary.unplacedAdmissions, 2, 'unknown patient and no start are counted'); { const b3 = d.bundles.find(b => b.encounter === 'i3'); assert.ok(b3 && !b3.bundle.entry.some(e => e.resource.resourceType === 'Procedure') && !('section' in b3.bundle.entry[0].resource), 'an admission with nothing else: the Encounter only, no section'); }
    const en = generateBundle({ count: 60, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true }).bundle; assert.strictEqual(dischargeSummariesFrom(en, { seed: 7 }).bundles.length, en.entry.filter(e => e.resource.resourceType === 'Encounter' && e.resource.class.code === 'IMP').length, 'enriched data too');
    assert.deepStrictEqual(dischargeSummariesFrom({}).bundles, [], 'empty input'); }
  // 0b.3c
  { const full = generateBundle({ count: 60, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true, disease: true }).bundle, R = full.entry.map(e => e.resource), icu = R.filter(x => x.resourceType === 'Encounter' && x.class.code === 'ACUTE'), ds = dischargeSummariesFrom(full, { seed: 7 });
    assert.ok(icu.length > 3, 'test data has ICU stays'); assert.strictEqual(ds.summary.icuStays, icu.length, 'every ICU stay is inside a summary'); assert.strictEqual(ds.summary.unplacedIcuStays, 0);
    const out = ds.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Encounter' && e.resource.class.code === 'ACUTE').map(e => ({ o: e.resource, b })));
    assert.deepStrictEqual(out.map(x => x.o.id).sort(), icu.map(x => x.id).sort(), 'none lost, none doubled');
    out.forEach(({ o, b }) => { const g = icu.find(x => x.id === o.id); assert.deepStrictEqual(o.period, g.period); assert.deepStrictEqual(o.type, g.type); assert.strictEqual(o.partOf.reference, 'urn:uuid:' + b.encounter, 'inside the summary of its own admission'); assert.strictEqual(g.partOf.reference, 'Encounter/' + b.encounter); assert.deepStrictEqual(check(b.bundle), [], b.encounter); });
    const orphan = { entry: [{ resource: { resourceType: 'Patient', id: 'a', gender: 'male', birthDate: '1980-01-01' } }, { resource: { resourceType: 'Encounter', id: 'i1', class: { code: 'IMP' }, subject: { reference: 'Patient/a' }, period: { start: '2020-01-01T00:00:00Z', end: '2020-01-05T00:00:00Z' } } },
      { resource: { resourceType: 'Encounter', id: 'u1', class: { code: 'ACUTE' }, subject: { reference: 'Patient/a' }, partOf: { reference: 'Encounter/i1' }, period: { start: '2020-01-02T00:00:00Z', end: '2020-01-03T00:00:00Z' } } },
      { resource: { resourceType: 'Encounter', id: 'u2', class: { code: 'ACUTE' }, subject: { reference: 'Patient/a' }, partOf: { reference: 'Encounter/nope' }, period: { start: '2020-01-02T00:00:00Z' } } },
      { resource: { resourceType: 'Encounter', id: 'u3', class: { code: 'ACUTE' }, subject: { reference: 'Patient/a' }, period: { start: '2020-01-02T00:00:00Z' } } }] };
    const o = dischargeSummariesFrom(orphan, { seed: 1 }); assert.strictEqual(o.summary.icuStays, 1); assert.strictEqual(o.summary.unplacedIcuStays, 2, 'an ICU stay with no placed admission is counted, not hidden'); }
  // 0b.3d: messy data never fails a converter; every resource is placed or counted (nothing dropped silently)
  { const mess = generateBundle({ count: 120, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true, messy: true }).bundle, R = mess.entry.map(e => e.resource), A = actorsFrom(mess, { seed: 7 });
    const ops = opConsultationsFrom(mess, { seed: 7 }, A), rx = prescriptionsFrom(mess, { seed: 7 }, A), dr = diagnosticReportsFrom(mess, { seed: 7 }, A), im = immunizationRecordsFrom(mess, { seed: 7 }, A), ds = dischargeSummariesFrom(mess, { seed: 7 }, A);
    assert.ok(R.some(x => /-dup$/.test(x.id)), 'messy data has duplicates'); assert.ok(ops.summary.unplacedVitals + rx.summary.unplacedMedications + dr.summary.unplacedLabs > 0, 'messy data has resources without a usable date');
    assert.strictEqual(rx.summary.medications + rx.summary.unplacedMedications, R.filter(x => x.resourceType === 'MedicationStatement').length, 'medications: placed plus counted');
    assert.strictEqual(dr.summary.labs + dr.summary.unplacedLabs, R.filter(isLab).length, 'labs: placed plus counted'); assert.strictEqual(ops.summary.vitals + ops.summary.unplacedVitals, R.filter(isVital).length, 'vitals: placed plus counted');
    assert.strictEqual(im.summary.vaccines + im.summary.unplacedVaccines, R.filter(x => x.resourceType === 'Immunization').length); assert.strictEqual(ops.summary.conditions + ops.summary.unplacedConditions, R.filter(x => x.resourceType === 'Condition').length, 'conditions: placed plus counted');
    assert.strictEqual(ops.summary.procedures + ds.summary.procedures + ops.summary.unplacedProcedures, R.filter(x => x.resourceType === 'Procedure').length, 'procedures: placed plus counted');
    const ids = ops.bundles.concat(rx.bundles, dr.bundles, im.bundles, ds.bundles).flatMap(b => { assert.deepStrictEqual(check(b.bundle), [], b.hiType); return b.bundle.entry.map(e => e.resource); }).filter(x => ['Condition', 'Observation', 'Procedure', 'MedicationRequest', 'Immunization'].includes(x.resourceType)).map(x => x.id); assert.strictEqual(new Set(ids).size, ids.length, 'a duplicate keeps its own id: no id twice');
    const f = generateBundle({ count: 120, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true, messy: true, format: 'abdm' }); assert.strictEqual(f.summary.messy.allBalanced, true); assert.deepStrictEqual(f.summary.optionsApplied.messy, true);
    assert.strictEqual(JSON.stringify(f.summary.messy.applied), JSON.stringify(generateBundle({ count: 120, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true, messy: true }).summary.messy), 'same corruption as the default messy run of the same seed');
    assert.ok(!('messy' in generateBundle({ count: 30, seed: 7, endDate: '2026-06-01', format: 'abdm' }).summary), 'no messy block without the option'); assert.ok(!('messy' in generateBundle({ count: 30, seed: 7, endDate: '2026-06-01', format: 'abdm', messy: 'false' }).summary), 'off values are not passed');
    const P = (id, g) => ({ resourceType: 'Patient', id, ...(g ? { gender: g } : {}) }), X = (id, pat, at) => ({ resourceType: 'Procedure', id, status: 'completed', code: { coding: [{ system: 's', code: id }] }, subject: { reference: 'Patient/' + pat }, ...(at ? { performedDateTime: at } : {}) });
    const hb = { entry: [P('a'), P('b', 'unknown'), { resourceType: 'Encounter', id: 'i1', class: { code: 'IMP' }, subject: { reference: 'Patient/zz' }, period: { start: '2020-01-01T00:00:00Z' } }, { resourceType: 'Encounter', id: 'i2', class: { code: 'IMP' }, subject: { reference: 'Patient/a' } }, X('x1', 'a', 'not a date'), X('x2', 'a')].map(resource => ({ resource })) };
    const h = { o: opConsultationsFrom(hb, { seed: 1 }), d: dischargeSummariesFrom(hb, { seed: 1 }) }; assert.strictEqual(h.d.summary.unplacedAdmissions, 2, 'unknown patient and no period are counted'); assert.strictEqual(h.o.summary.unplacedProcedures, 2, 'a bad or missing date is counted'); assert.strictEqual(actorsFrom(hb, { seed: 1 }).patients.length, 2, 'a patient with no or unknown gender still gets an ABDM Patient'); }
  // 0b.3e: uncoded data (codes stripped, text kept) converts without error; stripped codes stay stripped and the text is kept
  for (const mode of ['partial', 'all', 'dx_only']) { const o = { count: 120, seed: 7, endDate: '2026-06-01' }, un = generateBundle({ ...o, uncoded: mode }).bundle, A = actorsFrom(un, { seed: 7 }), R = un.entry.map(e => e.resource);
    const docs = [...opConsultationsFrom(un, { seed: 7 }, A).bundles, ...prescriptionsFrom(un, { seed: 7 }, A).bundles, ...diagnosticReportsFrom(un, { seed: 7 }, A).bundles, ...immunizationRecordsFrom(un, { seed: 7 }, A).bundles, ...dischargeSummariesFrom(un, { seed: 7 }, A).bundles];
    docs.forEach(b => assert.deepStrictEqual(check(b.bundle), [], mode + ' ' + b.hiType)); const out = docs.flatMap(b => b.bundle.entry.map(e => e.resource)), txt = c => c && !(c.coding && c.coding.length);
    const cond = out.filter(x => x.resourceType === 'Condition'), srcCond = R.filter(x => x.resourceType === 'Condition'); assert.strictEqual(cond.filter(x => txt(x.code)).length, srcCond.filter(x => txt(x.code)).length, mode + ': text-only diagnoses stay text-only'); cond.filter(x => txt(x.code)).forEach(x => assert.ok(x.code.text, 'the free text is kept'));
    const meds = out.filter(x => x.resourceType === 'Medication'), srcMed = R.filter(x => x.resourceType === 'MedicationStatement'); assert.strictEqual(meds.filter(x => txt(x.code)).length, srcMed.filter(x => txt(x.medicationCodeableConcept)).length, mode + ': text-only medications stay text-only');
    if (mode === 'all') { assert.ok(cond.length > 5 && cond.every(x => txt(x.code)), 'all: every diagnosis is text only'); assert.ok(meds.length > 5 && meds.every(x => txt(x.code))); }
    if (mode === 'dx_only') { assert.ok(cond.every(x => !txt(x.code)), 'dx_only: diagnoses keep their codes'); assert.ok(meds.every(x => txt(x.code)), 'dx_only: medications lose theirs'); }
    const f = generateBundle({ ...o, uncoded: mode, format: 'abdm' }); assert.strictEqual(f.summary.uncoded.allBalanced, true, mode); assert.strictEqual(f.summary.optionsApplied.uncoded, mode); assert.strictEqual(JSON.stringify(f.summary.uncoded.applied), JSON.stringify(generateBundle({ ...o, uncoded: mode }).summary.uncoded), 'same counts as the default uncoded run');
    assert.strictEqual(f.summary.medications, generateBundle({ ...o, format: 'abdm' }).summary.medications, 'counts equal the run without the option'); }
  assert.ok(!('uncoded' in generateBundle({ count: 30, seed: 7, endDate: '2026-06-01', format: 'abdm', uncoded: 'none' }).summary), 'none is not passed');
  { const textOnly = { resourceType: 'Bundle', type: 'document', entry: [{ fullUrl: 'urn:uuid:c', resource: { resourceType: 'Composition', id: 'c' } }, { fullUrl: 'urn:uuid:d', resource: { resourceType: 'Condition', id: 'd', code: { text: 'sugar diabetes' } } }] }; assert.deepStrictEqual(check(textOnly), [], 'check() accepts a text-only code'); }
  // 0b.3f: insurance has no ABDM document type: Coverage and ExplanationOfBenefit are listed in notConverted with the default run's counts; nothing clinical changes
  { const o = { count: 120, seed: 7, endDate: '2026-06-01' }, d = generateBundle({ ...o, insurance: true }), f = generateBundle({ ...o, format: 'abdm', insurance: true }), n = generateBundle({ ...o, format: 'abdm' });
    assert.ok(d.summary.insurance.coverages > 0 && d.summary.insurance.claims > 0, 'test data has insurance'); assert.strictEqual(f.summary.notConverted.Coverage, d.summary.insurance.coverages); assert.strictEqual(f.summary.notConverted.ExplanationOfBenefit, d.summary.insurance.claims);
    assert.strictEqual(f.summary.optionsApplied.insurance, true); assert.ok(!('Coverage' in n.summary.notConverted) && !('ExplanationOfBenefit' in n.summary.notConverted), 'not listed without the option');
    for (const k of ['patients', 'opConsultations', 'prescriptions', 'diagnosticReports', 'immunizationRecords', 'dischargeSummaries', 'medications', 'labs', 'vaccines', 'vitals', 'procedures', 'admissions', 'conditions']) assert.strictEqual(f.summary[k], n.summary[k], k + ' unchanged by insurance');
    assert.strictEqual(f.abdm.bundles.length, n.abdm.bundles.length, 'no document made from insurance'); f.abdm.bundles.forEach(b => assert.deepStrictEqual(check(b.bundle), [])); assert.ok(f.abdm.bundles.every(b => !b.bundle.entry.some(e => ['Coverage', 'ExplanationOfBenefit', 'Claim', 'Invoice'].includes(e.resource.resourceType))), 'no insurance resource inside a document');
    for (const v of [false, 'false', 'no', '0', undefined]) assert.ok(!('Coverage' in generateBundle({ count: 30, seed: 7, endDate: '2026-06-01', format: 'abdm', insurance: v }).summary.notConverted), 'off values are not passed'); }
  // 0b.3g: the cap is 1000 patients; above it the run converts and counts everything but returns no documents
  { const { MAX_PATIENTS } = require('./synthetic-abdm'); assert.strictEqual(MAX_PATIENTS, 1000, 'the cap is 1000'); const o = { seed: 7, endDate: '2026-06-01', format: 'abdm' };
    const at = generateBundle({ ...o, count: MAX_PATIENTS }), over = generateBundle({ ...o, count: MAX_PATIENTS + 1 });
    assert.strictEqual(at.summary.requestedPatients, 1000); assert.ok(at.summary.patients > 900, 'a run at the cap is not cut to 200'); assert.strictEqual(at.summary.documentsReturned, true); assert.strictEqual(at.abdm.bundles.length, at.summary.bundles, 'at the cap the documents are returned');
    assert.strictEqual(over.summary.documentsReturned, false); assert.deepStrictEqual(over.abdm.bundles, [], 'above the cap no documents are returned'); assert.strictEqual(over.abdm.summary.bundlesOmitted, over.summary.bundles, 'the omitted documents are counted, not hidden');
    assert.ok(over.summary.patients > at.summary.patients - 5 && over.summary.bundles > 0 && over.summary.medications > 0, 'above the cap the counts are still full'); assert.strictEqual(over.summary.documentCap, 1000); assert.ok(JSON.stringify(over).length < 100000, 'the response is the summary only');
    const small = generateBundle({ ...o, count: 50 }); assert.strictEqual(small.summary.documentsReturned, true); assert.strictEqual(small.abdm.bundles.length, small.summary.bundles); }
  // 0b.2a
  { const rx = prescriptionsFrom(gen, { seed: 7 }, got), ms = gen.entry.map(e => e.resource).filter(x => x.resourceType === 'MedicationStatement');
    const reqs = rx.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'MedicationRequest').map(e => e.resource));
    assert.ok(ms.length > 50, 'test data has medications'); assert.strictEqual(reqs.length, ms.length, 'one MedicationRequest per MedicationStatement'); assert.strictEqual(rx.summary.medications, ms.length); assert.strictEqual(rx.summary.unplacedMedications, 0);
    assert.deepStrictEqual(reqs.map(r => r.id).sort(), ms.map(m => m.id).sort(), 'none lost, none doubled');
    rx.bundles.forEach(b => { assert.deepStrictEqual(check(b.bundle), [], b.day); assert.strictEqual(b.bundle.entry[0].resource.resourceType, 'Composition');
      b.bundle.entry.filter(e => e.resource.resourceType === 'MedicationRequest').forEach(e => { const m = ms.find(x => x.id === e.resource.id), med = b.bundle.entry.find(x => x.resource.id === 'medication-' + m.id).resource;
        assert.deepStrictEqual(med.code, m.medicationCodeableConcept, 'coding kept as generated'); assert.strictEqual(e.resource.authoredOn, m.effectiveDateTime); assert.strictEqual(e.resource.authoredOn.slice(0, 10), b.day); assert.strictEqual(e.resource.subject.reference, 'urn:uuid:' + b.patient); }); });
    assert.strictEqual(new Set(rx.bundles.map(b => b.patient + '|' + b.day)).size, rx.bundles.length, 'one document per patient per day'); assert.strictEqual(new Set(rx.bundles.map(b => b.bundle.id)).size, rx.bundles.length, 'bundle ids unique');
    assert.strictEqual(JSON.stringify(rx), JSON.stringify(prescriptionsFrom(gen, { seed: 7 })), 'same seed, same output');
    const M = (id, pat, at) => ({ resourceType: 'MedicationStatement', id, status: 'active', medicationCodeableConcept: { coding: [{ system: 'r', code: id }] }, subject: { reference: 'Patient/' + pat }, ...(at ? { effectiveDateTime: at } : {}) });
    const hb = { entry: [{ resourceType: 'Patient', id: 'a', gender: 'male', birthDate: '1980-01-01' }, M('m1', 'a', '2020-01-01T08:00:00Z'), M('m2', 'a', '2020-01-01T20:00:00Z'), M('m3', 'a', '2020-01-02T01:00:00Z'), M('m4', 'a'), M('m5', 'zz', '2020-01-01T08:00:00Z')].map(resource => ({ resource })) };
    const r = prescriptionsFrom(hb, { seed: 1 }); assert.strictEqual(r.bundles.length, 2, 'two days, two documents'); assert.deepStrictEqual(r.bundles.map(b => b.bundle.entry.filter(e => e.resource.resourceType === 'MedicationRequest').length), [2, 1]); assert.strictEqual(r.summary.unplacedMedications, 2, 'no date or unknown patient is counted, not hidden');
    const en = generateBundle({ count: 60, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true }).bundle; assert.strictEqual(prescriptionsFrom(en, { seed: 7 }).summary.medications, en.entry.filter(e => e.resource.resourceType === 'MedicationStatement').length, 'enriched data too');
    assert.deepStrictEqual(prescriptionsFrom({}).bundles, [], 'empty input'); }
  // 0b.2b
  { const dr = diagnosticReportsFrom(gen, { seed: 7 }, got), labs = gen.entry.map(e => e.resource).filter(isLab), gl = new Map(labs.map(x => [x.id, x]));
    const out = dr.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Observation').map(e => ({ o: e.resource, b })));
    assert.ok(labs.length > 20, 'test data has labs'); assert.strictEqual(out.length, labs.length, 'one Observation per lab'); assert.strictEqual(dr.summary.labs, labs.length); assert.strictEqual(dr.summary.unplacedLabs, 0);
    assert.deepStrictEqual(out.map(x => x.o.id).sort(), labs.map(x => x.id).sort(), 'none lost, none doubled');
    out.forEach(({ o, b }) => { const g = gl.get(o.id); assert.deepStrictEqual(o.code, g.code); assert.deepStrictEqual(o.valueQuantity, g.valueQuantity); assert.strictEqual(o.effectiveDateTime, g.effectiveDateTime); assert.strictEqual(o.effectiveDateTime.slice(0, 10), b.day); assert.strictEqual(o.subject.reference, 'urn:uuid:' + b.patient); assert.ok(!('interpretation' in o) && !('referenceRange' in o), 'nothing invented'); });
    dr.bundles.forEach(b => { assert.deepStrictEqual(check(b.bundle), [], b.day); const rep = b.bundle.entry.find(e => e.resource.resourceType === 'DiagnosticReport').resource, obsIds = b.bundle.entry.filter(e => e.resource.resourceType === 'Observation').map(e => 'urn:uuid:' + e.resource.id);
      assert.deepStrictEqual(rep.result.map(r => r.reference), obsIds, 'the report lists exactly its Observations'); assert.strictEqual(b.bundle.entry[0].resource.resourceType, 'Composition'); });
    assert.strictEqual(new Set(dr.bundles.map(b => b.patient + '|' + b.day)).size, dr.bundles.length, 'one document per patient per day'); assert.strictEqual(new Set(dr.bundles.map(b => b.bundle.id)).size, dr.bundles.length, 'bundle ids unique');
    assert.strictEqual(JSON.stringify(dr), JSON.stringify(diagnosticReportsFrom(gen, { seed: 7 })), 'same seed, same output');
    const L = (id, pat, at, cat = 'laboratory') => ({ resourceType: 'Observation', id, status: 'final', category: [{ coding: [{ code: cat }] }], code: { coding: [{ system: 'http://loinc.org', code: id }] }, subject: { reference: 'Patient/' + pat }, valueQuantity: { value: 1, unit: 'u' }, ...(at ? { effectiveDateTime: at } : {}) });
    const hb = { entry: [{ resourceType: 'Patient', id: 'a', gender: 'male', birthDate: '1980-01-01' }, L('l1', 'a', '2020-01-01T08:00:00Z'), L('l2', 'a', '2020-01-01T20:00:00Z'), L('l3', 'a', '2020-01-02T01:00:00Z'), L('l4', 'a'), L('l5', 'zz', '2020-01-01T08:00:00Z'), L('v1', 'a', '2020-01-01T08:00:00Z', 'vital-signs')].map(resource => ({ resource })) };
    const r = diagnosticReportsFrom(hb, { seed: 1 }); assert.strictEqual(r.bundles.length, 2); assert.deepStrictEqual(r.bundles.map(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Observation').length), [2, 1], 'vitals are not labs'); assert.strictEqual(r.summary.unplacedLabs, 2);
    const en = generateBundle({ count: 60, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true }).bundle; assert.strictEqual(diagnosticReportsFrom(en, { seed: 7 }).summary.labs, en.entry.filter(e => isLab(e.resource)).length, 'enriched data too');
    assert.deepStrictEqual(diagnosticReportsFrom({}).bundles, [], 'empty input'); }
  // 0b.2c
  { const ir = immunizationRecordsFrom(gen, { seed: 7 }, got), vx = gen.entry.map(e => e.resource).filter(x => x.resourceType === 'Immunization'), gv = new Map(vx.map(x => [x.id, x]));
    const out = ir.bundles.flatMap(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Immunization').map(e => ({ o: e.resource, b })));
    assert.ok(vx.length > 20, 'test data has vaccines'); assert.strictEqual(out.length, vx.length, 'one Immunization per generated Immunization'); assert.strictEqual(ir.summary.vaccines, vx.length); assert.strictEqual(ir.summary.unplacedVaccines, 0);
    assert.deepStrictEqual(out.map(x => x.o.id).sort(), vx.map(x => x.id).sort(), 'none lost, none doubled');
    out.forEach(({ o, b }) => { const g = gv.get(o.id); assert.deepStrictEqual(o.vaccineCode, g.vaccineCode, 'CVX kept as generated'); assert.strictEqual(o.occurrenceDateTime, g.occurrenceDateTime); assert.strictEqual(o.occurrenceDateTime.slice(0, 10), b.day); assert.strictEqual(o.patient.reference, 'urn:uuid:' + b.patient);
      assert.deepStrictEqual(o.protocolApplied, g.protocolApplied); assert.ok(!('lotNumber' in o) && !('site' in o) && !('route' in o), 'nothing invented'); });
    ir.bundles.forEach(b => { assert.deepStrictEqual(check(b.bundle), [], b.day); assert.strictEqual(b.bundle.entry[0].resource.resourceType, 'Composition'); });
    assert.strictEqual(new Set(ir.bundles.map(b => b.patient + '|' + b.day)).size, ir.bundles.length, 'one document per patient per day'); assert.strictEqual(new Set(ir.bundles.map(b => b.bundle.id)).size, ir.bundles.length, 'bundle ids unique');
    assert.strictEqual(JSON.stringify(ir), JSON.stringify(immunizationRecordsFrom(gen, { seed: 7 })), 'same seed, same output');
    const I = (id, pat, at) => ({ resourceType: 'Immunization', id, status: 'completed', vaccineCode: { coding: [{ system: 'cvx', code: id }] }, patient: { reference: 'Patient/' + pat }, ...(at ? { occurrenceDateTime: at } : {}) });
    const hb = { entry: [{ resourceType: 'Patient', id: 'a', gender: 'male', birthDate: '1980-01-01' }, I('i1', 'a', '2020-01-01T08:00:00Z'), I('i2', 'a', '2020-01-01T20:00:00Z'), I('i3', 'a', '2020-01-02T01:00:00Z'), I('i4', 'a'), I('i5', 'zz', '2020-01-01T08:00:00Z')].map(resource => ({ resource })) };
    const r = immunizationRecordsFrom(hb, { seed: 1 }); assert.strictEqual(r.bundles.length, 2); assert.deepStrictEqual(r.bundles.map(b => b.bundle.entry.filter(e => e.resource.resourceType === 'Immunization').length), [2, 1]); assert.strictEqual(r.summary.unplacedVaccines, 2, 'no date or unknown patient is counted, not hidden');
    const en = generateBundle({ count: 60, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true }).bundle; assert.strictEqual(immunizationRecordsFrom(en, { seed: 7 }).summary.vaccines, en.entry.filter(e => e.resource.resourceType === 'Immunization').length, 'enriched data too');
    assert.deepStrictEqual(immunizationRecordsFrom({}).bundles, [], 'empty input'); }
  console.log('synthetic-abdm-from selftest ok');
}
