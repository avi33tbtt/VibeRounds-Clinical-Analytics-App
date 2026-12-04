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
  '2160-0': [0.1, 15, 'mg/dL'], // creatinine
  '33914-3': [0, 200, 'mL/min/{1.73_m2}'], // eGFR (code used by the case app)
  '18262-6': [20, 400, 'mg/dL'], // LDL (code used by the case app)
  '38483-4': [0.1, 15, 'mg/dL'] // creatinine (code used by the case app)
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
  if (p.overlap !== undefined) {
    if (!(isObj(p.overlap) && combined)) errors.push('overlap is only allowed on a combined profile (with includes) and must be an object');
    else {   // bothControlled / safetyFlag: switches; sharedClasses: drug class names; sharedMonitoring: monitoring item names (both checked against the included profiles by loadProfiles)
      unknownKeys(p.overlap, ['bothControlled', 'sharedClasses', 'sharedMonitoring', 'safetyFlag'], 'overlap', errors);
      for (const f of ['bothControlled', 'safetyFlag']) if (p.overlap[f] !== undefined && typeof p.overlap[f] !== 'boolean') errors.push(`overlap.${f} must be true or false`);
      for (const f of ['sharedClasses', 'sharedMonitoring']) if (p.overlap[f] !== undefined && (!Array.isArray(p.overlap[f]) || !p.overlap[f].length || p.overlap[f].some(x => !nonEmpty(x)))) errors.push(`overlap.${f} must be a non-empty array of names`);
    }
  }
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
      unknownKeys(c, ['lab', 'goal', 'goalThreshold', 'lab2', 'goalThreshold2', 'bands'], 'control', errors);
      if ((c.lab2 === undefined) !== (c.goalThreshold2 === undefined)) errors.push('control.lab2 and control.goalThreshold2 go together (at goal = both labs at goal)');
      else if (c.lab2 !== undefined) {
        if (!labNames.has(c.lab2) || c.lab2 === c.lab) errors.push('control.lab2 must name a different lab in labs');
        if (!thName(c.goalThreshold2)) errors.push('control.goalThreshold2 must name an entry in thresholds');
      }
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
    unknownKeys(s, ['drugClass', 'withDrugClass', 'lab', 'comparator', 'threshold', 'riskGroup', 'message'], w, errors);
    if (s.riskGroup !== undefined) {   // optional: the rule only applies to patients aged at least ageThreshold, or with latest eGFR below egfrThreshold
      if (!isObj(s.riskGroup)) errors.push(`${w}: riskGroup must be an object`);
      else {
        unknownKeys(s.riskGroup, ['ageThreshold', 'egfrThreshold'], `${w}.riskGroup`, errors);
        for (const f of ['ageThreshold', 'egfrThreshold']) if (s.riskGroup[f] !== undefined && !thName(s.riskGroup[f])) errors.push(`${w}.riskGroup.${f} must name an entry in thresholds`);
        if (s.riskGroup.ageThreshold === undefined && s.riskGroup.egfrThreshold === undefined) errors.push(`${w}.riskGroup needs ageThreshold or egfrThreshold`);
      }
    }
    if (!classNames.has(s.drugClass)) errors.push(`${w}: drugClass must name a class in drugClasses`);
    if (s.withDrugClass !== undefined) {   // drug combination rule (for example dual RAAS blockade): no lab, comparator, threshold or riskGroup
      if (!classNames.has(s.withDrugClass) || s.withDrugClass === s.drugClass) errors.push(`${w}: withDrugClass must name a different class in drugClasses`);
      for (const f of ['lab', 'comparator', 'threshold', 'riskGroup']) if (s[f] !== undefined) errors.push(`${w}: ${f} is not allowed with withDrugClass`);
    } else {
      if (!labNames.has(s.lab)) errors.push(`${w}: lab must name a lab in labs`);
      if (!COMPARATORS.includes(s.comparator)) errors.push(`${w}: comparator must be one of ${COMPARATORS.join(' ')}`);
      if (!thName(s.threshold)) errors.push(`${w}: threshold must name an entry in thresholds (no number inline)`);
    }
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
    const o = p.overlap || {};   // overlap names must exist in every included profile
    for (const q of p.resolved) {
      for (const c of o.sharedClasses || []) if (!(q.drugClasses || []).some(d => d.name === c)) throw new Error(`disease-modules/${p.key}.json: overlap.sharedClasses "${c}" is not a drug class of "${q.key}"`);
      for (const m of o.sharedMonitoring || []) if (!(q.monitoring || []).some(x => x.item === m)) throw new Error(`disease-modules/${p.key}.json: overlap.sharedMonitoring "${m}" is not a monitoring item of "${q.key}"`);
      if (o.bothControlled && !q.control) throw new Error(`disease-modules/${p.key}.json: overlap.bothControlled needs "${q.key}" to have a control section`);
    }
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
  // B1: disease-modules/dm2.json
  const dm2 = JSON.parse(fs.readFileSync(path.join(DIR, 'dm2.json'), 'utf8'));
  const rdm2 = validateProfile(dm2);
  ok(rdm2.ok, 'dm2.json validates: ' + JSON.stringify(rdm2.errors));
  ok(dm2.key === 'dm2' && dm2.status === 'demo', 'dm2 key and status');
  ok(Object.values(dm2.thresholds).every(t => t.demo === true), 'every dm2 threshold is demo:true');
  ok(['hba1c', 'egfr', 'uacr', 'ldl'].every(x => dm2.labs.some(l => l.name === x)), 'dm2 has the four labs');
  ok(['metformin', 'sulfonylurea', 'dpp4', 'sglt2i', 'glp1ra', 'insulin', 'statin', 'acei', 'arb'].every(x => dm2.drugClasses.some(d => d.name === x)), 'dm2 has the nine drug classes');
  ok(dm2.monitoring.length === 5 && dm2.safety.length === 4, 'dm2 monitoring and safety counts');
  ok(['CKD', 'Retinopathy', 'Neuropathy', 'Cardiovascular disease'].every(x => dm2.complications.some(c => c.name === x)), 'dm2 complications');
  ok(dm2.safety.filter(x => x.riskGroup).length === 2, 'dm2 insulin and sulfonylurea rules have a riskGroup');
  bad(p => { p.safety[0].riskGroup = { ageThreshold: 'nope' }; }, 'riskGroup.ageThreshold');
  bad(p => { p.safety[0].riskGroup = {}; }, 'riskGroup needs');
  ok(loadProfiles().has('dm2'), 'loader picks up dm2');
  // B2: disease-modules/htn.json
  const htn = JSON.parse(fs.readFileSync(path.join(DIR, 'htn.json'), 'utf8'));
  const rhtn = validateProfile(htn);
  ok(rhtn.ok, 'htn.json validates: ' + JSON.stringify(rhtn.errors));
  ok(htn.key === 'htn' && htn.status === 'demo', 'htn key and status');
  ok(Object.values(htn.thresholds).every(t => t.demo === true), 'every htn threshold is demo:true');
  ok(['sbp', 'dbp', 'potassium', 'creatinine', 'egfr'].every(x => htn.labs.some(l => l.name === x)), 'htn has the five labs');
  ok(['acei', 'arb', 'ccb', 'thiazide', 'betablocker', 'mra'].every(x => htn.drugClasses.some(d => d.name === x)), 'htn has the six drug classes');
  ok(htn.control.lab === 'sbp' && htn.control.lab2 === 'dbp', 'htn control uses systolic and diastolic');
  ok(htn.monitoring.length === 4 && htn.safety.length === 5, 'htn monitoring and safety counts');
  ok(htn.safety.some(x => x.drugClass === 'acei' && x.withDrugClass === 'arb'), 'htn has the dual RAAS rule');
  bad(p => { p.control.lab2 = 'examplelab'; p.control.goalThreshold2 = 'goal'; }, 'different lab');
  bad(p => { p.control.lab2 = 'examplelab'; }, 'go together');
  bad(p => { p.safety[0].withDrugClass = 'exampledrug'; }, 'withDrugClass must name a different class');
  ok(loadProfiles().has('htn'), 'loader picks up htn');
  // B3: disease-modules/dm2-htn.json (the combined profile)
  const both = JSON.parse(fs.readFileSync(path.join(DIR, 'dm2-htn.json'), 'utf8'));
  const rboth = validateProfile(both);
  ok(rboth.ok, 'dm2-htn.json validates: ' + JSON.stringify(rboth.errors));
  ok(both.key === 'dm2-htn' && both.includes.join() === 'dm2,htn', 'dm2-htn includes dm2 and htn');
  const real = loadProfiles();
  ok(real.has('dm2') && real.has('htn') && real.has('dm2-htn'), 'loader picks up dm2, htn and dm2-htn');
  ok(real.get('dm2-htn').resolved.map(x => x.key).join() === 'dm2,htn', 'dm2-htn includes resolve to dm2 then htn');
  ok(!real.get('dm2').resolved, 'a single-disease profile has no resolved list');
  const cbad = (mut, frag) => { const c2 = JSON.parse(JSON.stringify(both)); mut(c2); const r = validateProfile(c2); ok(!r.ok && r.errors.some(e => e.includes(frag)), `combined: expected "${frag}", got ${JSON.stringify(r.errors)}`); };
  cbad(c2 => { c2.overlap.nope = 1; }, 'unknown field "nope"');
  cbad(c2 => { c2.overlap.bothControlled = 'yes'; }, 'true or false');
  cbad(c2 => { c2.overlap.sharedClasses = []; }, 'non-empty array');
  cbad(c2 => { c2.includes = ['dm2', 'dm2-htn']; c2.key = 'dm2-htn'; }, 'itself');
  cbad(c2 => { c2.condition = { codes: [] }; }, 'not allowed in a combined profile');
  const ov = (mut, frag) => {   // loader checks overlap names against the included profiles
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
    for (const f of ['dm2.json', 'htn.json']) fs.copyFileSync(path.join(DIR, f), path.join(d, f));
    const c3 = JSON.parse(JSON.stringify(both)); mut(c3); fs.writeFileSync(path.join(d, 'dm2-htn.json'), JSON.stringify(c3));
    let msg = ''; try { loadProfiles(d); } catch (e) { msg = e.message; }
    ok(msg.includes(frag), `loader should throw "${frag}", got "${msg}"`);
  };
  ov(c3 => { c3.overlap.sharedClasses = ['acei', 'ccb']; }, 'is not a drug class of "dm2"');
  ov(c3 => { c3.overlap.sharedMonitoring = ['Foot exam']; }, 'is not a monitoring item of "htn"');
  ov(c3 => { c3.includes = ['dm2', 'nope']; }, 'no such profile');
  // the real folder must load 
  ok(loadProfiles() instanceof Map, 'real disease-modules/ folder loads');
  console.log(`disease-module selftest: ${n} checks passed`);
}
