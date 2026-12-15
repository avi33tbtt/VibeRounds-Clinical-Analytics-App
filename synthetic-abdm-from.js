'use strict';
// S34.16b (CIO row 0b.1a): ABDM people made from the generated patients of the default generator, not invented ones.
// This file only makes the shared actors: one ABDM Patient per generated Patient (same id, gender, birthDate, deceasedDateTime),
// plus one Practitioner and one Organization. Encounters, conditions and wiring come in rows 0b.1b to d.
// Names and fake identifiers come from their own seeded stream, so the generator's main random stream is never touched.
// PROTOTYPE. Synthetic data only. Not for clinical use. Fake ABHA numbers (prefix 00-). Not NRCES-validated, not ABDM-certified.
const { NRCES, cc, hashSeed, mulberry32 } = require('./synthetic-abdm');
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

module.exports = { actorsFrom };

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
  console.log('synthetic-abdm-from selftest ok');
}
