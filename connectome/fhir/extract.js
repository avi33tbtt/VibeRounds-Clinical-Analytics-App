'use strict';
// FHIR R4 extraction (T-030). Pure, read-only, no dependencies. docs/FHIR-VERSIONS.md says what differs in R4B and R5.
//   extractBundle(bundle) -> { format, items, uncoded, skipped }
//     items    { type, id, concepts: ["system|code"], date, end, status, value, componentOf }; date or value is null when the Bundle has none
//     uncoded  { type, id }: no code from SNOMED CT, LOINC, ICD-10 or RxNorm (nothing is guessed from text)
//     skipped  { type, id, reason }: entered in error, refuted, not done, another patient, or a resource type that is not read
// One patient per Bundle. No names, identifiers or free text are copied out. Self-test:  node src/fhir/extract.js --selftest

const S = require('../connectome/schema');

const FORMAT = 'vcc-fhir/extract/1';
const SYSTEMS = new Set(Object.values(S.SYSTEMS));
const SPEC = {
  Condition: { code: 'code', dates: ['onsetDateTime', 'onsetPeriod', 'recordedDate'] },
  Observation: { code: 'code', dates: ['effectiveDateTime', 'effectiveInstant', 'effectivePeriod', 'issued'] },
  MedicationRequest: { code: 'medicationCodeableConcept', dates: ['authoredOn'] },
  MedicationStatement: { code: 'medicationCodeableConcept', dates: ['effectiveDateTime', 'effectivePeriod', 'dateAsserted'] },
  Procedure: { code: 'code', dates: ['performedDateTime', 'performedPeriod'] },
  Encounter: { dates: ['period'] }
};
const VOID = ['entered-in-error', 'cancelled', 'not-done', 'not-taken'];

function fail(code, message) { const e = new Error(message); e.code = code; throw e; }

function concepts(cc) {
  const out = ((cc && cc.coding) || []).filter(c => c && SYSTEMS.has(c.system) && typeof c.code === 'string' && /^[^\s|]+$/.test(c.code))
    .map(c => `${c.system}|${c.code}`);
  return [...new Set(out)].sort();
}
const firstCode = cc => ((cc && cc.coding && cc.coding[0]) || {}).code || null;

function dates(r, keys) {
  for (const k of keys) {
    const v = r[k];
    if (typeof v === 'string') return { date: v, end: null };
    if (v && (v.start || v.end)) return { date: v.start || null, end: v.end || null };
  }
  return { date: null, end: null };
}

// A comparator ("<5") stays with the number. Free text (valueString) is not read.
function value(x) {
  const q = x.valueQuantity;
  if (q && typeof q.value === 'number') return { number: q.value, comparator: q.comparator || null, unit: q.code || q.unit || null };
  const c = concepts(x.valueCodeableConcept);
  return c.length ? { concepts: c } : null;
}

function extractBundle(bundle) {
  if (!bundle || bundle.resourceType !== 'Bundle' || !(bundle.entry === undefined || Array.isArray(bundle.entry))) fail('not-a-bundle', 'Expected a FHIR Bundle');
  const entries = (bundle.entry || []).filter(e => e && e.resource);
  const patients = entries.filter(e => e.resource.resourceType === 'Patient');
  if (patients.length > 1) fail('many-patients', 'A Bundle must hold one patient only');
  const own = new Set();
  if (patients.length) { own.add(`Patient/${patients[0].resource.id}`); if (patients[0].fullUrl) own.add(patients[0].fullUrl); }

  const items = [], uncoded = [], skipped = [];
  for (const { resource: r } of entries) {
    const type = r.resourceType, id = r.id || null;
    if (type === 'Patient') continue;
    const skip = reason => skipped.push({ type, id, reason });
    const spec = SPEC[type];
    if (!spec) { skip('type-not-read'); continue; }
    const ref = (r.subject || {}).reference;
    // without a Patient entry the references must still all point to one patient
    if (ref && !own.size) own.add(ref);
    if (ref && !own.has(ref)) { skip('other-patient'); continue; }
    const verification = firstCode(r.verificationStatus);
    const status = type === 'Condition' ? firstCode(r.clinicalStatus) : r.status || null;
    if (VOID.includes(r.status) || verification === 'entered-in-error' || verification === 'refuted' || r.doNotPerform === true) { skip('not-a-fact'); continue; }

    const when = dates(r, spec.dates);
    const add = (codes, val, componentOf) => items.push({ type, id, concepts: codes, ...when, status, value: val, componentOf });
    if (!spec.code) { add([], null, null); continue; }
    const codes = concepts(r[spec.code]);
    if (!codes.length) { uncoded.push({ type, id }); continue; }
    add(codes, type === 'Observation' ? value(r) : null, null);
    for (const part of (type === 'Observation' && r.component) || []) {
      const partCodes = concepts(part.code);
      if (partCodes.length) add(partCodes, value(part), codes[0]); else uncoded.push({ type, id });
    }
  }
  return { format: FORMAT, items, uncoded, skipped };
}

module.exports = { FORMAT, extractBundle };

// ---- self-test (synthetic DM2 + HTN) ------------------------------------------------------------------------------------
module.exports.selftest = () => {
  const assert = require('assert');
  const { snomed, loinc, rxnorm, icd10 } = S.SYSTEMS;
  const cc = (...pairs) => ({ coding: pairs.map(([system, code]) => ({ system, code })) });
  const subject = { reference: 'Patient/p1' };
  const r = (resourceType, id, rest) => ({ resource: { resourceType, id, subject, ...rest } });
  const q = (v, unit) => ({ value: v, code: unit });
  const bundle = { resourceType: 'Bundle', type: 'collection', entry: [
    { resource: { resourceType: 'Patient', id: 'p1', name: [{ text: 'Synthetic Person' }] } },
    r('Condition', 'c1', { code: cc([snomed, '44054006'], [icd10, 'E11']), clinicalStatus: cc(['x', 'active']), onsetDateTime: '2020-01-02' }),
    r('Condition', 'c2', { code: cc([snomed, '38341003']), verificationStatus: cc(['x', 'refuted']) }),
    r('Condition', 'c3', { code: { text: 'high sugar' } }),
    r('Observation', 'o1', { status: 'final', code: cc([loinc, '4548-4']), effectiveDateTime: '2026-11-01', valueQuantity: { value: 8.2, comparator: '>', code: '%' } }),
    r('Observation', 'o2', { status: 'final', code: cc([loinc, '85354-9']), component: [
      { code: cc([loinc, '8480-6']), valueQuantity: q(148, 'mm[Hg]') }, { code: cc([loinc, '8462-4']), valueQuantity: q(92, 'mm[Hg]') }] }),
    r('Observation', 'o3', { status: 'entered-in-error', code: cc([loinc, '4548-4']), valueQuantity: q(20, '%') }),
    r('Observation', 'o4', { status: 'final', code: cc([loinc, '4548-4']), subject: { reference: 'Patient/other' } }),
    r('MedicationStatement', 'm1', { status: 'active', medicationCodeableConcept: cc([rxnorm, '6809']) }),
    r('MedicationRequest', 'm2', { status: 'active', doNotPerform: true, medicationCodeableConcept: cc([rxnorm, '29046']) }),
    r('Procedure', 'pr1', { status: 'not-done', code: cc([snomed, '33879002']) }),
    r('AllergyIntolerance', 'a1', { code: cc([rxnorm, '7980']) }),
    r('Encounter', 'e1', { status: 'finished', period: { start: '2026-11-01', end: '2026-11-02' } })
  ] };
  const before = JSON.stringify(bundle);
  const out = extractBundle(bundle);
  assert.strictEqual(JSON.stringify(bundle), before, 'input is not changed');
  assert.deepStrictEqual(out.items.map(i => i.id), ['c1', 'o1', 'o2', 'o2', 'o2', 'm1', 'e1']);
  assert.deepStrictEqual(out.items[0].concepts, [`${icd10}|E11`, `${snomed}|44054006`].sort());
  assert.strictEqual(out.items[0].status, 'active');
  assert.deepStrictEqual(out.items[1].value, { number: 8.2, comparator: '>', unit: '%' });
  assert.strictEqual(out.items[2].date, null, 'a missing date is not guessed');
  assert.deepStrictEqual(out.items.slice(3, 5).map(i => [i.value.number, i.componentOf]), [[148, `${loinc}|85354-9`], [92, `${loinc}|85354-9`]]);
  assert.strictEqual(out.items[6].end, '2026-11-02');
  assert.deepStrictEqual(out.uncoded, [{ type: 'Condition', id: 'c3' }]);
  assert.deepStrictEqual(out.skipped.map(s => `${s.id}:${s.reason}`), ['c2:not-a-fact', 'o3:not-a-fact', 'o4:other-patient', 'm2:not-a-fact', 'pr1:not-a-fact', 'a1:type-not-read']);
  assert.ok(!JSON.stringify(out).includes('Synthetic Person') && !JSON.stringify(out).includes('high sugar'));
  // no Patient entry: the first reference decides, a second patient is left out
  const loose = extractBundle({ resourceType: 'Bundle', entry: [r('Condition', 'x', { code: cc([snomed, '44054006']) }), r('Condition', 'y', { code: cc([snomed, '38341003']), subject: { reference: 'Patient/z' } })] });
  assert.deepStrictEqual([loose.items.length, loose.skipped[0].reason], [1, 'other-patient']);
  assert.deepStrictEqual(extractBundle({ resourceType: 'Bundle' }).items, []);
  for (const bad of [null, {}, { resourceType: 'Patient' }, { resourceType: 'Bundle', entry: 1 }]) assert.throws(() => extractBundle(bad), e => e.code === 'not-a-bundle');
  assert.throws(() => extractBundle({ resourceType: 'Bundle', entry: [bundle.entry[0], bundle.entry[0]] }), e => e.code === 'many-patients');
  console.log('extract.js selftest: ok (synthetic DM2 + HTN Bundle)');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest();
