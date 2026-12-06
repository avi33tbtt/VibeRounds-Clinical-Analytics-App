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

// D1: optional unit conversion, OFF unless the caller passes convert: true (the apps keep a switch in the reference ranges screen, default off).
// Only for judging: a result in the other unit is converted to the range's unit, the value that is shown is never changed.
// factor: value in unit B = value in unit A x factor. Standard conversion factors; every row is a single LOINC code with two units.
const UNIT_CONVERT = Object.freeze([
  ['2339-0',  'Glucose',           'mg/dL', 'mmol/L', 0.0555],
  ['2093-3',  'Total cholesterol', 'mg/dL', 'mmol/L', 0.02586],
  ['18262-6', 'LDL cholesterol',   'mg/dL', 'mmol/L', 0.02586],
  ['2085-9',  'HDL cholesterol',   'mg/dL', 'mmol/L', 0.02586],
  ['2571-8',  'Triglycerides',     'mg/dL', 'mmol/L', 0.01129],
  ['38483-4', 'Creatinine',        'mg/dL', 'umol/L', 88.4]
].map(([code, name, a, b, factor]) => Object.freeze({ code, name, a, b, factor })));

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


// convertAlts(code, unit) -> [{ unit, factor }]: the other units this code can be converted to (value in that unit = value in `unit` x factor). [] when none.
function convertAlts(code, unit) {
  const c = codeKey(code), u = unitKey(unit), out = [];
  if (!u) return out;
  for (const t of UNIT_CONVERT) { if (t.code !== c) continue; if (unitKey(t.a) === u) out.push({ unit: t.b, factor: t.factor }); else if (unitKey(t.b) === u) out.push({ unit: t.a, factor: 1 / t.factor }); }
  return out;
}
// convertValue(code, value, fromUnit, toUnit) -> number, or null when the value is not a number or the two units cannot be converted (same unit returns the value).
function convertValue(code, value, fromUnit, toUnit) {
  const v = num(value); if (v === null) return null;
  if (sameUnit(fromUnit, toUnit)) return v;
  const a = convertAlts(code, fromUnit).find(x => sameUnit(x.unit, toUnit));
  return a ? v * a.factor : null;
}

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
function resolveOne(x) {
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

// resolveRange: resolveOne() above, plus the optional unit conversion (convert: true).
// With convert, order is: reviewer, source range (same unit), reviewer / source range in the other unit, source flag, demo default (same unit), demo default in the other unit.
// A converted answer has unit = the range's unit and convertedFrom = the result's unit; judge() then converts the value before comparing.
function resolveRange(x) {
  const o = x || {}, base = resolveOne(o);
  if (!o.convert) return base;
  const unit = o.unit === null || o.unit === undefined ? '' : String(o.unit).trim(), alts = convertAlts(o.code, unit);
  if (!alts.length || base.source === 'reviewer' || base.source === 'source range') return base;
  const via = (extra, wanted) => { for (const a of alts) { const r = resolveOne(Object.assign({}, o, { unit: a.unit, convert: false, sourceFlag: null }, extra)); if (wanted.includes(r.source)) return Object.assign(r, { convertedFrom: unit, code: codeKey(o.code) }); } return null; };
  const rv = via({ useDemo: false }, ['reviewer', 'source range']); if (rv) return rv;
  if (base.source === 'source flag' || base.source === 'demo default') return base;
  return via({ useDemo: o.useDemo }, ['demo default']) || base;
}

// judge(value, resolved, valueUnit?) -> 'low' | 'normal' | 'high' | 'abnormal' | 'not judged'.
// Low is below the low limit, high is above the high limit (the FHIR meaning: a value equal to a limit is normal).
// If valueUnit is given and the range has a unit and they differ, the answer is 'not judged'.
function judge(value, resolved, valueUnit) {
  const v = num(value), r = resolved;
  if (v === null || !r || r.source === 'no range') return 'not judged';
  if (r.convertedFrom) {   // the range was converted: a value in the result's unit is converted to the range unit; a value already in the range unit is compared as it is
    const noU = valueUnit === undefined || valueUnit === null || String(valueUnit).trim() === '';
    if (noU || sameUnit(valueUnit, r.convertedFrom)) { const cv = convertValue(r.code, v, r.convertedFrom, r.unit); return cv === null ? 'not judged' : judge(cv, Object.assign({}, r, { convertedFrom: null }), r.unit); }
    return judge(v, Object.assign({}, r, { convertedFrom: null }), valueUnit);
  }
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

// ---- D2: ranges as CSV (download, and upload with a preview) ----
// Columns: code, unit, low, high, sex, age_min, age_max, note (header names are not case sensitive; sex, age and note columns are optional; 'age from' / 'age to' also work).
const CSV_COLS = ['code', 'unit', 'low', 'high', 'sex', 'age_min', 'age_max', 'note'];
const CSV_ALIAS = { agemin: 'age_min', 'age from': 'age_min', age_from: 'age_min', agemax: 'age_max', 'age to': 'age_max', age_to: 'age_max', 'ref low': 'low', 'ref high': 'high', gender: 'sex', comment: 'note' };
const CSV_MAX_ROWS = 2000, CSV_MAX_CHARS = 1000000;
const csvText = v => { const t = v === null || v === undefined ? '' : String(v); return /^[=+\-@\t\r]/.test(t) ? "'" + t : t; };   // a text cell that starts like a formula is prefixed so a spreadsheet does not run it
const csvCell = (v, isText) => { const t = isText ? csvText(v) : (v === null || v === undefined ? '' : String(v)); return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
// rangesToCsv([{ code, unit, low, high, sex, ageMin, ageMax, note }]) -> CSV text with a header line (CRLF line ends).
function rangesToCsv(list) {
  const rows = (Array.isArray(list) ? list : []).map(r => [csvCell(r.code, true), csvCell(r.unit, true), csvCell(r.low), csvCell(r.high), csvCell(r.sex || ''), csvCell(r.ageMin), csvCell(r.ageMax), csvCell(r.note, true)].join(','));
  return [CSV_COLS.join(',')].concat(rows).join('\r\n') + '\r\n';
}
// parseCsvRows(text) -> [[cell, ...], ...] (RFC 4180: quoted cells, doubled quotes, CRLF or LF; a leading byte order mark is dropped; completely empty lines are skipped)
function parseCsvRows(text) {
  const t = String(text === null || text === undefined ? '' : text).replace(/^\uFEFF/, ''), rows = []; let row = [], cell = '', q = false, any = false;
  const endRow = () => { row.push(cell); if (row.length > 1 || row[0].trim() !== '' || any) rows.push(row); row = []; cell = ''; any = false; };
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && cell === '') { q = true; any = true; }
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r') { if (t[i + 1] === '\n') i++; endRow(); }
    else if (ch === '\n') endRow();
    else cell += ch;
  }
  if (q) throw new Error('a quoted cell is not closed');
  if (cell !== '' || row.length) endRow();
  return rows;
}
// parseRangesCsv(text) -> { ok, errors: [text], rows: [{ line, ok, errors: [text], value: { code, unit, low, high, sex, ageMin, ageMax }, note }] }
// Every row goes through validateRange(); a second row for the same (code, unit, sex, age band) is an error ('duplicate of line N'). `ok` is true when the file has a usable header and at least one row and every row is valid.
function parseRangesCsv(text) {
  const out = { ok: false, errors: [], rows: [] };
  if (typeof text !== 'string' || text.trim() === '') { out.errors.push('the file is empty'); return out; }
  if (text.length > CSV_MAX_CHARS) { out.errors.push('the file is too large (limit ' + CSV_MAX_CHARS + ' characters)'); return out; }
  let rows; try { rows = parseCsvRows(text); } catch (e) { out.errors.push(e.message); return out; }
  if (!rows.length) { out.errors.push('the file is empty'); return out; }
  const head = rows[0].map(h => { const k = h.trim().toLowerCase().replace(/\s+/g, ' '); return CSV_ALIAS[k] || k.replace(/ /g, '_'); }), idx = {};
  head.forEach((h, i) => { if (CSV_COLS.includes(h) && !(h in idx)) idx[h] = i; });
  for (const need of ['code', 'unit']) if (!(need in idx)) out.errors.push(`the header needs a "${need}" column`);
  if (!('low' in idx) && !('high' in idx)) out.errors.push('the header needs a "low" or a "high" column');
  if (out.errors.length) return out;
  if (rows.length - 1 > CSV_MAX_ROWS) { out.errors.push('too many rows (limit ' + CSV_MAX_ROWS + ')'); return out; }
  if (rows.length < 2) { out.errors.push('the file has a header but no rows'); return out; }
  const get = (r, k) => (k in idx && r[idx[k]] !== undefined) ? r[idx[k]].trim().replace(/^'(?=[=+\-@\t\r])/, '') : '';
  const seen = new Map();
  rows.slice(1).forEach((r, n) => {
    const line = n + 2, v = validateRange({ code: get(r, 'code'), unit: get(r, 'unit'), low: get(r, 'low'), high: get(r, 'high'), sex: get(r, 'sex'), ageMin: get(r, 'age_min'), ageMax: get(r, 'age_max') });
    const note = get(r, 'note'), errors = v.errors.slice();
    if (note.length > 500) errors.push('note is longer than 500 characters'); else if (/[\u0000-\u001f\u007f]/.test(note)) errors.push('note has control characters');
    if (r.length > head.length) errors.push('more cells than header columns');
    if (v.ok) { const k = [v.value.code, unitKey(v.value.unit), v.value.sex, v.value.ageMin, v.value.ageMax].join('|'); if (seen.has(k)) errors.push('duplicate of line ' + seen.get(k)); else seen.set(k, line); }
    out.rows.push({ line, ok: errors.length === 0, errors, value: v.value, note: note || null });
  });
  out.ok = out.rows.every(x => x.ok);
  return out;
}

module.exports = { rangesToCsv, parseRangesCsv, parseCsvRows, CSV_COLS, UNIT_CONVERT, convertAlts, convertValue, RANGE_SEED, SEED_NOTE, SOURCES, validateRange, resolveRange, judge, describe, encodeKey2, decodeKey2, normalizeSex };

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
  // D1: unit conversion (off unless convert: true); the range is chosen in its own unit, the value is converted for judging only
  assert.ok(Object.isFrozen(UNIT_CONVERT) && UNIT_CONVERT.every(u => u.factor > 0 && u.a !== u.b), 'conversion table is frozen with positive factors');
  assert.ok(Math.abs(convertValue('2339-0', 100, 'mg/dL', 'mmol/L') - 5.55) < 1e-9); assert.ok(Math.abs(convertValue('38483-4', 1, 'mg/dL', 'umol/L') - 88.4) < 1e-9);
  assert.ok(Math.abs(convertValue('2339-0', 5.55, 'MMOL/L', 'mg/dL') - 100) < 1e-6, 'reverse direction'); assert.strictEqual(convertValue('2339-0', 5, 'mg/dL', 'mg/dL'), 5);
  assert.strictEqual(convertValue('4548-4', 5, '%', 'mmol/mol'), null, 'no conversion for this code'); assert.strictEqual(convertValue('2339-0', 'x', 'mg/dL', 'mmol/L'), null); assert.deepStrictEqual(convertAlts('2339-0', ''), []);
  r = resolveRange({ code: '2339-0', unit: 'mmol/L' }); assert.deepStrictEqual([r.source, r.unitMismatch], ['no range', true], 'off by default: another unit is not judged');
  r = resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true });
  assert.deepStrictEqual([r.source, r.unit, r.convertedFrom, r.low, r.high], ['demo default', 'mg/dL', 'mmol/L', 70, 99], 'demo range in mg/dL is used for a mmol/L result');
  assert.strictEqual(judge(5.0, r, 'mmol/L'), 'normal', '5.0 mmol/L = 90 mg/dL'); assert.strictEqual(judge(7.0, r, 'mmol/L'), 'high', '7.0 mmol/L = 126 mg/dL'); assert.strictEqual(judge(3.0, r), 'low', 'no unit given: taken as the result unit');
  assert.strictEqual(judge(90, r, 'mg/dL'), 'normal', 'a value already in the range unit is compared as it is'); assert.strictEqual(judge(5, r, 'g/L'), 'not judged', 'a third unit is not judged');
  r = resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true, useDemo: false }); assert.strictEqual(r.source, 'no range', 'demo off: nothing to convert');
  r = resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true, reviewer: [{ code: '2339-0', unit: 'mg/dL', low: 80, high: 90 }] }); assert.deepStrictEqual([r.source, r.convertedFrom], ['reviewer', 'mmol/L']); assert.strictEqual(judge(5.0, r, 'mmol/L'), 'high', '5.0 mmol/L = 90.1 mg/dL, above 90');
  r = resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true, sourceFlag: 'H' }); assert.strictEqual(r.source, 'source flag', 'a source flag still beats a converted demo range');
  r = resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true, sourceFlag: 'H', reviewer: [{ code: '2339-0', unit: 'mg/dL', low: 80, high: 90 }] }); assert.strictEqual(r.source, 'reviewer', 'a converted reviewer range beats a source flag');
  r = resolveRange({ code: '2339-0', unit: 'mmol/L', convert: true, sourceLow: 70, sourceHigh: 99, sourceUnit: 'mg/dL' }); assert.deepStrictEqual([r.source, r.convertedFrom], ['source range', 'mmol/L'], 'a source range in the other unit is converted');
  r = resolveRange({ code: '4548-4', unit: 'mmol/mol', convert: true }); assert.strictEqual(r.source, 'no range', 'codes without a conversion are unchanged');
  // D2: CSV
  const csv0 = rangesToCsv([{ code: '718-7', unit: 'g/dL', low: 12, high: 15.5, sex: 'F', ageMin: 18, ageMax: null, note: 'say "hi", ok' }, { code: '4548-4', unit: '%', low: null, high: 6, note: '=SUM(1)' }]);
  assert.ok(csv0.startsWith('code,unit,low,high,sex,age_min,age_max,note\r\n') && csv0.includes('"say ""hi"", ok"') && csv0.includes("'=SUM(1)"), 'export quotes cells and neutralises formulas');
  let pc = parseRangesCsv(csv0); assert.ok(pc.ok && pc.rows.length === 2, 'export parses back');
  assert.deepStrictEqual(pc.rows[0].value, { code: '718-7', unit: 'g/dL', low: 12, high: 15.5, sex: 'F', ageMin: 18, ageMax: null }); assert.strictEqual(pc.rows[0].note, 'say "hi", ok'); assert.strictEqual(pc.rows[1].note, '=SUM(1)', 'the formula guard is removed on import');
  pc = parseRangesCsv('\uFEFFCode,Unit,Low,High\n4548-4,%,4,5.6\n2339-0,mg/dL,,99\n4548-4,%,1,2\nbad code,%,1,2\n718-7,g/dL,15,12\n'); assert.ok(!pc.ok);
  assert.deepStrictEqual(pc.rows.map(x => x.ok), [true, true, false, false, false]); assert.ok(/duplicate of line 2/.test(pc.rows[2].errors[0]) && pc.rows[3].line === 5);
  for (const bad of ['', '   ', 'code,unit\n718-7,g/dL', 'unit,low\n%,1', 'code,unit,low\n', 'code,unit,low\n"x,%,1']) assert.ok(!parseRangesCsv(bad).ok, 'rejected: ' + JSON.stringify(bad));
  assert.deepStrictEqual(parseCsvRows('a,"b ""c""",d\r\n\r\n1,2,3'), [['a', 'b "c"', 'd'], ['1', '2', '3']]);
  assert.ok(!parseRangesCsv('code,unit,low\n' + 'x,%,1\n'.repeat(2001)).ok, 'too many rows');
  console.log('lab-ranges selftest ok (' + RANGE_SEED.length + ' seed ranges)');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest();
