'use strict';
// S34.16b (CIO row 0b.1a): ABDM people made from the generated patients of the default generator, not invented ones.
// This file only makes the shared actors: one ABDM Patient per generated Patient (same id, gender, birthDate, deceasedDateTime),
// plus one Practitioner and one Organization (0b.1a). 0b.1b: one OPConsultation per generated AMB and EMER encounter (IMP waits for S34.16d).
// Conditions and wiring come in rows 0b.1c and d.
// Names and fake identifiers come from their own seeded stream, so the generator's main random stream is never touched.
// PROTOTYPE. Synthetic data only. Not for clinical use. Fake ABHA numbers (prefix 00-). Not NRCES-validated, not ABDM-certified.
const { NRCES, SCT, cc, coding, ref, sec, base, IST, check, hashSeed, mulberry32 } = require('./synthetic-abdm');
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

// 0b.1b: one OPConsultation document per generated outpatient (AMB) or emergency (EMER) encounter. The Encounter keeps the generated id, class, period and reason.
// Conditions are added in 0b.1c. `actors` can be passed in when already made.
function opConsultationsFrom(bundle, opts = {}, actors = actorsFrom(bundle, opts)) {
  const byId = new Map(actors.patients.map(p => [p.id, p])), bundles = [], n = { AMB: 0, EMER: 0 };
  for (const e of (bundle && bundle.entry) || []) {
    const g = e.resource;
    if (!g || g.resourceType !== 'Encounter' || !g.class || !['AMB', 'EMER'].includes(g.class.code)) continue;
    const patient = byId.get(String(g.subject && g.subject.reference).slice(8)); if (!patient) continue;
    const a = { id: p => (['patient', 'practitioner', 'organization'].includes(p) ? { patient: patient.id, practitioner: actors.practitioner.id, organization: actors.organization.id }[p] : `${p}-${g.id}`), patient, practitioner: actors.practitioner, organization: actors.organization };
    const enc = { resourceType: 'Encounter', id: g.id, status: 'finished', class: coding('http://terminology.hl7.org/CodeSystem/v3-ActCode', g.class.code, g.class.code === 'EMER' ? 'emergency' : 'ambulatory'),
      type: [g.class.code === 'EMER' ? cc(SCT, '4525004', 'Emergency department patient visit') : cc(SCT, '185349003', 'Encounter for check up')], subject: ref(patient.id), participant: [{ individual: ref(a.practitioner.id) }],
      period: g.period, ...(g.reasonCode ? { reasonCode: g.reasonCode } : {}), serviceProvider: ref(a.organization.id) };
    const comp = { resourceType: 'Composition', id: a.id('composition'), meta: { profile: [NRCES + 'OPConsultRecord'] }, status: 'final', type: cc(SCT, '371530004', 'Clinical consultation report'),
      subject: ref(patient.id), date: IST(Date.parse(g.period.start)), author: [ref(a.practitioner.id)], title: 'OP Consultation Record', custodian: ref(a.organization.id), encounter: ref(g.id) };
    bundles.push({ hiType: 'OPConsultation', patient: patient.id, encounter: g.id, bundle: base(a, Date.parse(g.period.start), comp, [enc]) }); n[g.class.code]++;
  }
  return { bundles, summary: { opConsultations: bundles.length, amb: n.AMB, emer: n.EMER } };
}

module.exports = { actorsFrom, opConsultationsFrom };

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
    assert.strictEqual(ops.bundles.length, enc.length, 'one OPConsultation per AMB and EMER encounter'); assert.strictEqual(ops.summary.amb + ops.summary.emer, enc.length); assert.ok(ops.summary.emer > 0 && ops.summary.amb > 0, 'both classes present');
    ops.bundles.forEach((b, i) => { assert.deepStrictEqual(check(b.bundle), [], b.encounter); const E = b.bundle.entry.find(x => x.resource.resourceType === 'Encounter').resource, g = enc[i];
      assert.strictEqual(E.id, g.id); assert.strictEqual(E.class.code, g.class.code); assert.deepStrictEqual(E.period, g.period); assert.deepStrictEqual(E.reasonCode, g.reasonCode); assert.strictEqual(E.subject.reference, 'urn:uuid:' + g.subject.reference.slice(8));
      assert.strictEqual(b.bundle.entry[1].resource.id, b.patient, 'the bundle carries its own patient'); assert.strictEqual(b.bundle.entry[0].resource.resourceType, 'Composition'); });
    assert.strictEqual(new Set(ops.bundles.map(b => b.bundle.id)).size, ops.bundles.length, 'bundle ids unique');
    assert.strictEqual(JSON.stringify(ops), JSON.stringify(opConsultationsFrom(gen, { seed: 7 })), 'same seed, same output');
    const inp = generateBundle({ count: 30, seed: 7, endDate: '2026-06-01', enrich: true, inpatient: true }).bundle, imp = inp.entry.filter(x => x.resource.resourceType === 'Encounter' && x.resource.class.code === 'IMP').length;
    assert.ok(imp > 0, 'inpatient test data has admissions'); assert.strictEqual(opConsultationsFrom(inp, { seed: 7 }).bundles.length, inp.entry.filter(x => x.resource.resourceType === 'Encounter' && ['AMB', 'EMER'].includes(x.resource.class.code)).length, 'IMP left out');
    assert.deepStrictEqual(opConsultationsFrom({}).bundles, [], 'empty input'); }
  console.log('synthetic-abdm-from selftest ok');
}
