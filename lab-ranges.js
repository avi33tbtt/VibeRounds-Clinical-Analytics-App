'use strict';
// Reference ranges, shared by both VibeRounds apps (same file in MAIN and CASE). Pure functions, no database, no network.
// Self-test:  node lab-ranges.js --selftest
//
// A range belongs to (LOINC code, unit) and may be limited to a sex ('M' or 'F') and/or an age band in whole years (ageMin <= age < ageMax).
// A result is never compared with a range in a different unit (no conversion here).
// Several ranges can exist for one (code, unit); the most specific one that fits the patient is used: sex + age band, then sex, then age band, then general.
// Unknown sex or age: only ranges without that limit apply (so a general range is the fallback, a sex-only range is not guessed).
// resolveRange() picks the range for one result. First match wins:
//   1. reviewer      a range edited in the app            -> source 'reviewer'
//   2. source range  referenceRange stored on the result  -> source 'source range'
//   3. source flag   interpretation flag (H/L/A/N)        -> source 'source flag'
//   4. demo default  RANGE_SEED below (unreviewed, CD-8)  -> source 'demo default'
//   5. nothing                                            -> source 'no range'   (never guessed)
// If a range exists for the code but only in another unit, the answer is 'no range' with unitMismatch: true (judge gives 'not judged').
//
// RANGE_SEED is DEMO content: adult, sex-neutral, not clinician reviewed. Edit it in the reference ranges screen (tasks B5/C10).

const SEED_NOTE = 'demo default, not clinician reviewed';
// [code, name, unit, low, high, sex, ageMin, ageMax]. General rows come first, then adult sex-specific rows (age 18 and over).
const RANGE_SEED = [
  ['4548-4',  'Hemoglobin A1c',               '%',                   4.0,  5.6],
  ['2339-0',  'Glucose (blood)',              'mg/dL',               70,   99],
  ['2093-3',  'Total cholesterol',            'mg/dL',               null, 200],
  ['18262-6', 'LDL cholesterol',              'mg/dL',               null, 130],
  ['2085-9',  'HDL cholesterol',              'mg/dL',               40,   null],
  ['2571-8',  'Triglycerides',                'mg/dL',               null, 150],
  ['38483-4', 'Creatinine',                   'mg/dL',               0.6,  1.3],
  ['33914-3', 'eGFR',                         'mL/min/{1.73_m2}',    60,   null],
  ['3094-0',  'Urea nitrogen (BUN)',          'mg/dL',               7,    20],
  ['2951-2',  'Sodium',                       'mmol/L',              135,  145],
  ['2823-3',  'Potassium',                    'mmol/L',              3.5,  5.1],
  ['2075-0',  'Chloride',                     'mmol/L',              98,   107],
  ['2028-9',  'Carbon dioxide (bicarbonate)', 'mmol/L',              22,   29],
  ['17861-6', 'Calcium',                      'mg/dL',               8.6,  10.2],
  ['718-7',   'Hemoglobin',                   'g/dL',                12.0, 17.5],
  ['6690-2',  'White blood cells',            '10*3/uL',             4.0,  11.0],
  ['777-3',   'Platelets',                    '10*3/uL',             150,  450],
  ['1742-6',  'ALT',                          'U/L',                 7,    56],
  ['1920-8',  'AST',                          'U/L',                 10,   40],
  ['6768-6',  'Alkaline phosphatase',         'U/L',                 44,   147],
  ['1975-2',  'Bilirubin, total',             'mg/dL',               0.1,  1.2],
  ['1751-7',  'Albumin',                      'g/dL',                3.5,  5.0],
  ['3016-3',  'TSH',                          'm[IU]/L',             0.4,  4.0],
  ['8480-6',  'Systolic blood pressure',      'mm[Hg]',              90,   140],
  ['8462-4',  'Diastolic blood pressure',     'mm[Hg]',              60,   90],
  ['8867-4',  'Heart rate',                   '/min',                60,   100],
  ['9279-1',  'Respiratory rate',             '/min',                12,   20],
  ['8310-5',  'Body temperature',             'Cel',                 36.1, 37.2],
  ['59408-5', 'Oxygen saturation',            '%',                   92,   null],
  ['39156-5', 'Body mass index',              'kg/m2',               18.5, 24.9],
  // adult sex-specific (18 years and over); a patient with unknown sex or age under 18 gets the general row above
  ['718-7',   'Hemoglobin',                   'g/dL',                13.5, 17.5, 'M', 18, null],
  ['718-7',   'Hemoglobin',                   'g/dL',                12.0, 15.5, 'F', 18, null],
  ['38483-4', 'Creatinine',                   'mg/dL',               0.74, 1.35, 'M', 18, null],
  ['38483-4', 'Creatinine',                   'mg/dL',               0.59, 1.04, 'F', 18, null],
  ['2085-9',  'HDL cholesterol',              'mg/dL',               40,   null, 'M', 18, null],
  ['2085-9',  'HDL cholesterol',              'mg/dL',               50,   null, 'F', 18, null],
  ['1742-6',  'ALT',                          'U/L',                 7,    55,   'M', 18, null],
  ['1742-6',  'ALT',                          'U/L',                 7,    45,   'F', 18, null],
  ['1920-8',  'AST',                          'U/L',                 8,    48,   'M', 18, null],
  ['1920-8',  'AST',                          'U/L',                 8,    43,   'F', 18, null]
].map(([code, name, unit, low, high, sex = null, ageMin = null, ageMax = null]) => Object.freeze({ code, name, unit, low, high, sex, ageMin, ageMax, note: SEED_NOTE }));

const SOURCES = ['reviewer', 'source range', 'source flag', 'demo default', 'no range'];
const CODE_RE = /^[A-Za-z0-9._:-]{1,100}$/;
const UNIT_RE = /^[A-Za-z0-9%\/.\[\]{}*^_+()-]{1,40}$/;    // UCUM characters, no spaces or control characters

const num = v => { if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
const unitKey = u => (u === null || u === undefined) ? '' : String(u).trim().toLowerCase();
const codeKey = c => (c === null || c === undefined) ? '' : String(c).trim();
const sameUnit = (a, b) => unitKey(a) === unitKey(b);
const normalizeSex = v => { const t = String(v === null || v === undefined ? '' : v).trim().toLowerCase(); return (t === 'm' || t === 'male') ? 'M' : (t === 'f' || t === 'female') ? 'F' : null; };
const emptyV = v => v === null || v === undefined || v === '';
const ageOf = v => { const x = num(v); return x !== null && x >= 0 && x <= 130 ? x : null; };
const appliesTo = (r, sex, age) => (r.sex === null || r.sex === sex) && (r.ageMin === null || (age !== null && age >= r.ageMin)) && (r.ageMax === null || (age !== null && age < r.ageMax));
const specificity = r => (r.sex !== null ? 2 : 0) + (r.ageMin !== null || r.ageMax !== null ? 1 : 0);
const bandWidth = r => (r.ageMax === null ? 130 : r.ageMax) - (r.ageMin === null ? 0 : r.ageMin);   // narrower band wins a tie

// validateRange({ code, unit, low, high, sex?, ageMin?, ageMax? }) -> { ok, errors: [text], value: { code, unit, low, high, sex, ageMin, ageMax } }
// Needs a code, a unit, at least one numeric limit, and low < high when both are given. Empty low/high means "no limit on that side".
// sex is 'M', 'F' or empty (any); ageMin (inclusive) and ageMax (exclusive) are years between 0 and 130, or empty, and ageMin must be below ageMax.
function validateRange(r) {
  const errors = [], o = r || {};
  const code = codeKey(o.code), unit = o.unit === null || o.unit === undefined ? '' : String(o.unit).trim();
  const low = num(o.low), high = num(o.high);
  if (!CODE_RE.test(code)) errors.push('code is required (letters, digits, . _ : -)');
  if (!unit) errors.push('unit is required'); else if (!UNIT_RE.test(unit)) errors.push('unit has characters that are not allowed');
  if (!emptyV(o.low) && low === null) errors.push('low must be a number');
  if (!emptyV(o.high) && high === null) errors.push('high must be a number');
  if (low === null && high === null && !errors.some(e => /must be a number/.test(e))) errors.push('give a low limit, a high limit, or both');
  if (low !== null && high !== null && !(low < high)) errors.push('low must be below high');
  let sex = null; if (!emptyV(o.sex)) { sex = normalizeSex(o.sex); if (!sex) errors.push('sex must be M, F or empty'); }
  const ageMin = ageOf(o.ageMin), ageMax = ageOf(o.ageMax);
  if (!emptyV(o.ageMin) && ageMin === null) errors.push('age from must be a number from 0 to 130');
  if (!emptyV(o.ageMax) && ageMax === null) errors.push('age to must be a number from 0 to 130');
  if (ageMin !== null && ageMax !== null && !(ageMin < ageMax)) errors.push('age from must be below age to');
  return { ok: errors.length === 0, errors, value: { code, unit, low, high, sex, ageMin, ageMax } };
}

// A reviewer range is stored by the apps under one text key. key2 = unit, optionally followed by |sex and |ageMin-ageMax (parts may be empty).
//   encodeKey2({ unit: '%' }) = '%'   encodeKey2({ unit: 'g/dL', sex: 'F', ageMin: 18 }) = 'g/dL|F|18-'   decodeKey2('g/dL|F|18-') = { unit, sex, ageMin, ageMax }
// This keeps different sex/age variants of the same (code, unit) as different rows under a UNIQUE (kind, key, key2) constraint.
function encodeKey2(r) {
  const o = r || {}, unit = o.unit === null || o.unit === undefined ? '' : String(o.unit).trim(), sex = emptyV(o.sex) ? '' : (normalizeSex(o.sex) || '');
  const a = ageOf(o.ageMin), b = ageOf(o.ageMax), age = (a === null && b === null) ? '' : `${a === null ? '' : a}-${b === null ? '' : b}`;
  return [unit, sex, age].join('|').replace(/\|+$/, '');
}
function decodeKey2(k) {
  const [unit = '', sex = '', age = ''] = String(k === null || k === undefined ? '' : k).split('|'), m = /^([0-9.]*)-([0-9.]*)$/.exec(age) || [];
  return { unit: unit.trim(), sex: normalizeSex(sex), ageMin: ageOf(m[1]), ageMax: ageOf(m[2]) };
}

// Chooses among the entries of `list` (reviewer ranges or seed rows) for one code, unit, sex and age.
// Returns { hit } (best same-unit entry that fits; an entry with no unit counts as any unit and is used only when no same-unit entry fits),
// or { mismatch: unit } when the code has ranges in another unit, or { demographics: true } when same-unit ranges exist but none fits this sex or age.
function pick(list, code, unit, sex, age) {
  const same = [], anyU = []; let other = null, wrongPerson = false;
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || codeKey(raw.code) !== code) continue;
    const e = { low: num(raw.low), high: num(raw.high), sex: emptyV(raw.sex) ? null : normalizeSex(raw.sex), ageMin: ageOf(raw.ageMin), ageMax: ageOf(raw.ageMax),
      unit: emptyV(raw.unit) || String(raw.unit).trim() === '' ? null : String(raw.unit).trim(), name: raw.name };
    if (e.low === null && e.high === null) continue;
    if (e.unit === null) anyU.push(e); else if (sameUnit(e.unit, unit)) same.push(e); else other = other || e;
  }
  const best = a => a.filter(e => appliesTo(e, sex, age)).sort((p, q) => specificity(q) - specificity(p) || bandWidth(p) - bandWidth(q))[0];
  const h = best(same) || best(anyU);
  if (h) return { hit: h };
  if (same.length || anyU.length) wrongPerson = true;
  return wrongPerson ? { demographics: true } : { mismatch: other ? other.unit : null };
}

const shape = (e, unit, source) => ({ low: e.low, high: e.high, unit: e.unit || unit || null, source, sex: e.sex === undefined ? null : e.sex, ageMin: e.ageMin === undefined ? null : e.ageMin, ageMax: e.ageMax === undefined ? null : e.ageMax });

// resolveRange({ code, unit, sex, ageYears, reviewer: [{code, unit, low, high, sex?, ageMin?, ageMax?}], sourceLow, sourceHigh, sourceUnit, sourceFlag, useDemo })
//   -> { low, high, unit, source, sex, ageMin, ageMax, flag?, unitMismatch?, demographicsMissing? }
//   sex: 'M', 'F', 'male', 'female' or anything else (= unknown). ageYears: whole or decimal years, or empty (= unknown).
//   sex, ageMin and ageMax of the answer say whom the range applies to (null = everyone). flag ('high' | 'low' | 'abnormal' | 'normal') only for source 'source flag'.
//   demographicsMissing: ranges exist for this code and unit but none fits because sex or age is unknown or outside every band (the answer is 'no range').
function resolveRange(x) {
  const o = x || {}, code = codeKey(o.code), unit = o.unit === null || o.unit === undefined ? '' : String(o.unit).trim(), sex = normalizeSex(o.sex), age = ageOf(o.ageYears);
  let mismatch = null, demo = false;
  // 1. reviewer
  const rv = pick(o.reviewer, code, unit, sex, age);
  if (rv.hit) return shape(rv.hit, unit, 'reviewer');
  if (rv.mismatch) mismatch = rv.mismatch; if (rv.demographics) demo = true;
  // 2. range stored on the result (it is the lab's own range for this result: sex and age are not applied)
  const sl = num(o.sourceLow), sh = num(o.sourceHigh);
  if (sl !== null || sh !== null) {
    const su = emptyV(o.sourceUnit) || String(o.sourceUnit).trim() === '' ? null : String(o.sourceUnit).trim();
    if (su === null || unit === '' || sameUnit(su, unit)) return { low: sl, high: sh, unit: su || unit || null, source: 'source range', sex: null, ageMin: null, ageMax: null };
    mismatch = mismatch || su;
  }
  // 3. source flag
  const f = String(o.sourceFlag === null || o.sourceFlag === undefined ? '' : o.sourceFlag).trim().toUpperCase();
  const flag = ['H', 'HH', 'HU', '>'].includes(f) ? 'high' : ['L', 'LL', 'LU', '<'].includes(f) ? 'low' : ['A', 'AA'].includes(f) ? 'abnormal' : f === 'N' ? 'normal' : null;
  if (flag) return { low: null, high: null, unit: unit || null, source: 'source flag', flag, sex: null, ageMin: null, ageMax: null };
  // 4. demo default (same code and unit only)
  if (o.useDemo !== false) {
    const dm = pick(RANGE_SEED, code, unit, sex, age);
    if (dm.hit) return shape(Object.assign({}, dm.hit, { unit: unit || dm.hit.unit }), unit, 'demo default');
    if (dm.mismatch) mismatch = mismatch || dm.mismatch; if (dm.demographics) demo = true;
  }
  // 5. nothing
  const none = { low: null, high: null, unit: unit || null, source: 'no range', sex: null, ageMin: null, ageMax: null };
  if (demo) none.demographicsMissing = true;
  if (mismatch !== null && unit !== '') none.unitMismatch = true;
  return none;
}

// judge(value, resolved, valueUnit?) -> 'low' | 'normal' | 'high' | 'abnormal' | 'not judged'.
// Low is below the low limit, high is above the high limit (the FHIR meaning: a value equal to a limit is normal).
// If valueUnit is given and the range has a unit and they differ, the answer is 'not judged'.
function judge(value, resolved, valueUnit) {
  const v = num(value), r = resolved;
  if (v === null || !r || r.source === 'no range') return 'not judged';
  if (valueUnit !== undefined && valueUnit !== null && r.unit && String(valueUnit).trim() !== '' && !sameUnit(valueUnit, r.unit)) return 'not judged';
  if (r.source === 'source flag') return r.flag || 'not judged';
  const lo = num(r.low), hi = num(r.high);
  if (lo === null && hi === null) return 'not judged';
  if (hi !== null && v > hi) return 'high';
  if (lo !== null && v < lo) return 'low';
  return 'normal';
}

// describe(resolved) -> short text of whom a range applies to: 'everyone', 'men', 'women 18+', 'ages 2 to under 12', ...
function describe(r) {
  if (!r) return '';
  const who = r.sex === 'M' ? 'men' : r.sex === 'F' ? 'women' : null, a = r.ageMin, b = r.ageMax;
  const age = (a !== null && a !== undefined && (b === null || b === undefined)) ? `${a}+` : ((a === null || a === undefined) && b !== null && b !== undefined) ? `under ${b}` : (a !== null && a !== undefined) ? `ages ${a} to under ${b}` : null;
  return [who, age].filter(Boolean).join(' ') || 'everyone';
}

module.exports = { RANGE_SEED, SEED_NOTE, SOURCES, validateRange, resolveRange, judge, describe, encodeKey2, decodeKey2, normalizeSex };

module.exports.selftest = () => {
  const assert = require('assert');
  // seed: valid, unique per (code, unit, sex, age band), numbers sane
  const seen = new Set();
  for (const s of RANGE_SEED) {
    assert.ok(validateRange(s).ok, `seed ${s.code} is valid: ${validateRange(s).errors}`);
    const k = [s.code, s.unit, s.sex, s.ageMin, s.ageMax].join('|'); assert.ok(!seen.has(k), 'unique ' + k); seen.add(k);
  }
  assert.ok(RANGE_SEED.length >= 35, 'general and sex-specific seed ranges');
  assert.ok(RANGE_SEED.some(s => s.sex === 'M') && RANGE_SEED.some(s => s.sex === 'F'), 'seed has men and women rows');
  assert.ok(Object.isFrozen(RANGE_SEED[0]), 'seed entries are frozen');
  // validateRange
  assert.ok(validateRange({ code: '4548-4', unit: '%', low: 4, high: 5.6 }).ok);
  assert.deepStrictEqual(validateRange({ code: '4548-4', unit: '%', low: '', high: '5.6' }).value, { code: '4548-4', unit: '%', low: null, high: 5.6, sex: null, ageMin: null, ageMax: null });
  assert.deepStrictEqual(validateRange({ code: 'x', unit: '%', low: 1, sex: 'female', ageMin: '18', ageMax: '' }).value, { code: 'x', unit: '%', low: 1, high: null, sex: 'F', ageMin: 18, ageMax: null });
  for (const bad of [{}, { code: 'x', unit: '', low: 1 }, { code: 'x', unit: 'a b', low: 1 }, { code: 'x', unit: '%' }, { code: 'x', unit: '%', low: 5, high: 5 },
    { code: 'x', unit: '%', low: 6, high: 5 }, { code: 'x', unit: '%', low: 'abc' }, { code: 'bad code', unit: '%', low: 1 }, { code: 'x', unit: '%', low: 1, high: 'z' },
    { code: 'x', unit: '%', low: 1, sex: 'X' }, { code: 'x', unit: '%', low: 1, ageMin: -1 }, { code: 'x', unit: '%', low: 1, ageMin: 200 }, { code: 'x', unit: '%', low: 1, ageMin: 20, ageMax: 20 }, { code: 'x', unit: '%', low: 1, ageMax: 'old' }]) assert.ok(!validateRange(bad).ok, 'rejected: ' + JSON.stringify(bad));
  // key2 round trip
  for (const r of [{ unit: '%' }, { unit: 'g/dL', sex: 'F', ageMin: 18 }, { unit: 'mg/dL', sex: 'M' }, { unit: 'mg/dL', ageMin: 0.5, ageMax: 2 }, { unit: '/min', sex: 'F', ageMin: 18, ageMax: 65 }, { unit: 'U/L', ageMax: 12 }]) {
    const k = encodeKey2(r); assert.ok(!/\|$/.test(k) && k.length <= 100, 'key2 shape ' + k);
    assert.deepStrictEqual(decodeKey2(k), { unit: r.unit, sex: r.sex || null, ageMin: r.ageMin === undefined ? null : r.ageMin, ageMax: r.ageMax === undefined ? null : r.ageMax }, 'round trip ' + k);
  }
  assert.strictEqual(encodeKey2({ unit: '%' }), '%', 'a plain unit key is just the unit');
  assert.strictEqual(encodeKey2({ unit: 'g/dL', sex: 'F', ageMin: 18 }), 'g/dL|F|18-');
  assert.deepStrictEqual(decodeKey2(''), { unit: '', sex: null, ageMin: null, ageMax: null });
  // 1. reviewer beats everything
  const rev = [{ code: '4548-4', unit: '%', low: 4.5, high: 6.0 }];
  let r = resolveRange({ code: '4548-4', unit: '%', reviewer: rev, sourceLow: 1, sourceHigh: 2, sourceFlag: 'H' });
  assert.deepStrictEqual([r.source, r.low, r.high, r.unit], ['reviewer', 4.5, 6.0, '%']);
  assert.strictEqual(judge(5.9, r), 'normal'); assert.strictEqual(judge(6.0, r), 'normal', 'equal to the limit is normal'); assert.strictEqual(judge(6.1, r), 'high'); assert.strictEqual(judge(4.4, r), 'low');
  assert.strictEqual(resolveRange({ code: '4548-4', unit: 'mmol/mol', reviewer: [{ code: '4548-4', unit: '', low: 1, high: 2 }] }).source, 'reviewer', 'no unit = any unit');
  r = resolveRange({ code: '4548-4', unit: 'mmol/mol', reviewer: rev, useDemo: false });
  assert.deepStrictEqual([r.source, r.unitMismatch], ['no range', true], 'reviewer range in another unit is not used');
  assert.strictEqual(judge(50, r), 'not judged');
  // 2. source range (and its unit)
  r = resolveRange({ code: '2339-0', unit: 'mg/dL', sourceLow: '70', sourceHigh: 110, sourceUnit: 'mg/dL', sourceFlag: 'H' });
  assert.deepStrictEqual([r.source, r.low, r.high], ['source range', 70, 110]);
  assert.strictEqual(judge(105, r, 'mg/dL'), 'normal'); assert.strictEqual(judge(111, r, 'MG/DL'), 'high'); assert.strictEqual(judge(105, r, 'mmol/L'), 'not judged', 'result unit differs from the range unit');
  r = resolveRange({ code: '2339-0', unit: 'mmol/L', sourceLow: 70, sourceHigh: 110, sourceUnit: 'mg/dL', useDemo: false });
  assert.deepStrictEqual([r.source, r.unitMismatch], ['no range', true], 'source range in another unit is not used');
  assert.strictEqual(resolveRange({ code: 'zz', unit: '', sourceHigh: 3 }).source, 'source range', 'result with no unit accepts the source range');
  // 3. source flag
  r = resolveRange({ code: 'zz-1', unit: 'x', sourceFlag: 'hh' }); assert.deepStrictEqual([r.source, r.flag], ['source flag', 'high']); assert.strictEqual(judge(1, r), 'high');
  assert.strictEqual(judge(1, resolveRange({ code: 'zz-1', unit: 'x', sourceFlag: 'L' })), 'low');
  assert.strictEqual(judge(1, resolveRange({ code: 'zz-1', unit: 'x', sourceFlag: 'AA' })), 'abnormal');
  assert.strictEqual(judge(1, resolveRange({ code: 'zz-1', unit: 'x', sourceFlag: 'N' })), 'normal');
  assert.strictEqual(resolveRange({ code: 'zz-1', unit: 'x', sourceFlag: 'Q' }).source, 'no range', 'an unknown flag code is no flag');
  // 4. demo default (needs same unit) and the switch to turn it off
  r = resolveRange({ code: '2951-2', unit: 'mmol/L' }); assert.deepStrictEqual([r.source, r.low, r.high], ['demo default', 135, 145]); assert.strictEqual(judge(150, r), 'high');
  r = resolveRange({ code: '2951-2', unit: 'mEq/L' }); assert.deepStrictEqual([r.source, r.unitMismatch], ['no range', true], 'demo range in another unit is not used');
  assert.strictEqual(resolveRange({ code: '2951-2', unit: 'mmol/L', useDemo: false }).source, 'no range');
  // 5. nothing, never guessed
  r = resolveRange({ code: 'unknown-9', unit: 'u' }); assert.deepStrictEqual([r.source, r.low, r.high, r.unitMismatch, r.demographicsMissing], ['no range', null, null, undefined, undefined]);
  assert.strictEqual(judge(5, r), 'not judged'); assert.strictEqual(judge('abc', resolveRange({ code: '2951-2', unit: 'mmol/L' })), 'not judged'); assert.strictEqual(judge(null, { source: 'reviewer', low: 1, high: 2 }), 'not judged');
  assert.strictEqual(resolveRange().source, 'no range', 'no input does not throw');
  r = resolveRange({ code: '2085-9', unit: 'mg/dL' }); assert.strictEqual(judge(39, r), 'low'); assert.strictEqual(judge(40, r), 'normal'); assert.strictEqual(judge(500, r), 'normal', 'one-sided range');
  // sex and age: the most specific seed row that fits wins; a general row is the fallback
  const hb = (sex, age) => resolveRange({ code: '718-7', unit: 'g/dL', sex, ageYears: age });
  assert.deepStrictEqual([hb('M', 40).low, hb('M', 40).high, hb('M', 40).sex, hb('M', 40).ageMin], [13.5, 17.5, 'M', 18]);
  assert.deepStrictEqual([hb('female', 40).low, hb('female', 40).high, hb('female', 40).sex], [12.0, 15.5, 'F']);
  assert.strictEqual(judge(12.5, hb('M', 40)), 'low', 'low for a man'); assert.strictEqual(judge(12.5, hb('F', 40)), 'normal', 'normal for a woman');
  assert.strictEqual(hb(undefined, 40).sex, null, 'unknown sex gets the general range'); assert.deepStrictEqual([hb('M', 10).sex, hb('M', 10).low], [null, 12.0], 'a child gets the general range');
  assert.strictEqual(hb('M', null).sex, null, 'unknown age gets the general range'); assert.strictEqual(hb('other', 40).sex, null, 'sex other than M or F is unknown');
  assert.strictEqual(hb('M', 18).sex, 'M', 'age band includes its lower limit'); assert.strictEqual(hb('M', 17.9).sex, null);
  // reviewer ranges by sex and age: specificity, narrower band, unit-specific before unit-any, nothing guessed when the person does not fit
  const rv = [{ code: 'k', unit: 'u', low: 1, high: 9 }, { code: 'k', unit: 'u', low: 2, high: 8, sex: 'F' }, { code: 'k', unit: 'u', low: 3, high: 7, sex: 'F', ageMin: 65 },
    { code: 'k', unit: 'u', low: 4, high: 6, ageMin: 0, ageMax: 12 }, { code: 'k', unit: 'u', low: 4.5, high: 5.5, ageMin: 2, ageMax: 5 }, { code: 'k', unit: '', low: 0, high: 100, sex: 'M' }];
  const at = (sex, age, unit = 'u') => resolveRange({ code: 'k', unit, sex, ageYears: age, reviewer: rv, useDemo: false });
  assert.deepStrictEqual([at('F', 70).low, at('F', 70).high], [3, 7], 'sex + age band beats sex only');
  assert.deepStrictEqual([at('F', 30).low, at('F', 30).high], [2, 8], 'sex only beats general'); assert.deepStrictEqual([at('M', 30).low, at('M', 30).high], [1, 9], 'same-unit general beats an any-unit sex range');
  assert.deepStrictEqual([at('F', 3).low, at('F', 3).high], [2, 8], 'sex beats age band alone'); assert.deepStrictEqual([at('M', 3).low, at('M', 3).high], [4.5, 5.5], 'narrower age band wins');
  assert.deepStrictEqual([at('M', 8).low, at('M', 8).ageMax], [4, 12]); assert.strictEqual(at(undefined, undefined).low, 1, 'unknown person gets the general range');
  assert.strictEqual(at('M', 30, 'zz').low, 0, 'any-unit reviewer range is used in another unit');
  const only = [{ code: 'q', unit: 'u', low: 1, high: 2, sex: 'F', ageMin: 18 }];
  r = resolveRange({ code: 'q', unit: 'u', sex: 'M', ageYears: 40, reviewer: only, useDemo: false }); assert.deepStrictEqual([r.source, r.demographicsMissing], ['no range', true], 'a women-only range is not used for a man');
  r = resolveRange({ code: 'q', unit: 'u', reviewer: only, useDemo: false }); assert.deepStrictEqual([r.source, r.demographicsMissing], ['no range', true], 'unknown sex and age: not guessed');
  assert.strictEqual(judge(5, r), 'not judged');
  r = resolveRange({ code: 'q', unit: 'u', sex: 'M', ageYears: 40, reviewer: only, sourceHigh: 3 }); assert.strictEqual(r.source, 'source range', 'a range that does not fit the person falls through to the next source');
  // describe
  assert.strictEqual(describe(hb('F', 40)), 'women 18+'); assert.strictEqual(describe(resolveRange({ code: '2951-2', unit: 'mmol/L' })), 'everyone');
  assert.strictEqual(describe({ sex: null, ageMin: 2, ageMax: 12 }), 'ages 2 to under 12'); assert.strictEqual(describe({ sex: 'M', ageMin: null, ageMax: 12 }), 'men under 12');
  console.log('lab-ranges selftest ok (' + RANGE_SEED.length + ' seed ranges)');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest();
