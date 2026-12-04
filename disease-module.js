'use strict';
// Disease module, part 1 (task A2): profile validation and loading. No database, no analytics.js (rule R4).
// A disease is a JSON profile in disease-modules/. Prototype, DEMO values only, not for clinical use.
const fs = require('fs');
const path = require('path');

const SCHEMA = 'vibe-rounds-disease-module/1';
const DIR = path.join(__dirname, 'disease-modules');
const KEY_RE = /^[a-z][a-z0-9-]{1,30}$/;
const STATUSES = ['demo', 'reviewed'];
const ANALYTICS = ['overview', 'control', 'treatment', 'monitoring', 'safety', 'complications', 'care_gaps', 'followup', 'overlap'];
const SYSTEMS = ['ICD10', 'SNOMED', 'RXNORM', 'LOINC', 'CPT'];
const COMPARATORS = ['<', '<=', '>', '>='];
// Plausible value range per LOINC (a typo guard, not a clinical limit).
const LOINC_RANGE = {
  '4548-4': [3, 20, '%'],      // HbA1c
  '62238-1': [0, 200, 'mL/min/1.73m2'], // eGFR
  '9318-7': [0, 5000, 'mg/g'], // UACR
  '13457-7': [20, 400, 'mg/dL'], // LDL
  '8480-6': [50, 300, 'mmHg'], // systolic BP
  '8462-4': [30, 200, 'mmHg'], // diastolic BP
  '2823-3': [2, 8, 'mmol/L'],  // potassium
  '2160-0': [0.1, 15, 'mg/dL'] // creatinine
};
const TOP = ['schema', 'key', 'title', 'version', 'status', 'condition', 'labs', 'drugClasses', 'control', 'monitoring', 'safety', 'complications', 'thresholds', 'analytics', 'includes', 'overlap'];
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = v => typeof v === 'string' && v.trim().length > 0;
const isNum = v => typeof v === 'number' && Number.isFinite(v);

// Unknown fields are errors; keys starting with "_" are comments.
function unknownKeys(o, allowed, where, errors) {
  for (const k of Object.keys(o)) if (!k.startsWith('_') && !allowed.includes(k)) errors.push(`${where}: unknown field "${k}"`);
}
function checkCodes(list, where, errors, needOne) {
  if (!Array.isArray(list) || (needOne && !list.length)) { errors.push(`${where}: needs at least one code`); return; }
  list.forEach((c, i) => {
    if (!isObj(c)) return errors.push(`${where}[${i}]: must be an object`);
    unknownKeys(c, ['system', 'code'], `${where}[${i}]`, errors);
    if (!SYSTEMS.includes(c.system)) errors.push(`${where}[${i}]: system must be one of ${SYSTEMS.join(', ')}`);
    if (!nonEmpty(c.code)) errors.push(`${where}[${i}]: code is missing`);
  });
}
function checkArr(p, f, errors, fn) {
  if (p[f] === undefined) return;
  if (!Array.isArray(p[f])) return errors.push(`${f}: must be an array`);
  p[f].forEach((x, i) => (isObj(x) ? fn(x, `${f}[${i}]`) : errors.push(`${f}[${i}]: must be an object`)));
}

function validateProfile(p) {
  const errors = [];
  if (!isObj(p)) return { ok: false, errors: ['profile must be an object'] };
  unknownKeys(p, TOP, 'profile', errors);
  if (p.schema !== SCHEMA) errors.push(`schema must be "${SCHEMA}"`);
  if (typeof p.key !== 'string' || !KEY_RE.test(p.key)) errors.push('key must be lowercase letters, digits or hyphen (2 to 31 chars, starts with a letter)');
  if (!nonEmpty(p.title)) errors.push('title is missing');
  if (!nonEmpty(p.version)) errors.push('version is missing');
  if (!STATUSES.includes(p.status)) errors.push(`status must be one of ${STATUSES.join(', ')}`);
  const combined = Array.isArray(p.includes);
  if (p.includes !== undefined) {
    if (!combined || !p.includes.length || p.includes.some(k => typeof k !== 'string')) errors.push('includes must be a non-empty array of profile keys');
    else if (p.includes.includes(p.key)) errors.push('includes cannot contain the profile itself');
  }
  if (p.overlap !== undefined && !(isObj(p.overlap) && combined)) errors.push('overlap is only allowed on a combined profile (with includes) and must be an object');
  if (combined) {
    for (const f of ['condition', 'labs', 'drugClasses', 'control', 'monitoring', 'safety', 'complications']) if (p[f] !== undefined) errors.push(`${f}: not allowed in a combined profile (it comes from includes)`);
  } else {
    if (!isObj(p.condition)) errors.push('condition is missing');
    else {
      unknownKeys(p.condition, ['codes', 'terms', 'icd10Pattern'], 'condition', errors);
      checkCodes(p.condition.codes, 'condition.codes', errors, true);
      if (p.condition.terms !== undefined && (!Array.isArray(p.condition.terms) || p.condition.terms.some(t => !nonEmpty(t)))) errors.push('condition.terms must be an array of words');
      if (p.condition.icd10Pattern !== undefined && !nonEmpty(p.condition.icd10Pattern)) errors.push('condition.icd10Pattern must be text');
    }
  }
  const th = isObj(p.thresholds) ? p.thresholds : {};
  if (p.thresholds === undefined) { if (!combined) errors.push('thresholds is missing'); }
  else if (!isObj(p.thresholds)) errors.push('thresholds must be an object');
  else for (const [name, t] of Object.entries(p.thresholds)) {
    if (name.startsWith('_')) continue;
    const w = `thresholds.${name}`;
    if (!isObj(t)) { errors.push(`${w}: must be an object {value, demo:true}`); continue; }
    unknownKeys(t, ['value', 'unit', 'loinc', 'demo'], w, errors);
    if (!isNum(t.value)) errors.push(`${w}: value must be a number`);
    if (t.demo !== true && !(p.status === 'reviewed' && t.demo === false)) errors.push(`${w}: demo must be true (demo:false only when status is "reviewed")`);
    if (t.loinc !== undefined) {
      const r = LOINC_RANGE[t.loinc];
      if (!r) errors.push(`${w}: no plausible range known for LOINC ${t.loinc}`);
      else if (isNum(t.value) && (t.value < r[0] || t.value > r[1])) errors.push(`${w}: ${t.value} is outside the plausible range ${r[0]} to ${r[1]} ${r[2]} for LOINC ${t.loinc}`);
    }
  }
  const labNames = new Set(), classNames = new Set();
  checkArr(p, 'labs', errors, (l, w) => {
    unknownKeys(l, ['name', 'loinc', 'unit'], w, errors);
    if (!nonEmpty(l.name)) errors.push(`${w}: name is missing`); else labNames.add(l.name);
    if (!nonEmpty(l.loinc)) errors.push(`${w}: loinc code is missing`);
    else if (!LOINC_RANGE[l.loinc]) errors.push(`${w}: no plausible range known for LOINC ${l.loinc}`);
    if (!nonEmpty(l.unit)) errors.push(`${w}: unit is missing`);
  });
  checkArr(p, 'drugClasses', errors, (d, w) => {
    unknownKeys(d, ['name', 'rxnorm', 'terms'], w, errors);
    if (!nonEmpty(d.name)) errors.push(`${w}: name is missing`); else classNames.add(d.name);
    if (!Array.isArray(d.rxnorm) || !d.rxnorm.length || d.rxnorm.some(c => !nonEmpty(c))) errors.push(`${w}: needs at least one RxNorm code`);
    if (d.terms !== undefined && (!Array.isArray(d.terms) || d.terms.some(t => !nonEmpty(t)))) errors.push(`${w}: terms must be an array of words`);
  });
  const thName = n => nonEmpty(n) && isObj(th[n]);
  if (p.control !== undefined) {
    const c = p.control;
    if (!isObj(c)) errors.push('control: must be an object');
    else {
      unknownKeys(c, ['lab', 'goal', 'goalThreshold', 'bands'], 'control', errors);
      if (!labNames.has(c.lab)) errors.push('control.lab must name a lab in labs');
      if (!['below', 'above'].includes(c.goal)) errors.push('control.goal must be "below" or "above"');
      if (!thName(c.goalThreshold)) errors.push('control.goalThreshold must name an entry in thresholds');
      if (!Array.isArray(c.bands) || !c.bands.length || c.bands.some(b => !nonEmpty(b))) errors.push('control.bands must be a non-empty array of band names');
    }
  }
  checkArr(p, 'monitoring', errors, (m, w) => {
    unknownKeys(m, ['item', 'kind', 'code', 'windowDays'], w, errors);
    if (!nonEmpty(m.item)) errors.push(`${w}: item is missing`);
    if (!['lab', 'procedure'].includes(m.kind)) errors.push(`${w}: kind must be "lab" or "procedure"`);
    if (!nonEmpty(m.code)) errors.push(`${w}: code is missing`);
    if (!isNum(m.windowDays) || m.windowDays < 1 || m.windowDays > 3650) errors.push(`${w}: windowDays must be a number from 1 to 3650`);
  });
  checkArr(p, 'safety', errors, (s, w) => {
    unknownKeys(s, ['drugClass', 'lab', 'comparator', 'threshold', 'message'], w, errors);
    if (!classNames.has(s.drugClass)) errors.push(`${w}: drugClass must name a class in drugClasses`);
    if (!labNames.has(s.lab)) errors.push(`${w}: lab must name a lab in labs`);
    if (!COMPARATORS.includes(s.comparator)) errors.push(`${w}: comparator must be one of ${COMPARATORS.join(' ')}`);
    if (!thName(s.threshold)) errors.push(`${w}: threshold must name an entry in thresholds (no number inline)`);
    if (!nonEmpty(s.message)) errors.push(`${w}: message is missing`);
  });
  checkArr(p, 'complications', errors, (c, w) => {
    unknownKeys(c, ['name', 'codes'], w, errors);
    if (!nonEmpty(c.name)) errors.push(`${w}: name is missing`);
    checkCodes(c.codes, `${w}.codes`, errors, true);
  });
  if (p.analytics !== undefined && (!Array.isArray(p.analytics) || p.analytics.some(a => !ANALYTICS.includes(a)))) errors.push(`analytics must be an array of: ${ANALYTICS.join(', ')}`);
  return { ok: errors.length === 0, errors };
}

// Reads disease-modules/*.json (skips names starting with "_"). Throws on the first invalid file. Resolves includes.
function loadProfiles(dir = DIR) {
  const out = new Map();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort() : [];
  for (const f of files) {
    let p;
    try { p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { throw new Error(`disease-modules/${f}: not valid JSON (${e.message})`); }
    const v = validateProfile(p);
    if (!v.ok) throw new Error(`disease-modules/${f}: invalid profile\n  - ${v.errors.join('\n  - ')}`);
    if (p.key !== f.replace(/\.json$/, '')) throw new Error(`disease-modules/${f}: key "${p.key}" must match the file name`);
    out.set(p.key, p);
  }
  for (const p of out.values()) {
    if (!p.includes) continue;
    p.resolved = p.includes.map(k => {
      const q = out.get(k);
      if (!q) throw new Error(`disease-modules/${p.key}.json: includes "${k}" but no such profile`);
      if (q.includes) throw new Error(`disease-modules/${p.key}.json: includes "${k}", which is itself combined (not allowed)`);
      return q;
    });
  }
  return out;
}

module.exports = { SCHEMA, validateProfile, loadProfiles, LOINC_RANGE };

// ---------------------------------------------------------------- selftest
if (require.main === module && process.argv.includes('--selftest')) {
  const os = require('os');
  const assert = require('assert');
  let n = 0;
  const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
  const tpl = JSON.parse(fs.readFileSync(path.join(DIR, '_template.json'), 'utf8'));
  const base = () => JSON.parse(JSON.stringify(tpl));
  const bad = (mut, frag) => { const p = base(); mut(p); const r = validateProfile(p); ok(!r.ok && r.errors.some(e => e.includes(frag)), `expected error containing "${frag}", got ${JSON.stringify(r.errors)}`); };

  ok(validateProfile(base()).ok, 'template validates: ' + JSON.stringify(validateProfile(base()).errors));
  ok(!validateProfile(null).ok && !validateProfile([]).ok, 'non-object rejected');
  bad(p => { p.extra = 1; }, 'unknown field "extra"');
  bad(p => { p.key = 'Bad Key'; }, 'key must be');
  bad(p => { p.schema = 'x'; }, 'schema must be');
  bad(p => { p.status = 'live'; }, 'status must be');
  bad(p => { p.condition.codes = []; }, 'needs at least one code');
  bad(p => { delete p.condition; }, 'condition is missing');
  bad(p => { p.condition.codes[0].system = 'XYZ'; }, 'system must be');
  bad(p => { delete p.thresholds.goal.demo; }, 'demo must be true');
  bad(p => { p.thresholds.goal.value = 99; }, 'outside the plausible range');
  bad(p => { p.thresholds.goal.value = '7'; }, 'value must be a number');
  bad(p => { p.thresholds.goal.loinc = '0000-0'; }, 'no plausible range');
  bad(p => { p.labs[0].loinc = '0000-0'; }, 'no plausible range');
  bad(p => { p.drugClasses[0].rxnorm = []; }, 'at least one RxNorm');
  bad(p => { p.control.lab = 'nope'; }, 'control.lab');
  bad(p => { p.control.goalThreshold = 'nope'; }, 'control.goalThreshold');
  bad(p => { p.safety[0].threshold = 'nope'; }, 'no number inline');
  bad(p => { p.safety[0].value = 5; }, 'unknown field "value"');
  bad(p => { p.safety[0].comparator = '=='; }, 'comparator must be');
  bad(p => { p.monitoring[0].windowDays = 0; }, 'windowDays');
  bad(p => { p.complications[0].codes = []; }, 'needs at least one code');
  bad(p => { p.analytics = ['nonsense']; }, 'analytics must be');
  bad(p => { p.includes = ['a']; }, 'not allowed in a combined profile');
  const demoFalse = base(); demoFalse.thresholds.goal.demo = false; demoFalse.status = 'reviewed';
  ok(validateProfile(demoFalse).ok, 'demo:false allowed only when reviewed');

  // loader: temp dir with a template, two good profiles, one combined
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
  const put = (name, obj) => fs.writeFileSync(path.join(tmp, name), typeof obj === 'string' ? obj : JSON.stringify(obj));
  const a = base(); a.key = 'aaa';
  const b = base(); b.key = 'bbb';
  const c = { schema: SCHEMA, key: 'aaa-bbb', title: 'Both', version: '0.1.0', status: 'demo', includes: ['aaa', 'bbb'], analytics: ['overlap'] };
  put('_template.json', tpl); put('aaa.json', a); put('bbb.json', b); put('aaa-bbb.json', c);
  const m = loadProfiles(tmp);
  ok(m.size === 3 && !m.has('example'), 'loader skips _template and loads 3 profiles');
  ok(m.get('aaa-bbb').resolved.map(x => x.key).join() === 'aaa,bbb', 'includes resolved in order');
  ok(loadProfiles(path.join(tmp, 'missing')).size === 0, 'missing folder gives an empty set');
  const throws = (setup, frag) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
    const old = tmp; // eslint-disable-line no-unused-vars
    setup(d);
    let msg = ''; try { loadProfiles(d); } catch (e) { msg = e.message; }
    ok(msg.includes(frag), `loader should throw "${frag}", got "${msg}"`);
  };
  const w = (d, name, o) => fs.writeFileSync(path.join(d, name), typeof o === 'string' ? o : JSON.stringify(o));
  throws(d => w(d, 'aaa.json', '{ not json'), 'not valid JSON');
  throws(d => { const x = base(); x.key = 'aaa'; x.extra = 1; w(d, 'aaa.json', x); }, 'unknown field');
  throws(d => { const x = base(); x.key = 'zzz'; w(d, 'aaa.json', x); }, 'must match the file name');
  throws(d => w(d, 'aaa-bbb.json', c), 'no such profile');
  throws(d => { w(d, 'aaa.json', a); w(d, 'x-y.json', { ...c, key: 'x-y', includes: ['aaa-z'] }); w(d, 'aaa-z.json', { ...c, key: 'aaa-z', includes: ['aaa'] }); }, 'itself combined');
  // the real folder must load (only the template exists until phase B)
  ok(loadProfiles() instanceof Map, 'real disease-modules/ folder loads');
  console.log(`disease-module selftest: ${n} checks passed`);
}
