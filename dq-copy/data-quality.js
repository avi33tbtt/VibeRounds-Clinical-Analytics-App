'use strict';
// Data Quality Engine, part 1: structural validation of FHIR resources (tracker row S34.27 / DQ2; design: docs/DATA_QUALITY.md section 3).
// Pure: no database, no network, no clock (asOf is passed in), no model. PROTOTYPE. Synthetic data only. Not for clinical use.
// validateResource(resource, ctx) -> issues [{ code, path, ref: { resource, id } }]
//   ctx: { asOf (Date or ISO string, needed for the "in the future" check), birthDates (Map patientId -> birthDate), known (Set of 'Type/id') }
//   without ctx.known no reference is judged; without birthDates no "before birth" check; without asOf no "future" check.
// validateBatch(resources, { asOf }) -> { issues, byRef, invalid }
//   byRef: Map 'Type/id' -> issues of that record. invalid: Set of 'Type/id' whose value is unusable (see makesInvalid).
// Codes: REQUIRED, BAD_DATE, CODE_NO_SYSTEM, BAD_VALUE, BROKEN_REF. Terminology is never judged: a code with no system, or text only, is listed, not wrong.
// Part 2 (S34.28): classify(record, element, ctx) -> 'dropped' | 'invalid' | 'notApplicable' | 'notAssessed' | 'unknown' | 'missing' | 'present'   (first match wins, docs section 2)
//   classifyMember(records, element, ctx) -> present | notAssessed | unknown | invalid | missing | notApplicable | conflicting | noRecord
//   completeness(members, elements, ctx) -> { elements: [{ key, label, present, missing, unknown, notAssessed, invalid, conflicting, notApplicable, noRecord, duplicated }], refs, dropped }
//   members: [{ id, records: [FHIR resources] }], pass the ELIGIBLE members only: the nine counts of an element add up to members.length. duplicated stays 0 until S34.29.
//   element: { key, label, resource (a type, or a list of types such as ['MedicationRequest', 'MedicationStatement']), codes: ['system|code' or 'code'] (none = every record of the type), needs: ['value','date','code'], field: 'gender' (Patient attribute instead of a code) }
//   refs: { 'hba1c.invalid': [{ resource, id }] } at most 50 per key, ids only; an element gets truncated: true when cut. entered-in-error records count nowhere and are counted in `dropped`.
// Part 3 (S34.29): findDuplicates(resources) -> { sets: [{ kind: 'id' | 'content', keep: ref, extra: [ref] }], extras: Set of the extra resource objects, count }
//   'id': the same resourceType + id more than once. 'content': same patient, resource type, system + code, effective date-time, value and unit under different ids; a record with no date or no code is never matched.
//   Counted, never deleted: the first record of a set is kept, the others are the extras. entered-in-error records are not compared. completeness() leaves the extras out of the classification and counts them under `duplicated` (refs 'key.duplicated').
// Part 4 (S34.30a): withQuality(result, spec) -> { ...result, quality }   (result is not changed; spec.members and spec.asOf are given by the caller)
//   spec: { unit: 'patient' | 'case' | 'record', members: [{ id, records }], eligible(member) -> 'yes' | 'no' | 'unknown', elements: [element + { required }], asOf, ctx? }
//   quality: { version: 1, status: 'computed', reason: null, population, elements, output: { denominator, excluded: [{ reason, count }], coverage }, refs } as docs section 1.
//   Without a spec, or when eligible() throws or answers something else, status is 'not-computed' with a reason and no number is shown. An element is required unless `required: false`.
//   Each excluded member is counted once, under the first reason in EXCLUDE_ORDER. The small-cell rule is the caller's (Cohort), not this module's.
// Record unit (S34.31c2): spec.unit 'record' is for list analytics, where the counts are records, not cases (docs section 1). spec.members are still the cases' records; each record of a listed type
//   becomes one member (id 'Type/id', caseId), eligible(member) is asked per record, an element counts only records of its own type and gets `total` (its counts add up to `total`, not to `eligible`),
//   and a record is usable when it is present for every required element of its type. There is no `conflicting` or `noRecord` in this unit (one record cannot conflict, a missing record is not a record).
// Self-test:  node data-quality.js --selftest

const CODES = ['REQUIRED', 'BAD_DATE', 'CODE_NO_SYSTEM', 'BAD_VALUE', 'BROKEN_REF'];

// per resource type: subject field, whether FHIR requires status, the code fields (any one of them is enough), date paths, reference paths
const TYPES = {
  Patient:              { dates: ['birthDate'] },
  Observation:          { subject: 'subject', status: true, code: ['code'], dates: ['effectiveDateTime', 'effectivePeriod', 'issued'], refs: ['encounter'] },
  Condition:            { subject: 'subject', code: ['code'], dates: ['onsetDateTime', 'onsetPeriod', 'abatementDateTime', 'recordedDate'], refs: ['encounter'] },
  Encounter:            { subject: 'subject', status: true, dates: ['period'] },
  MedicationRequest:    { subject: 'subject', status: true, code: ['medicationCodeableConcept', 'medicationReference'], dates: ['authoredOn'], refs: ['encounter', 'medicationReference'] },
  MedicationStatement:  { subject: 'subject', status: true, code: ['medicationCodeableConcept', 'medicationReference'], dates: ['effectiveDateTime', 'effectivePeriod', 'dateAsserted'], refs: ['context', 'medicationReference'] },
  MedicationAdministration: { subject: 'subject', status: true, code: ['medicationCodeableConcept', 'medicationReference'], dates: ['effectiveDateTime', 'effectivePeriod'], refs: ['context', 'medicationReference'] },
  AllergyIntolerance:   { subject: 'patient', code: ['code'], dates: ['onsetDateTime', 'recordedDate'], refs: ['encounter'] },
  Immunization:         { subject: 'patient', status: true, code: ['vaccineCode'], dates: ['occurrenceDateTime', 'recorded'], refs: ['encounter'] },
  Procedure:            { subject: 'subject', status: true, code: ['code'], dates: ['performedDateTime', 'performedPeriod'], refs: ['encounter'] },
  DiagnosticReport:     { subject: 'subject', status: true, code: ['code'], dates: ['effectiveDateTime', 'effectivePeriod', 'issued'], refs: ['encounter'] },
};

const DATE_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const REF_RE = /(?:^|\/)([A-Z][A-Za-z]+)\/([A-Za-z0-9\-.]{1,64})(?:\/_history\/[A-Za-z0-9\-.]{1,64})?$/;

const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// FHIR date or dateTime -> [earliest, latest] instant in ms (UTC), or null when it is not a real FHIR date. A dateTime needs a time zone.
function bounds(s) {
  if (typeof s !== 'string') return null;
  let m = DATE_RE.exec(s);
  if (m) {
    const y = +m[1], mo = m[2] ? +m[2] : null, d = m[3] ? +m[3] : null;
    if (mo !== null && (mo < 1 || mo > 12)) return null;
    if (d !== null && (d < 1 || d > daysIn(y, mo))) return null;
    const lo = Date.UTC(y, mo === null ? 0 : mo - 1, d === null ? 1 : d);
    const hi = mo === null ? Date.UTC(y + 1, 0, 1) - 1 : d === null ? Date.UTC(y, mo, 1) - 1 : lo + 86399999;
    return [lo, hi];
  }
  m = DATETIME_RE.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo) || h > 23 || mi > 59 || se > 60) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : [t, t];
}

const asMs = v => v instanceof Date ? v.getTime() : (typeof v === 'string' ? Date.parse(v) : NaN);
const present = v => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);
const hasCode = v => !!v && (present(v.reference) || (Array.isArray(v.coding) && v.coding.some(c => c && present(c.code))) || present(v.text));

function validateResource(res, ctx = {}) {
  const issues = [];
  const r = res && typeof res === 'object' ? res : {};
  const ref = { resource: typeof r.resourceType === 'string' ? r.resourceType : null, id: typeof r.id === 'string' && r.id ? r.id : null };
  const add = (code, path) => issues.push({ code, path, ref });
  if (!present(r.resourceType)) add('REQUIRED', 'resourceType');
  if (!present(r.id)) add('REQUIRED', 'id');
  const t = TYPES[r.resourceType];
  if (t) {
    if (t.subject && !present(r[t.subject] && r[t.subject].reference)) add('REQUIRED', t.subject);
    if (t.status && !present(r.status)) add('REQUIRED', 'status');
    if (t.code && !t.code.some(f => hasCode(r[f]))) add('REQUIRED', t.code.length > 1 ? t.code.join(' | ') : t.code[0]);
  }
  // dates: real FHIR date, not before the birth date, not in the future, period end not before start
  const birth = ctx.birthDates && t && t.subject && r[t.subject] && typeof r[t.subject].reference === 'string'
    ? bounds(ctx.birthDates.get((REF_RE.exec(r[t.subject].reference) || [])[2])) : null;
  const asOf = ctx.asOf === undefined ? NaN : asMs(ctx.asOf);
  const checkDate = (s, path) => {
    const b = bounds(s);
    if (!b) return add('BAD_DATE', path), null;
    if (!Number.isNaN(asOf) && b[0] > asOf) add('BAD_DATE', path);
    else if (birth && r.resourceType !== 'Patient' && b[1] < birth[0]) add('BAD_DATE', path);
    return b;
  };
  for (const f of (t && t.dates) || []) {
    const v = r[f];
    if (!present(v)) continue;
    if (v && typeof v === 'object') {
      const s = present(v.start) ? checkDate(v.start, f + '.start') : null;
      const e = present(v.end) ? checkDate(v.end, f + '.end') : null;
      if (s && e && e[1] < s[0]) add('BAD_DATE', f);
    } else checkDate(v, f);
  }
  // codings and quantities anywhere in the resource
  const walk = (node, path) => {
    if (Array.isArray(node)) return node.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.coding)) node.coding.forEach((c, i) => { if (c && present(c.code) && !present(c.system)) add('CODE_NO_SYSTEM', `${path}.coding[${i}]`); });
    if (path.endsWith('valueQuantity') && 'value' in node && !(typeof node.value === 'number' && Number.isFinite(node.value))) add('BAD_VALUE', `${path}.value`);
    for (const k of Object.keys(node)) walk(node[k], path ? `${path}.${k}` : k);
  };
  walk(r, '');
  // references that must resolve inside the same batch
  if (ctx.known) {
    const refs = [];
    if (t && t.subject) refs.push(t.subject);
    for (const f of (t && t.refs) || []) refs.push(f);
    for (const f of new Set(refs)) {
      const v = r[f];
      for (const [x, p] of Array.isArray(v) ? v.map((y, i) => [y, `${f}[${i}]`]) : [[v, f]]) {
        const s = x && typeof x.reference === 'string' ? x.reference : null;
        if (!s || s.startsWith('#') || s.startsWith('urn:')) continue;   // contained and urn references are not judged here
        const m = REF_RE.exec(s);
        if (!m || !ctx.known.has(`${m[1]}/${m[2]}`)) add('BROKEN_REF', p + '.reference');
      }
    }
  }
  return issues;
}

// Only a bad date, a bad value and a missing subject make a value unusable; every other issue is listed and the value stays usable.
function makesInvalid(issue) {
  if (issue.code === 'BAD_DATE' || issue.code === 'BAD_VALUE') return true;
  return issue.code === 'REQUIRED' && (issue.path === 'subject' || issue.path === 'patient');
}

function validateBatch(resources, opts = {}) {
  const list = (resources || []).filter(x => x && typeof x === 'object');
  const known = new Set(), birthDates = new Map();
  for (const r of list) {
    if (typeof r.id !== 'string' || !r.id || typeof r.resourceType !== 'string') continue;
    known.add(`${r.resourceType}/${r.id}`);
    if (r.resourceType === 'Patient' && typeof r.birthDate === 'string' && bounds(r.birthDate)) birthDates.set(r.id, r.birthDate);
  }
  const issues = [], byRef = new Map(), invalid = new Set();
  for (const r of list) {
    const found = validateResource(r, { asOf: opts.asOf, birthDates, known });
    if (!found.length) continue;
    const key = `${found[0].ref.resource}/${found[0].ref.id}`;
    byRef.set(key, (byRef.get(key) || []).concat(found));
    if (found.some(makesInvalid)) invalid.add(key);
    issues.push(...found);
  }
  return { issues, byRef, invalid };
}

// ---- part 2: classification and completeness ----
const CATS = ['present', 'missing', 'unknown', 'notAssessed', 'invalid', 'conflicting', 'notApplicable', 'noRecord'];
const BEST = ['present', 'notAssessed', 'unknown', 'invalid', 'missing', 'notApplicable'];   // best record wins
const MAX_REFS = 50;
const codesOf = cc => (cc && Array.isArray(cc.coding) ? cc.coding : []).filter(c => c && present(c.code));
const reasonCodes = r => codesOf(r.dataAbsentReason).map(c => c.code);
const VALUE_KEYS = ['valueQuantity', 'valueCodeableConcept', 'valueString', 'valueBoolean', 'valueInteger', 'valueRange', 'valueRatio', 'valueDateTime', 'valueTime', 'valuePeriod'];

function valueOf(r) {
  for (const k of VALUE_KEYS) {
    const v = r[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'valueQuantity') { if (typeof v.value === 'number' && Number.isFinite(v.value)) return `q:${v.value}|${v.unit || v.code || ''}`; continue; }
    if (k === 'valueCodeableConcept') { const c = codesOf(v); if (c.length) return 'c:' + c.map(x => `${x.system || ''}|${x.code}`).sort().join(','); if (present(v.text)) return 't:' + v.text; continue; }
    return `${k}:${JSON.stringify(v)}`;
  }
  return null;
}
function dateOf(r) {
  const t = TYPES[r.resourceType];
  for (const f of (t && t.dates) || []) {
    const v = r[f];
    const s = v && typeof v === 'object' ? v.start : v;
    if (present(s) && bounds(s)) return s;
  }
  return null;
}
const firstCode = (r, element) => {
  const t = TYPES[r.resourceType];
  for (const f of (t && t.code) || []) for (const c of codesOf(r[f])) return `${c.system || ''}|${c.code}`;
  return null;
};
function matches(r, element) {
  if (!r || !(Array.isArray(element.resource) ? element.resource : [element.resource]).includes(r.resourceType)) return false;
  if (element.field || !(element.codes && element.codes.length)) return true;
  const t = TYPES[r.resourceType];
  const have = [];
  for (const f of (t && t.code) || []) for (const c of codesOf(r[f])) have.push(c.code, `${c.system || ''}|${c.code}`);
  return element.codes.some(c => have.includes(c));
}

const normUnit = u => String(u ?? '').toLowerCase().replace(/[^a-z0-9/%]/g, '');
function classify(r, element, ctx = {}) {
  const st = r.status, vs = r.verificationStatus;
  const vcode = codesOf(vs).map(c => c.code);
  if (st === 'entered-in-error' || vcode.includes('entered-in-error')) return 'dropped';
  if (validateResource(r, ctx).some(makesInvalid)) return 'invalid';
  const reasons = reasonCodes(r);
  if (reasons.includes('not-applicable')) return 'notApplicable';
  if (st === 'not-done' || reasons.includes('not-performed') || (r.resourceType === 'Observation' && st === 'cancelled') || (st === 'not-done' && present(r.statusReason))) return 'notAssessed';
  const snomedUnknown = cc => codesOf(cc).some(c => c.code === '261665006' && (!c.system || /snomed/i.test(c.system)));
  if (reasons.some(c => /^unknown/.test(c) || ['asked-unknown', 'asked-declined', 'masked'].includes(c))) return 'unknown';
  if (element.field ? r[element.field] === 'unknown' : (st === 'unknown' || snomedUnknown(r.valueCodeableConcept) || snomedUnknown(r.code) || (r.valueCodeableConcept && codesOf(r.valueCodeableConcept).some(c => c.code === 'unknown')))) return 'unknown';
  const needs = element.needs || (element.field ? [] : ['code']);
  if (element.field && !present(r[element.field])) return 'missing';
  if (needs.includes('value') && valueOf(r) === null && !(Array.isArray(r.component) && r.component.some(c => valueOf(c) !== null))) return 'missing';
  if (needs.includes('date') && !dateOf(r)) return 'missing';
  if (needs.includes('code') && !element.field && firstCode(r, element) === null) return 'missing';
  // S34.31d1: an element with a `unit` reads only that unit. Another unit or none is `invalid` for this output (never converted).
  if (element.unit && valueOf(r) !== null && normUnit((r.valueQuantity || {}).unit || (r.valueQuantity || {}).code) !== normUnit(element.unit)) return 'invalid';
  return 'present';
}

// one member (patient or case), all records for one element
function classifyMember(records, element, ctx = {}) {
  const res = classifyMemberDetail(records, element, ctx);
  return res.category;
}
function classifyMemberDetail(records, element, ctx = {}) {
  const counted = [];
  let dropped = 0;
  for (const r of records || []) {
    if (!r || !matches(r, element)) continue;
    const c = classify(r, element, ctx);
    if (c === 'dropped') dropped++; else counted.push({ r, c });
  }
  if (!counted.length) return { category: 'noRecord', refs: [], dropped };
  const pres = counted.filter(x => x.c === 'present');
  const seen = new Map();
  for (const x of pres) {
    const key = element.field ? element.field : `${firstCode(x.r, element)}@${(dateOf(x.r) || '').slice(0, x.r.resourceType === 'Condition' ? 10 : 99)}`;
    const val = element.field ? String(x.r[element.field]) : valueOf(x.r);
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push({ x, val });
  }
  for (const group of seen.values()) {
    if (new Set(group.map(g => g.val)).size > 1 && (element.field || group[0].x.r.resourceType === 'Condition' || dateOf(group[0].x.r))) {
      return { category: 'conflicting', refs: group.map(g => g.x.r), dropped };
    }
  }
  const best = BEST.find(c => counted.some(x => x.c === c));
  const refs = counted.filter(x => x.c === best).map(x => x.r);
  return { category: best, refs, dropped };
}

// ---- part 3: duplicates ----
const refOf = r => ({ resource: typeof r.resourceType === 'string' ? r.resourceType : null, id: typeof r.id === 'string' && r.id ? r.id : null });
function contentKey(r) {
  const t = TYPES[r.resourceType];
  if (!t || !t.code) return null;
  const date = dateOf(r), code = firstCode(r, {});
  const subj = t.subject && r[t.subject] && typeof r[t.subject].reference === 'string' ? r[t.subject].reference : '';
  if (!date || !code || !subj) return null;
  return [subj, r.resourceType, code, date, valueOf(r) || ''].join('\u0001');
}
function findDuplicates(resources) {
  const sets = [], extras = new Set();
  const live = (resources || []).filter(r => r && typeof r === 'object' && classifyStatus(r) !== 'dropped');
  const byId = new Map();
  for (const r of live) {
    if (!refOf(r).id || !refOf(r).resource) continue;
    const k = `${r.resourceType}/${r.id}`;
    if (!byId.has(k)) byId.set(k, []);
    byId.get(k).push(r);
  }
  const rest = [];
  for (const list of byId.values()) {
    rest.push(list[0]);
    if (list.length > 1) { sets.push({ kind: 'id', keep: refOf(list[0]), extra: list.slice(1).map(refOf) }); list.slice(1).forEach(x => extras.add(x)); }
  }
  const byContent = new Map();
  for (const r of rest) {
    const k = contentKey(r);
    if (k === null) continue;
    if (!byContent.has(k)) byContent.set(k, []);
    byContent.get(k).push(r);
  }
  for (const list of byContent.values()) {
    if (list.length < 2) continue;
    sets.push({ kind: 'content', keep: refOf(list[0]), extra: list.slice(1).map(refOf) });
    list.slice(1).forEach(x => extras.add(x));
  }
  return { sets, extras, count: extras.size };
}
function classifyStatus(r) {
  return r.status === 'entered-in-error' || codesOf(r.verificationStatus).some(c => c.code === 'entered-in-error') ? 'dropped' : 'ok';
}

function completeness(members, elements, ctx = {}) {
  const refs = {};
  let dropped = 0;
  const out = elements.map(el => {
    const row = { key: el.key, label: el.label, present: 0, missing: 0, unknown: 0, notAssessed: 0, invalid: 0, conflicting: 0, notApplicable: 0, noRecord: 0, duplicated: 0 };
    for (const m of members) {
      // S34.31d2: an element may apply to some members only; for the others it is `notApplicable` and never excludes them (member units only).
      if (el.appliesTo && !el.appliesTo(m)) { row.notApplicable++; continue; }
      const mine = (m.records || []).filter(r => matches(r, el));
      const dup = findDuplicates(mine);
      const d = classifyMemberDetail(mine.filter(r => !dup.extras.has(r)), el, ctx);
      row.duplicated += dup.count;
      if (dup.count) {
        const k = `${el.key}.duplicated`, list = refs[k] || (refs[k] = []);
        for (const x of dup.extras) { if (list.length >= MAX_REFS) { row.truncated = true; break; } list.push(refOf(x)); }
      }
      row[d.category]++;
      dropped += d.dropped;
      if (d.category === 'present' || d.category === 'noRecord') continue;
      const k = `${el.key}.${d.category}`, list = refs[k] || (refs[k] = []);
      for (const r of d.refs) {
        if (list.length >= MAX_REFS) { row.truncated = true; break; }
        list.push({ resource: r.resourceType, id: r.id });
      }
    }
    return row;
  });
  return { elements: out, refs, dropped };
}

// ---- part 4: per-output quality ----
const EXCLUDE_ORDER = ['invalid', 'conflicting', 'notApplicable', 'notAssessed', 'unknown', 'missing', 'noRecord'];
const round3 = n => Math.round(n * 1000) / 1000;
const notComputed = reason => ({ version: 1, status: 'not-computed', reason });


function qualityOfRecords(spec, ctx) {
  const els = spec.elements;
  const rows = els.map(el => ({ key: el.key, label: el.label, present: 0, missing: 0, unknown: 0, notAssessed: 0, invalid: 0, conflicting: 0, notApplicable: 0, noRecord: 0, duplicated: 0, total: 0 }));
  const refs = {};
  const addRef = (key, r, i) => { const list = refs[key] || (refs[key] = []); if (list.length >= MAX_REFS) rows[i].truncated = true; else list.push(refOf(r)); };
  const entries = new Map();   // record object -> { caseId, idx: [element indexes] }
  for (const m of spec.members) {
    els.forEach((el, i) => {
      const mine = (m.records || []).filter(r => matches(r, el) && classifyStatus(r) !== 'dropped');
      const dup = findDuplicates(mine);
      rows[i].duplicated += dup.count;
      for (const x of dup.extras) addRef(`${el.key}.duplicated`, x, i);
      for (const r of mine) if (!dup.extras.has(r)) { if (!entries.has(r)) entries.set(r, { caseId: m.id, idx: [] }); entries.get(r).idx.push(i); }
    });
  }
  let eligible = 0, no = 0, unresolved = 0, denominator = 0;
  const reasons = new Map();
  for (const [r, e] of entries) {
    let ans;
    try { ans = spec.eligible({ id: `${r.resourceType}/${r.id}`, caseId: e.caseId, records: [r] }); } catch (err) { return notComputed('eligibility could not be decided'); }
    if (ans === 'no') { no++; continue; }
    if (ans === 'unknown') { unresolved++; continue; }
    if (ans !== 'yes') return notComputed('eligibility could not be decided');
    eligible++;
    let first = null;
    for (const i of e.idx) {
      const cat = classify(r, els[i], ctx);
      rows[i][cat]++; rows[i].total++;
      if (cat !== 'present') addRef(`${els[i].key}.${cat}`, r, i);
      if (els[i].required !== false && cat !== 'present' && (first === null || EXCLUDE_ORDER.indexOf(cat) < EXCLUDE_ORDER.indexOf(first))) first = cat;
    }
    if (first === null) denominator++; else reasons.set(first, (reasons.get(first) || 0) + 1);
  }
  const base = eligible + unresolved;
  return {
    version: 1, status: 'computed', reason: null,
    population: { unit: 'record', total: entries.size, eligible, excluded: no, unresolved, coverage: base ? round3(eligible / base) : null },
    elements: rows,
    output: { denominator, excluded: EXCLUDE_ORDER.filter(k => reasons.has(k)).map(k => ({ reason: k, count: reasons.get(k) })), coverage: eligible ? round3(denominator / eligible) : null },
    refs,
  };
}

function qualityOf(spec) {
  if (!spec || typeof spec !== 'object') return notComputed('no data quality rule for this output');
  if (!Array.isArray(spec.members) || typeof spec.eligible !== 'function' || !Array.isArray(spec.elements) || !spec.elements.length) return notComputed('the output has no data quality rule');
  const ctx = Object.assign({ asOf: spec.asOf }, spec.ctx || {});
  if (spec.unit === 'record') return qualityOfRecords(spec, ctx);
  const yes = [];
  let no = 0, unresolved = 0;
  for (const m of spec.members) {
    let e;
    try { e = spec.eligible(m); } catch (err) { return notComputed('eligibility could not be decided'); }
    if (e === 'yes') yes.push(m); else if (e === 'no') no++; else if (e === 'unknown') unresolved++; else return notComputed('eligibility could not be decided');
  }
  const c = completeness(yes, spec.elements, ctx);
  const required = spec.elements.filter(el => el.required !== false);
  const reasons = new Map();
  let denominator = 0;
  for (const m of yes) {
    let first = null;
    for (const el of required) {
      if (el.appliesTo && !el.appliesTo(m)) continue;
      const mine = (m.records || []).filter(r => matches(r, el));
      const cat = classifyMember(mine.filter(r => !findDuplicates(mine).extras.has(r)), el, ctx);
      if (cat !== 'present' && (first === null || EXCLUDE_ORDER.indexOf(cat) < EXCLUDE_ORDER.indexOf(first))) first = cat;
    }
    if (first === null) denominator++; else reasons.set(first, (reasons.get(first) || 0) + 1);
  }
  const base = yes.length + unresolved;
  return {
    version: 1, status: 'computed', reason: null,
    population: { unit: spec.unit || 'patient', total: spec.members.length, eligible: yes.length, excluded: no, unresolved, coverage: base ? round3(yes.length / base) : null },
    elements: c.elements,
    output: { denominator, excluded: EXCLUDE_ORDER.filter(k => reasons.has(k)).map(k => ({ reason: k, count: reasons.get(k) })), coverage: yes.length ? round3(denominator / yes.length) : null },
    refs: c.refs,
  };
}
function withQuality(result, spec) {
  return Object.assign({}, result, { quality: qualityOf(spec) });
}

module.exports = {
  CODES, CATS, EXCLUDE_ORDER, withQuality, notComputed, findDuplicates, classify, classifyMember, completeness, validateResource, validateBatch, makesInvalid, bounds,




  selftestRecordUnit() {
    const assert = require('assert');
    const asOf = '2026-12-16T00:00:00Z';
    const cond = (id, extra) => ({ resourceType: 'Condition', id, subject: { reference: 'Patient/p1' }, code: { coding: [{ system: 'http://snomed.info/sct', code: '44054006' }] }, onsetDateTime: '2020-01-01', ...extra });
    const med = (id, extra) => ({ resourceType: 'MedicationStatement', id, status: 'active', subject: { reference: 'Patient/p1' }, medicationCodeableConcept: { coding: [{ system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '6809' }] }, effectiveDateTime: '2021-01-01', ...extra });
    const enc = { resourceType: 'Encounter', id: 'e1', status: 'finished', subject: { reference: 'Patient/p1' } };
    const elements = [
      { key: 'problem', label: 'Problems', resource: 'Condition', needs: ['code', 'date'], required: true },
      { key: 'drug', label: 'Drugs', resource: ['MedicationRequest', 'MedicationStatement'], needs: ['code'], required: true },
    ];
    const members = [
      { id: 'p1', records: [cond('c1'), cond('c2', { onsetDateTime: undefined }), cond('c3', { onsetDateTime: 'soon' }), cond('c4', { verificationStatus: { coding: [{ code: 'entered-in-error' }] } }), med('m1'), med('m2', { effectiveDateTime: '2022-01-01' }), med('m2', { effectiveDateTime: '2022-01-01' }), enc] },
      { id: 'p2', records: [cond('c5', { code: { coding: [{ system: 'http://snomed.info/sct', code: '261665006' }] } }), med('m3', { medicationCodeableConcept: { text: 'unnamed' } })] },
    ];
    const q = withQuality({}, { unit: 'record', members, elements, eligible: () => 'yes', asOf }).quality;
    assert.strictEqual(q.population.unit, 'record');
    assert.deepStrictEqual([q.population.total, q.population.eligible, q.population.excluded, q.population.unresolved], [7, 7, 0, 0], 'records of the listed types only: no encounter, no entered-in-error, no copy');
    const pr = q.elements[0], dr = q.elements[1];
    assert.deepStrictEqual([pr.total, pr.present, pr.missing, pr.invalid, pr.unknown, pr.noRecord, pr.conflicting], [4, 1, 1, 1, 1, 0, 0]);
    assert.deepStrictEqual([dr.total, dr.present, dr.missing, dr.duplicated], [3, 2, 1, 1]);
    assert.strictEqual(CATS.filter(k => k !== 'duplicated').reduce((n, k) => n + pr[k], 0), pr.total, 'counts add up to the element total, not to the population');
    assert.deepStrictEqual(q.output, { denominator: 3, excluded: [{ reason: 'invalid', count: 1 }, { reason: 'unknown', count: 1 }, { reason: 'missing', count: 2 }], coverage: 0.429 });
    assert.deepStrictEqual(q.refs['problem.invalid'], [{ resource: 'Condition', id: 'c3' }]);
    assert.deepStrictEqual(q.refs['drug.duplicated'], [{ resource: 'MedicationStatement', id: 'm2' }]);
    // eligibility is asked per record (id, caseId, records); no and unknown are counted apart
    const asked = [];
    const e = withQuality({}, { unit: 'record', members, elements, asOf, eligible: m => { asked.push(m.caseId); return m.id === 'Condition/c1' ? 'no' : m.id === 'Condition/c5' ? 'unknown' : 'yes'; } }).quality;
    assert.deepStrictEqual([e.population.total, e.population.eligible, e.population.excluded, e.population.unresolved, e.population.coverage], [7, 5, 1, 1, 0.833]);
    assert.deepStrictEqual([e.elements[0].total, e.output.denominator], [2, 2]);
    assert.ok(asked.includes('p1') && asked.includes('p2'));
    // an element that is not required does not exclude a record
    const opt = withQuality({}, { unit: 'record', members, asOf, eligible: () => 'yes', elements: [elements[0], { ...elements[1], required: false }] }).quality;
    assert.strictEqual(opt.output.denominator, 4 + 3 - 3, 'usable problems (1) + all drugs (3) = 4 records; excluded problems 3');
    // no records, bad eligibility
    const none = withQuality({}, { unit: 'record', members: [{ id: 'p1', records: [enc] }], elements, asOf, eligible: () => 'yes' }).quality;
    assert.deepStrictEqual([none.status, none.population.total, none.population.coverage, none.output.coverage], ['computed', 0, null, null]);
    assert.strictEqual(withQuality({}, { unit: 'record', members, elements, asOf, eligible: () => 'maybe' }).quality.status, 'not-computed');
    assert.strictEqual(withQuality({}, { unit: 'record', members, elements, asOf, eligible: () => { throw new Error('x'); } }).quality.status, 'not-computed');
  },
  selftestWithQuality() {
    const assert = require('assert');
    const asOf = '2026-12-16T00:00:00Z';
    const obs = (id, extra) => ({ resourceType: 'Observation', id, status: 'final', subject: { reference: 'Patient/p1' }, code: { coding: [{ system: 'http://loinc.org', code: '4548-4' }] }, effectiveDateTime: '2026-01-05T09:00:00Z', valueQuantity: { value: 7.1, unit: '%' }, ...extra });
    const el = { key: 'hba1c', label: 'HbA1c', resource: 'Observation', codes: ['4548-4'], needs: ['value', 'date', 'code'], required: true };
    const members = [
      { id: 'a', age: 50, records: [obs('o1')] }, { id: 'b', age: 60, records: [obs('o2', { valueQuantity: { unit: '%' } })] },
      { id: 'c', age: 70, records: [] }, { id: 'd', age: 30, records: [obs('o3')] },      // d is too young
      { id: 'e', age: null, records: [obs('o4')] },                                          // e: age unknown, unresolved
      { id: 'f', age: 55, records: [obs('o5', { effectiveDateTime: 'soon' })] }, { id: 'g', age: 80, records: [obs('o6'), obs('o7')] },
    ];
    const spec = { unit: 'patient', members, asOf, elements: [el], eligible: m => m.age === null ? 'unknown' : m.age >= 40 ? 'yes' : 'no' };
    const original = { rows: [1, 2] };
    const out = withQuality(original, spec);
    assert.deepStrictEqual(original, { rows: [1, 2] }, 'the result is not changed');
    assert.deepStrictEqual(out.rows, [1, 2]);
    const q = out.quality;
    assert.deepStrictEqual([q.version, q.status, q.reason], [1, 'computed', null]);
    assert.deepStrictEqual(q.population, { unit: 'patient', total: 7, eligible: 5, excluded: 1, unresolved: 1, coverage: 0.833 });
    assert.strictEqual(q.population.total, q.population.eligible + q.population.excluded + q.population.unresolved);
    const r = q.elements[0];
    assert.deepStrictEqual([r.present, r.missing, r.invalid, r.noRecord, r.duplicated], [2, 1, 1, 1, 1]);
    assert.strictEqual(r.present + r.missing + r.invalid + r.noRecord, q.population.eligible);
    assert.deepStrictEqual(q.output, { denominator: 2, excluded: [{ reason: 'invalid', count: 1 }, { reason: 'missing', count: 1 }, { reason: 'noRecord', count: 1 }], coverage: 0.4 });
    assert.deepStrictEqual(q.refs['hba1c.invalid'], [{ resource: 'Observation', id: 'o5' }]);
    // each excluded member is counted once, under the first reason, with two required elements
    const el2 = { key: 'sbp', label: 'Systolic BP', resource: 'Observation', codes: ['8480-6'], needs: ['value'], required: true };
    const two = withQuality({}, { ...spec, elements: [el, el2], eligible: () => 'yes', members: [{ id: 'x', records: [obs('q1', { effectiveDateTime: 'soon' })] }, { id: 'y', records: [obs('q2')] }] }).quality;
    assert.deepStrictEqual(two.output.excluded, [{ reason: 'invalid', count: 1 }, { reason: 'noRecord', count: 1 }]);
    assert.strictEqual(two.output.denominator, 0);
    // an element that is not required does not change the denominator
    const opt = withQuality({}, { ...spec, elements: [el, { ...el2, required: false }], eligible: () => 'yes', members: [{ id: 'y', records: [obs('q2')] }] }).quality;
    assert.strictEqual(opt.output.denominator, 1);
    assert.strictEqual(opt.elements[1].noRecord, 1);
    // nothing to divide by: null, never 0
    const none = withQuality({}, { ...spec, eligible: () => 'no' }).quality;
    assert.deepStrictEqual([none.population.coverage, none.output.coverage, none.output.denominator], [null, null, 0]);
    // not computed: no spec, no rule, a throwing or odd eligibility function
    for (const bad of [undefined, null, {}, { ...spec, elements: [] }, { ...spec, eligible: () => { throw new Error('x'); } }, { ...spec, eligible: () => 'maybe' }]) {
      const n = withQuality({ a: 1 }, bad).quality;
      assert.deepStrictEqual([n.status, typeof n.reason, 'population' in n], ['not-computed', 'string', false]);
    }
  },
  selftestDuplicates() {
    const assert = require('assert');
    const asOf = '2026-12-16T00:00:00Z';
    const obs = (id, extra) => ({ resourceType: 'Observation', id, status: 'final', subject: { reference: 'Patient/p1' }, code: { coding: [{ system: 'http://loinc.org', code: '4548-4' }] }, effectiveDateTime: '2026-01-05T09:00:00Z', valueQuantity: { value: 7.1, unit: '%' }, ...extra });
    // repeated id
    let d = findDuplicates([obs('a'), obs('a', { valueQuantity: { value: 8 } })]);
    assert.deepStrictEqual(d.sets, [{ kind: 'id', keep: { resource: 'Observation', id: 'a' }, extra: [{ resource: 'Observation', id: 'a' }] }]);
    assert.strictEqual(d.count, 1);
    // same content, different ids
    d = findDuplicates([obs('a'), obs('b'), obs('c')]);
    assert.deepStrictEqual(d.sets, [{ kind: 'content', keep: { resource: 'Observation', id: 'a' }, extra: [{ resource: 'Observation', id: 'b' }, { resource: 'Observation', id: 'c' }] }]);
    assert.strictEqual(d.count, 2);
    // not duplicates: other value, other unit, other time, other patient, no date, no code, entered-in-error
    assert.strictEqual(findDuplicates([obs('a'), obs('b', { valueQuantity: { value: 7.2, unit: '%' } })]).count, 0);
    assert.strictEqual(findDuplicates([obs('a'), obs('b', { valueQuantity: { value: 7.1, unit: 'mmol/mol' } })]).count, 0);
    assert.strictEqual(findDuplicates([obs('a'), obs('b', { effectiveDateTime: '2026-01-05T09:01:00Z' })]).count, 0);
    assert.strictEqual(findDuplicates([obs('a'), obs('b', { subject: { reference: 'Patient/p2' } })]).count, 0);
    assert.strictEqual(findDuplicates([obs('a', { effectiveDateTime: undefined }), obs('b', { effectiveDateTime: undefined })]).count, 0, 'no date is never matched');
    assert.strictEqual(findDuplicates([obs('a', { code: { text: 'x' } }), obs('b', { code: { text: 'x' } })]).count, 0, 'no code is never matched');
    assert.strictEqual(findDuplicates([obs('a'), obs('b', { status: 'entered-in-error' })]).count, 0);
    assert.strictEqual(findDuplicates([]).count, 0);
    // input is never changed
    const input = [obs('a'), obs('b')]; const copy = JSON.stringify(input); findDuplicates(input); assert.strictEqual(JSON.stringify(input), copy);
    // completeness: one record of the set counts as present, the rest as duplicated
    const el = { key: 'hba1c', label: 'HbA1c', resource: 'Observation', codes: ['4548-4'], needs: ['value', 'date', 'code'] };
    const c = completeness([{ id: 'm1', records: [obs('a'), obs('b'), obs('c')] }, { id: 'm2', records: [obs('d'), obs('d')] }, { id: 'm3', records: [] }], [el], { asOf });
    const r = c.elements[0];
    assert.deepStrictEqual([r.present, r.noRecord, r.duplicated], [2, 1, 3]);
    assert.strictEqual(CATS.reduce((n, k) => n + r[k], 0), 3, 'duplicated is outside the member sum');
    assert.deepStrictEqual(c.refs['hba1c.duplicated'].map(x => x.id), ['b', 'c', 'd']);
    // a duplicate does not turn present into conflicting
    assert.strictEqual(classifyMember([obs('a'), obs('b')], el, { asOf }), 'present');
  },
  selftestCompleteness() {
    const assert = require('assert');
    const asOf = '2026-12-16T00:00:00Z';
    const L = { system: 'http://loinc.org', code: '4548-4' };
    const obs = (id, extra) => ({ resourceType: 'Observation', id, status: 'final', subject: { reference: 'Patient/p1' }, code: { coding: [L] }, effectiveDateTime: '2026-01-05T09:00:00Z', valueQuantity: { value: 7.1, unit: '%' }, ...extra });
    const el = { key: 'hba1c', label: 'HbA1c', resource: 'Observation', codes: ['http://loinc.org|4548-4'], needs: ['value', 'date', 'code'] };
    const one = rec => classifyMember(rec, el, { asOf });
    assert.strictEqual(one([obs('a')]), 'present');
    assert.strictEqual(one([obs('a', { valueQuantity: { unit: '%' } })]), 'missing');
    assert.strictEqual(one([obs('a', { effectiveDateTime: undefined })]), 'missing');
    assert.strictEqual(one([obs('a', { valueQuantity: undefined, dataAbsentReason: { coding: [{ code: 'asked-declined' }] } })]), 'unknown');
    assert.strictEqual(one([obs('a', { valueQuantity: undefined, valueCodeableConcept: { coding: [{ system: 'http://snomed.info/sct', code: '261665006' }] } })]), 'unknown');
    assert.strictEqual(one([obs('a', { status: 'cancelled' })]), 'notAssessed');
    assert.strictEqual(one([obs('a', { valueQuantity: undefined, dataAbsentReason: { coding: [{ code: 'not-performed' }] } })]), 'notAssessed');
    assert.strictEqual(one([obs('a', { dataAbsentReason: { coding: [{ code: 'not-applicable' }] } })]), 'notApplicable');
    assert.strictEqual(one([obs('a', { valueQuantity: { value: 'high' } })]), 'invalid');
    assert.strictEqual(one([obs('a', { effectiveDateTime: '2027-02-01' })]), 'invalid');
    assert.strictEqual(one([obs('a', { subject: undefined })]), 'invalid');
    assert.strictEqual(one([obs('a'), obs('b', { valueQuantity: { value: 9.0, unit: '%' } })]), 'conflicting');
    assert.strictEqual(one([obs('a'), obs('b')]), 'present', 'same value twice is not a conflict (duplicates are S34.29)');
    assert.strictEqual(one([obs('a'), obs('b', { effectiveDateTime: '2026-02-05T09:00:00Z', valueQuantity: { value: 9 } })]), 'present', 'different dates are not a conflict');
    assert.strictEqual(one([obs('a', { valueQuantity: undefined, status: 'cancelled' }), obs('b')]), 'present', 'the best record wins');
    assert.strictEqual(one([obs('a', { valueQuantity: { unit: '%' } }), obs('b', { status: 'cancelled' })]), 'notAssessed');
    assert.strictEqual(one([]), 'noRecord');
    assert.strictEqual(one([{ resourceType: 'Observation', id: 'x', status: 'final', subject: { reference: 'Patient/p1' }, code: { coding: [{ system: 'http://loinc.org', code: '1' }] } }]), 'noRecord', 'other code is no record, not missing');
    assert.strictEqual(one([obs('a', { status: 'entered-in-error' })]), 'noRecord', 'entered-in-error is dropped, not counted');
    // Patient fields and conflicting birth dates / sex
    const sex = { key: 'sex', label: 'Sex', resource: 'Patient', field: 'gender' }, bd = { key: 'dob', label: 'Birth date', resource: 'Patient', field: 'birthDate' };
    const pat = (id, extra) => ({ resourceType: 'Patient', id, ...extra });
    assert.strictEqual(classifyMember([pat('p1', { gender: 'unknown' })], sex, { asOf }), 'unknown');
    assert.strictEqual(classifyMember([pat('p1', {})], sex, { asOf }), 'missing');
    assert.strictEqual(classifyMember([pat('p1', { birthDate: '1980-05-01' }), pat('p1b', { birthDate: '1981-05-01' })], bd, { asOf }), 'conflicting');
    // a Condition: same code, same date, different status is not judged; different value-less records are present
    // completeness over members: the nine counts add up to the members, refs carry ids only
    const members = [
      { id: 'm1', records: [obs('o1')] }, { id: 'm2', records: [obs('o2', { valueQuantity: { unit: '%' } })] },
      { id: 'm3', records: [obs('o3', { dataAbsentReason: { coding: [{ code: 'masked' }] }, valueQuantity: undefined })] },
      { id: 'm4', records: [obs('o4', { status: 'cancelled' })] }, { id: 'm5', records: [obs('o5', { effectiveDateTime: 'soon' })] },
      { id: 'm6', records: [obs('o6'), obs('o7', { valueQuantity: { value: 5 } })] }, { id: 'm7', records: [obs('o8', { dataAbsentReason: { coding: [{ code: 'not-applicable' }] } })] },
      { id: 'm8', records: [] }, { id: 'm9', records: [obs('o9', { status: 'entered-in-error' })] },
    ];
    const c = completeness(members, [el], { asOf });
    const r = c.elements[0];
    assert.deepStrictEqual([r.present, r.missing, r.unknown, r.notAssessed, r.invalid, r.conflicting, r.notApplicable, r.noRecord, r.duplicated], [1, 1, 1, 1, 1, 1, 1, 2, 0]);
    assert.strictEqual(CATS.reduce((n, k) => n + r[k], 0), members.length);
    assert.deepStrictEqual(c.refs['hba1c.invalid'], [{ resource: 'Observation', id: 'o5' }]);
    assert.deepStrictEqual(c.refs['hba1c.conflicting'].map(x => x.id), ['o6', 'o7']);
    assert.strictEqual(c.dropped, 1);
    assert.ok(!('hba1c.noRecord' in c.refs) && !('hba1c.present' in c.refs));
    const many = Array.from({ length: 60 }, (_, i) => ({ id: 'n' + i, records: [obs('q' + i, { valueQuantity: { unit: '%' } })] }));
    const big = completeness(many, [el], { asOf });
    assert.strictEqual(big.refs['hba1c.missing'].length, 50);
    assert.strictEqual(big.elements[0].truncated, true);
    assert.strictEqual(big.elements[0].missing, 60);
  },
  selftest() {
    const assert = require('assert');
    const asOf = '2026-12-16T00:00:00Z';
    const codes = (r, ctx) => validateResource(r, Object.assign({ asOf }, ctx)).map(i => `${i.code}:${i.path}`);
    const ok = { resourceType: 'Observation', id: 'o1', status: 'final', subject: { reference: 'Patient/p1' },
      code: { coding: [{ system: 'http://loinc.org', code: '4548-4' }] }, effectiveDateTime: '2026-01-05T09:00:00Z', valueQuantity: { value: 7.1, unit: '%' } };
    assert.deepStrictEqual(codes(ok), []);
    // REQUIRED
    assert.deepStrictEqual(codes({}), ['REQUIRED:resourceType', 'REQUIRED:id']);
    assert.deepStrictEqual(codes({ resourceType: 'Observation', id: 'o2' }), ['REQUIRED:subject', 'REQUIRED:status', 'REQUIRED:code']);
    assert.deepStrictEqual(codes({ resourceType: 'MedicationRequest', id: 'm1', status: 'active', subject: { reference: 'Patient/p1' } }), ['REQUIRED:medicationCodeableConcept | medicationReference']);
    assert.deepStrictEqual(codes({ resourceType: 'Immunization', id: 'i1', status: 'completed', patient: { reference: 'Patient/p1' }, vaccineCode: { text: 'flu' } }), []);
    // BAD_DATE: not a date, impossible day, no time zone, future, before birth, period ends before it starts
    for (const d of ['yesterday', '2026-02-30', '2026-01-05T09:00:00', '2027-01-01', '2026-13']) assert.deepStrictEqual(codes({ ...ok, effectiveDateTime: d }), ['BAD_DATE:effectiveDateTime'], d);
    assert.deepStrictEqual(codes({ ...ok, effectiveDateTime: '2026' }), [], 'a year that has started is not in the future');
    assert.deepStrictEqual(codes({ ...ok, effectiveDateTime: '1969-12-31' }, { birthDates: new Map([['p1', '1970-01-01']]) }), ['BAD_DATE:effectiveDateTime']);
    assert.deepStrictEqual(codes({ ...ok, effectiveDateTime: undefined, effectivePeriod: { start: '2026-03-01', end: '2026-02-01' } }), ['BAD_DATE:effectivePeriod']);
    assert.deepStrictEqual(codes({ ...ok, effectiveDateTime: '2027-01-01' }, { asOf: undefined }), [], 'no asOf, no future check');
    // CODE_NO_SYSTEM: reported; text only is not an issue
    assert.deepStrictEqual(codes({ ...ok, code: { coding: [{ code: '4548-4' }] } }), ['CODE_NO_SYSTEM:code.coding[0]']);
    assert.deepStrictEqual(codes({ ...ok, code: { text: 'HbA1c' } }), []);
    // BAD_VALUE
    assert.deepStrictEqual(codes({ ...ok, valueQuantity: { value: '7.1' } }), ['BAD_VALUE:valueQuantity.value']);
    assert.deepStrictEqual(codes({ ...ok, valueQuantity: { value: null } }), ['BAD_VALUE:valueQuantity.value']);
    assert.deepStrictEqual(codes({ ...ok, valueQuantity: { unit: '%' } }), [], 'no value given is not a bad value (completeness, part 2)');
    // BROKEN_REF and batch behaviour
    const patient = { resourceType: 'Patient', id: 'p1', birthDate: '1980-05-01' };
    const batch = validateBatch([patient, ok,
      { ...ok, id: 'o3', subject: { reference: 'Patient/ghost' } },
      { ...ok, id: 'o4', encounter: { reference: 'Encounter/e9' } },
      { ...ok, id: 'o5', effectiveDateTime: '1970-01-01' },
      { ...ok, id: 'o6', code: { coding: [{ code: 'x' }] } },
      { ...ok, id: 'o7', encounter: { reference: 'urn:uuid:1234' } }], { asOf });
    assert.deepStrictEqual(batch.issues.map(i => `${i.ref.id}:${i.code}:${i.path}`),
      ['o3:BROKEN_REF:subject.reference', 'o4:BROKEN_REF:encounter.reference', 'o5:BAD_DATE:effectiveDateTime', 'o6:CODE_NO_SYSTEM:code.coding[0]']);
    assert.deepStrictEqual([...batch.invalid], ['Observation/o5']);   // a broken reference and a code with no system leave the value usable
    assert.deepStrictEqual(batch.issues[0].ref, { resource: 'Observation', id: 'o3' });
    assert.deepStrictEqual([...validateBatch([{ ...ok, subject: undefined }], { asOf }).invalid], ['Observation/o1']);   // missing subject: invalid
    assert.strictEqual(validateBatch([]).issues.length, 0);
    module.exports.selftestCompleteness();
    module.exports.selftestDuplicates();
    module.exports.selftestWithQuality();
    module.exports.selftestRecordUnit();
    console.log('data-quality self-test: ok');
  },
};

if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest();
