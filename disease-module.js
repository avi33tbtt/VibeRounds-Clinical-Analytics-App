'use strict';
// Disease module, part 1 (task A2): profile validation and loading. No database, no analytics.js (rule R4).
// A disease is a JSON profile in disease-modules/. Prototype, DEMO values only, not for clinical use.
const fs = require('fs');
const path = require('path');
const { BODY_SCHEMA, joinRules } = require('./disease-rules');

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
  '38483-4': [0.1, 15, 'mg/dL'], // creatinine (code used by the case app)
  // S13.07a, for heart failure (demo codes, to be verified against a LOINC release)
  '33762-6': [5, 70000, 'pg/mL'], // NT-proBNP
  '10230-1': [5, 90, '%'], // left ventricular ejection fraction
  '2951-2': [100, 180, 'mmol/L'], // sodium
  // S13.09a, for COPD (demo codes written from memory, to be verified against a LOINC release)
  '19926-5': [10, 100, '%'], // FEV1/FVC ratio
  '20150-9': [5, 150, '%'], // FEV1, percent of predicted
  '59408-5': [50, 100, '%'], // oxygen saturation by pulse oximetry
  '26449-9': [0, 5, '10*3/uL'], // blood eosinophils
  // Owner-approved typo guards for the VCEI diabetes form (demo codes, to be verified against a LOINC release)
  '1558-6': [20, 1000, 'mg/dL'], // fasting glucose
  '29463-7': [1, 400, 'kg'], // body weight
  '8302-2': [30, 250, 'cm'], // body height
  '39156-5': [8, 100, 'kg/m2'] // body mass index
};
// Settings for the synthetic data generator of this disease (synthetic-disease.js, synthetic.js). All demo values, all optional.
//   cohortShare  share of adults (minAge and over) given the condition when this disease is asked for by key
//   drug / attend  chance of a drug class / of a monitoring item, by the name used in the profile
//   typical.<lab>  median and spread (log scale) of the added results of a lab named in `labs` (S13.07a); a lab with no built-in scale is generated only with one.
//                 potassium keeps its own shape.
function checkGenerator(g, errors, labNames) {
  const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v), rate = v => typeof v === 'number' && v >= 0 && v <= 1;
  const pos = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (!obj(g)) return errors.push('generator must be an object');
  for (const k of Object.keys(g)) if (!['cohortShare', 'minAge', 'drug', 'attend', 'typical'].includes(k)) errors.push(`generator: unknown field "${k}"`);
  if (g.cohortShare !== undefined && !rate(g.cohortShare)) errors.push('generator.cohortShare must be a number from 0 to 1');
  if (g.minAge !== undefined && !(Number.isInteger(g.minAge) && g.minAge >= 18 && g.minAge <= 90)) errors.push('generator.minAge must be a whole number from 18 to 90');
  for (const f of ['drug', 'attend']) if (g[f] !== undefined && (!obj(g[f]) || !Object.values(g[f]).every(rate))) errors.push(`generator.${f} must map names to numbers from 0 to 1`);
  if (g.typical !== undefined && (!obj(g.typical) || Object.entries(g.typical).some(([k, t]) => k === 'potassium' || !labNames.includes(k) || !obj(t) || !pos(t.median) || !pos(t.spread) || Object.keys(t).some(f => f !== 'median' && f !== 'spread')))) errors.push('generator.typical may hold only labs named in labs (not potassium), each with a median and a spread above 0');
}

const TOP = ['schema', 'key', 'title', 'version', 'status', 'condition', 'labs', 'drugClasses', 'control', 'monitoring', 'safety', 'complications', 'thresholds', 'analytics', 'includes', 'overlap', 'generator'];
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
  if (p.generator !== undefined) checkGenerator(p.generator, errors, Array.isArray(p.labs) ? p.labs.map(l => l && l.name) : []);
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
    unknownKeys(l, ['name', 'loinc', 'unit', 'terms'], w, errors);
    if (l.terms !== undefined && (!Array.isArray(l.terms) || l.terms.some(t => !nonEmpty(t)))) errors.push(`${w}: terms must be an array of words`);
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
      unknownKeys(c, ['lab', 'goal', 'goalThreshold', 'lab2', 'goalThreshold2', 'bands', 'bandThresholds', 'inclusiveEdges', 'bandThresholds2', 'individualGoal', 'altGoal', 'goalInclusive'], 'control', errors);
      if ((c.lab2 === undefined) !== (c.goalThreshold2 === undefined)) errors.push('control.lab2 and control.goalThreshold2 go together (at goal = both labs at goal)');
      else if (c.lab2 !== undefined) {
        if (!labNames.has(c.lab2) || c.lab2 === c.lab) errors.push('control.lab2 must name a different lab in labs');
        if (!thName(c.goalThreshold2)) errors.push('control.goalThreshold2 must name an entry in thresholds');
      }
      if (!labNames.has(c.lab)) errors.push('control.lab must name a lab in labs');
      if (!['below', 'above'].includes(c.goal)) errors.push('control.goal must be "below" or "above"');
      if (!thName(c.goalThreshold)) errors.push('control.goalThreshold must name an entry in thresholds');
      if (!Array.isArray(c.bands) || !c.bands.length || c.bands.some(b => !nonEmpty(b))) errors.push('control.bands must be a non-empty array of band names');
      else if (c.bandThresholds !== undefined && (!Array.isArray(c.bandThresholds) || c.bandThresholds.length !== c.bands.length - 1 || c.bandThresholds.some(n => !thName(n)))) errors.push('control.bandThresholds must list one threshold name fewer than control.bands, each an entry in thresholds (ascending edges between bands)');
      if (c.goalInclusive !== undefined && (typeof c.goalInclusive !== 'boolean' || c.goal !== 'below')) errors.push('control.goalInclusive must be true or false, and only goes with goal "below" (at goal = at or below the goal value)');
      if (c.inclusiveEdges !== undefined && (!Array.isArray(c.inclusiveEdges) || c.inclusiveEdges.some(n => !(c.bandThresholds || []).includes(n)))) errors.push('control.inclusiveEdges must list names that are in control.bandThresholds (a value equal to such an edge stays in the lower band)');
      if (c.bandThresholds2 !== undefined) {
        if (c.lab2 === undefined) errors.push('control.bandThresholds2 needs control.lab2');
        else if (!Array.isArray(c.bandThresholds2) || c.bandThresholds2.length !== (c.bandThresholds || []).length || c.bandThresholds2.some(n => n !== null && !thName(n))) errors.push('control.bandThresholds2 must have one entry per control.bandThresholds, each null (that band is not reached by the second lab) or an entry in thresholds');
      }
      if (c.individualGoal !== undefined) {
        const g = c.individualGoal;
        if (!isObj(g)) errors.push('control.individualGoal: must be an object');
        else {
          unknownKeys(g, ['relaxedGoalThreshold', 'ageThreshold', 'egfrLab', 'egfrThreshold', 'advancedCkdCodes'], 'control.individualGoal', errors);
          if (c.lab2 !== undefined) errors.push('control.individualGoal is for a single-lab control');
          if (!thName(g.relaxedGoalThreshold)) errors.push('control.individualGoal.relaxedGoalThreshold must name an entry in thresholds');
          if (g.ageThreshold !== undefined && !thName(g.ageThreshold)) errors.push('control.individualGoal.ageThreshold must name an entry in thresholds');
          if (g.egfrLab !== undefined && (!labNames.has(g.egfrLab) || g.egfrLab === c.lab)) errors.push('control.individualGoal.egfrLab must name a lab in labs other than control.lab');
          if ((g.egfrLab === undefined) !== (g.egfrThreshold === undefined)) errors.push('control.individualGoal.egfrLab and egfrThreshold go together');
          else if (g.egfrThreshold !== undefined && !thName(g.egfrThreshold)) errors.push('control.individualGoal.egfrThreshold must name an entry in thresholds');
          if (g.advancedCkdCodes !== undefined) checkCodes(g.advancedCkdCodes, 'control.individualGoal.advancedCkdCodes', errors, true);
          if (g.ageThreshold === undefined && g.egfrLab === undefined && g.advancedCkdCodes === undefined) errors.push('control.individualGoal needs at least one of ageThreshold, egfrLab or advancedCkdCodes');
        }
      }
      if (c.altGoal !== undefined) {
        const g = c.altGoal;
        if (!isObj(g)) errors.push('control.altGoal: must be an object');
        else {
          unknownKeys(g, ['label', 'goalThreshold', 'goalThreshold2'], 'control.altGoal', errors);
          if (!nonEmpty(g.label)) errors.push('control.altGoal.label is missing');
          if (!thName(g.goalThreshold)) errors.push('control.altGoal.goalThreshold must name an entry in thresholds');
          if ((c.lab2 === undefined) !== (g.goalThreshold2 === undefined) || (g.goalThreshold2 !== undefined && !thName(g.goalThreshold2))) errors.push('control.altGoal.goalThreshold2 is needed exactly when control.lab2 is set, and must name an entry in thresholds');
        }
      }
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

// Reads disease-modules/*.json (skips names starting with "_"). Throws on the first invalid file.
// A version 2 file is joined with its rule pack, rules/<key>.rules.json, before the same checks (disease-rules.js).
function readDir(dir) {
  const out = new Map();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort() : [];
  for (const f of files) {
    let p;
    try { p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { throw new Error(`disease-modules/${f}: not valid JSON (${e.message})`); }
    if (p && p.schema === BODY_SCHEMA) {
      const pack = path.join(dir, 'rules', f.replace(/\.json$/, '.rules.json'));
      try { p = joinRules(p, fs.existsSync(pack) ? fs.readFileSync(pack) : undefined); }
      catch (e) { throw new Error(`disease-modules/${f}: ${e.message}`); }
    }
    const v = validateProfile(p);
    if (!v.ok) throw new Error(`disease-modules/${f}: invalid profile\n  - ${v.errors.join('\n  - ')}`);
    if (p.key !== f.replace(/\.json$/, '')) throw new Error(`disease-modules/${f}: key "${p.key}" must match the file name`);
    out.set(p.key, p);
  }
  return out;
}
// Resolves one combined profile against the set; throws in words.
function resolveIncludes(p, out) {
  if (!p.includes) return;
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

// S3.11c2b: built-in files plus installed Marketplace modules that are ON ({ items: [{ item, content }], problems }, as market-active.js active()).
// An installed module with a built-in key replaces it. A bad built-in file still throws; a bad installed module never does: it is left out and said
// in `errors` ([{ id, error }]), and the built-in of that key (if any) stays. A combined module is resolved against the final set.
function loadProfilesChecked(dir = DIR, installed = { items: [], problems: [] }) {
  const base = readDir(dir), extra = new Map();
  for (const k of installed.seeded || []) base.delete(k);   // S13.06b2: a built-in that was seeded as an installed item comes from its installed copy, or not at all when removed or off
  const errors = installed.problems.map(x => ({ id: x.id, error: x.error }));
  const drop = (key, why) => { extra.delete(key); errors.push({ id: key, error: `${why}; left out` }); };
  for (const { item, content } of installed.items) {
    const v = validateProfile(content);
    if (!v.ok) errors.push({ id: item.id, error: `invalid profile (${v.errors[0]}); left out` });
    else if (content.key !== item.id) errors.push({ id: item.id, error: `its key "${content.key}" does not match its id; left out` });
    else extra.set(item.id, content);
  }
  for (;;) {   // each failed pass removes at least one installed module, so this ends
    const out = new Map([...base, ...extra].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    let again = false;
    for (const p of out.values()) {
      try {
        resolveIncludes(p, out);
        if (extra.size) for (const name of p.analytics || []) if (BUILDERS[name]) BUILDERS[name](() => ({}), p);   // trial build: register() must not fail at start
      } catch (e) {
        const guilty = extra.has(p.key) ? [p.key] : (p.includes || []).filter(k => extra.has(k));
        if (!guilty.length) throw e;
        for (const k of guilty) drop(k, e.message);
        again = true; break;
      }
    }
    if (!again) return { profiles: out, errors };
  }
}

// The installed list is read when the server starts, and again by reload() after an install, on, off or remove (task L1).
let started = null;
function startup() {
  if (!started) {
    started = loadProfilesChecked(DIR, require('./market-active').active());
    for (const e of started.errors) console.warn(`[marketplace] module ${e.id}: ${e.error}`);
  }
  return started;
}
// The app's own folder includes the installed modules; any other folder is read as it is.
function loadProfiles(dir = DIR) {
  return dir === DIR ? startup().profiles : loadProfilesChecked(dir).profiles;
}

// ---------------------------------------------------------------- SQL blocks (task C0)
// Shared by every disease analytic. They return CTE text (no leading comma), written against the scoped views
// dx, ob, rx and ref (see VIEWS in analytics.js). `q` is the engine's parameter collector: q.add(value, cast) -> "$n::cast".
// Modes: 'v2' (also v3) = coded, no dates used to filter; 'v4' (also v5) = coded and dated, cut at the as-of date.
const ident = s => String(s).replace(/[^A-Za-z0-9_]/g, '_');
const idOf = key => ident(key);                              // 'dm2-htn' -> 'dm2_htn' (DM-1: underscores)
const partsOf = p => p.resolved || [p];                       // a combined profile reads its included profiles
const dated = mode => mode === 'v4' || mode === 'v5';
const cutDate = col => `${col} IS NOT NULL AND ${col}::date <= (SELECT d FROM ref)`;   // q kept for symmetry

// Text mode (V1, task F5): analytics.js passes its text helpers to register (TXT = text expression per view, POS / NEG = regex builders).
let text = null;
function textMatch(view, terms, q, what) {
  if (!text) throw new Error('disease-module: text mode needs the TXT, POS and NEG helpers');
  if (!terms || !terms.length) throw new Error(`disease-module: ${what} has no text terms`);
  return `(${text.TXT[view]} ~* ${q.add(text.POS(terms), 'text')} AND ${text.TXT[view]} !~* ${q.add(text.NEG(terms), 'text')})`;
}

// SNOMED (and other) codes match exactly; ICD10 codes in a profile are prefixes ("E11.3" matches E11.3x).
function codeMatch(codes, q, col = 'code') {
  const exact = codes.filter(c => c.system !== 'ICD10').map(c => c.code);
  const icd = codes.filter(c => c.system === 'ICD10').map(c => c.code);
  const parts = [];
  if (exact.length) parts.push(`${col} IN (${exact.map(c => q.add(c, 'text')).join(', ')})`);
  for (const c of icd) parts.push(`${col} LIKE ${q.add(c + '%', 'text')}`);
  return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
}

// Patients with the disease. Columns: patient_id (+ index_date in V4 = first dated diagnosis on or before the as-of date).
// V4 counts only dated diagnoses (undated ones are left out). A combined profile needs every included disease;
// its index_date is the latest of their index dates (the day the patient first had both).
function cohortCte(profile, mode, q) {
  const one = (p, name) => `${name} AS (SELECT patient_id${dated(mode) ? ', MIN(onset_date::date) AS index_date' : ''} FROM dx WHERE ${mode === 'v1' ? textMatch('dx', p.condition.terms, q, `condition of "${p.key}"`) : codeMatch(p.condition.codes, q)}${dated(mode) ? ` AND ${cutDate('onset_date')}` : ''} GROUP BY patient_id)`;
  if (!profile.resolved) return one(profile, 'dcohort');
  const names = profile.resolved.map(p => `dc_${idOf(p.key)}`);
  const ctes = profile.resolved.map((p, i) => one(p, names[i]));
  const joins = names.slice(1).map(n => `JOIN ${n} USING (patient_id)`).join(' ');
  const idx = dated(mode) ? `, GREATEST(${names.map(n => `${n}.index_date`).join(', ')}) AS index_date` : '';
  return `${ctes.join(',\n    ')},\n    dcohort AS (SELECT patient_id${idx} FROM ${names[0]} ${joins})`;
}

const labOf = (profile, name) => partsOf(profile).flatMap(p => p.labs || []).find(l => l.name === name);
const classOf = (profile, name) => {
  const found = partsOf(profile).flatMap(p => p.drugClasses || []).filter(d => d.name === name);
  return found.length ? { name, rxnorm: [...new Set(found.flatMap(d => d.rxnorm))], terms: [...new Set(found.flatMap(d => d.terms || []))] } : null;
};

// Latest result per cohort patient for one profile lab. CTE name: lab_<name>. Columns: patient_id, v, d.
// V4: results dated on or before the as-of date. V2: dates do not filter; where a patient has several results the one with
// the latest date is taken (undated last), so "latest" is still defined.
function latestLab(profile, labName, mode, q) {
  const l = labOf(profile, labName);
  if (!l) throw new Error(`disease-module: profile "${profile.key}" has no lab "${labName}"`);
  if (mode === 'v1') return `lab_${ident(labName)} AS (SELECT patient_id, avg(value)::float8 AS v FROM ob WHERE value IS NOT NULL AND patient_id IN (SELECT patient_id FROM dcohort) AND ${textMatch('ob', l.terms, q, `lab "${labName}"`)} GROUP BY patient_id)`;   // no dates in text mode: the mean of all results
  return `lab_${ident(labName)} AS (SELECT DISTINCT ON (patient_id) patient_id, value::float8 AS v, effective_date::date AS d FROM ob WHERE value IS NOT NULL AND patient_id IN (SELECT patient_id FROM dcohort) AND code = ${q.add(l.loinc, 'text')}${dated(mode) ? ` AND ${cutDate('effective_date')}` : ''} ORDER BY patient_id, effective_date DESC NULLS LAST)`;
}

// Cohort patients with a record of a drug class. CTE name: rx_<class>. Columns: patient_id (+ first_date, last_date, n in V4).
function drugUse(profile, className, mode, q) {
  const d = classOf(profile, className);
  if (!d) throw new Error(`disease-module: profile "${profile.key}" has no drug class "${className}"`);
  const match = mode === 'v1' ? textMatch('rx', d.terms, q, `drug class "${className}"`) : `code IN (${d.rxnorm.map(c => q.add(c, 'text')).join(', ')})`;
  const where = `${match} AND patient_id IN (SELECT patient_id FROM dcohort)`;
  return dated(mode)
    ? `rx_${ident(className)} AS (SELECT patient_id, MIN(prescribed_date::date) AS first_date, MAX(prescribed_date::date) AS last_date, COUNT(*)::int AS n FROM rx WHERE ${where} AND ${cutDate('prescribed_date')} GROUP BY patient_id)`
    : `rx_${ident(className)} AS (SELECT DISTINCT patient_id FROM rx WHERE ${where})`;
}

// Every dated result of one profile lab for cohort patients, up to the as-of date (V4 only). CTE name: res_<n>. Columns: patient_id, v, d.
function allResults(profile, labName, q) {
  const l = labOf(profile, labName);
  if (!l) throw new Error(`disease-module: profile "${profile.key}" has no lab "${labName}"`);
  return `res_${ident(labName)} AS (SELECT patient_id, value::float8 AS v, effective_date::date AS d FROM ob WHERE value IS NOT NULL AND patient_id IN (SELECT patient_id FROM dcohort) AND code = ${q.add(l.loinc, 'text')} AND ${cutDate('effective_date')})`;
}

// R6: every analytic shows the thresholds it relies on. A combined profile shows the thresholds of its included profiles.
function thresholdsSection(S, profile, c) {
  const rows = partsOf(profile).flatMap(p => Object.entries(p.thresholds || {}).filter(([k]) => !k.startsWith('_')).map(([k, t]) => [partsOf(profile).length > 1 ? `${p.key}: ${k}` : k, t]));
  return S('thresholds', 'Thresholds used (demo, clinician review needed)', q => {
    if (!rows.length) return `${c.with} SELECT 'none' AS threshold, NULL::float8 AS value, NULL::text AS unit, 'demo' AS status`;
    return `${c.with} SELECT * FROM (VALUES ${rows.map(([k, t]) => `(${q.add(k, 'text')}, ${q.add(t.value, 'float8')}, ${q.add(t.unit || '', 'text')}, ${q.add(t.demo === true ? 'demo' : 'reviewed', 'text')})`).join(', ')}) AS t(threshold, value, unit, status)`;
  });
}

// ---------------------------------------------------------------- analytic builders (one per analytic name; later tasks add more)
// Each returns { title, description, v3, v4 }: v3 serves V2 and V3 (coded, no dates), v4 serves V4 and V5 (coded, dated).
const AGE_EDGES = [40, 60, 75];   // display bands only (under 40, 40-59, 60-74, 75+); not clinical thresholds
const YEAR_EDGES = [1, 5, 10];    // years since diagnosis bands: under 1, 1-4, 5-9, 10+
const bandCase = (col, edges, q, labels) => `CASE ${edges.map((e, i) => `WHEN ${col} < ${q.add(e, 'int')} THEN ${q.add(labels[i], 'text')}`).join(' ')} ELSE ${q.add(labels[edges.length], 'text')} END`;
const AGE_LABELS = ['under 40', '40-59', '60-74', '75+'];
const YEAR_LABELS = ['under 1 year', '1-4 years', '5-9 years', '10+ years'];

// Control spec read from the profile (R6: no number in the SQL builders). Band edges are the thresholds named in control.bandThresholds
// (one fewer than bands, ascending). A value below edge i is in band i; a value at or above the last edge is in the last band. A control
// with a single band has no bandThresholds. Goal "below" means under the goal value, "above" means at or over it. With lab2 (blood
// pressure) a patient is at goal only when both results exist and both are at goal.
function controlSpec(p) {
  const c = p.control;
  if (!c) return null;
  const names = c.bandThresholds || [];
  if (names.length !== c.bands.length - 1) throw new Error(`disease-modules/${p.key}.json: control has ${c.bands.length} bands, so control.bandThresholds must name ${c.bands.length - 1} thresholds`);
  const edges = names.map(n => p.thresholds[n].value);
  if (edges.some((e, i) => i && e <= edges[i - 1])) throw new Error(`disease-modules/${p.key}.json: control.bandThresholds must be in ascending order of value`);
  const th = n => p.thresholds[n].value;
  const inc = names.map(n => (c.inclusiveEdges || []).includes(n));   // inclusive edge: a value equal to the edge stays in the lower band (HbA1c 9.0 is still "8.0 to 9.0", as in the case app)
  const edges2 = c.bandThresholds2 ? c.bandThresholds2.map(n => (n === null ? null : th(n))) : null;   // second lab (blood pressure): the band is the higher of the two readings' bands, as in the case app
  const alt = c.altGoal ? { label: c.altGoal.label, goal1: th(c.altGoal.goalThreshold), goal2: c.lab2 ? th(c.altGoal.goalThreshold2) : null } : null;
  const ind = c.individualGoal ? { relaxed: th(c.individualGoal.relaxedGoalThreshold), age: c.individualGoal.ageThreshold ? th(c.individualGoal.ageThreshold) : null, egfrLab: c.individualGoal.egfrLab || null, egfr: c.individualGoal.egfrThreshold ? th(c.individualGoal.egfrThreshold) : null, codes: c.individualGoal.advancedCkdCodes || null } : null;
  return { c, edges, inc, edges2, alt, ind, goal1: th(c.goalThreshold), goal2: c.lab2 ? th(c.goalThreshold2) : null, op: c.goal === 'below' ? (c.goalInclusive ? '<=' : '<') : '>=' };
}
// Goal rules shared by control and care_gaps (R6: every number comes from the profile).
//  - Per-patient target (control.individualGoal, single-lab control, V2 to V5): the relaxed goal for a patient who is old enough at the as-of date,
//    has a latest eGFR below the line or a coded advanced CKD; the normal goal otherwise (age or eGFR unknown = normal goal). Same rule as the case app.
//  - Alternative goal (control.altGoal, param bpGoal): the profile's other goal pair, for example 140/90 instead of 130/80.
function goalTools(p, sp) {
  const c = sp.c, l2 = c.lab2;
  const useInd = mode => !!sp.ind && mode !== 'v1';
  const goal = (q, v1, v2, a, mode) => {
    const alt = sp.alt && a && a.bpGoal === sp.alt.label ? sp.alt : null, g1 = alt ? alt.goal1 : sp.goal1, g2 = alt ? alt.goal2 : sp.goal2;
    const t1 = mode && useInd(mode) ? `(CASE WHEN ${v1.replace(/\.v$/, '.patient_id')} IN (SELECT patient_id FROM relaxed_pt) THEN ${q.add(sp.ind.relaxed, 'float8')} ELSE ${q.add(g1, 'float8')} END)` : q.add(g1, 'float8');
    return `(${v1} ${sp.op} ${t1}${l2 ? ` AND ${v2} IS NOT NULL AND ${v2} ${sp.op} ${q.add(g2, 'float8')}` : ''})`;
  };
  const indList = (mode, q) => {
    if (!useInd(mode)) return [];
    const g = sp.ind, parts = [];
    if (g.age !== null) parts.push(`extract(year FROM age((SELECT d FROM ref), pp.birth_date)) >= ${q.add(g.age, 'int')}`);
    if (g.egfrLab) parts.push(`c.patient_id IN (SELECT patient_id FROM lab_${ident(g.egfrLab)} WHERE v < ${q.add(g.egfr, 'float8')})`);
    if (g.codes) parts.push(`c.patient_id IN (SELECT patient_id FROM dx WHERE ${codeMatch(g.codes, q)}${dated(mode) ? ` AND ${cutDate('onset_date')}` : ''})`);
    return [...(g.egfrLab ? [latestLab(p, g.egfrLab, mode, q)] : []), `relaxed_pt AS (SELECT c.patient_id FROM dcohort c LEFT JOIN p pp ON pp.patient_id = c.patient_id WHERE ${parts.join(' OR ')})`];
  };
  const altParams = sp.alt ? [{ name: 'bpGoal', label: 'Blood pressure goal', type: 'select', default: '', options: [{ value: '', label: `${sp.goal1}/${sp.goal2} (profile goal)` }, { value: sp.alt.label, label: sp.alt.label }] }] : [];
  return { goal, indList, altParams };
}
const DRILL_CAP = 500;   // same cap as DD_CAP in analytics.js (ids listed per count)
const CONTROL_MONTHS = 12;   // "recent result" window for V4 (a display choice of the analytic, not a clinical threshold)

// Patients flagged by one safety rule of `part` (a single-disease profile, whose thresholds the rule names). Needs CTEs rx_<class> for the rule's
// class(es) and lab_<lab> (and lab_egfr for an eGFR risk group). Lab rule: on the drug class and the latest lab result passes the comparator
// (a missing result never flags); with a riskGroup the patient must also be at least ageThreshold years old at the as-of date, or have a latest
// eGFR below egfrThreshold. Drug combination rule (withDrugClass): a record of both classes.
function safetyFlag(part, r, q) {
  const th = n => part.thresholds[n].value, u = `rx_${ident(r.drugClass)} r`;
  if (r.withDrugClass) return `SELECT r.patient_id FROM ${u} JOIN rx_${ident(r.withDrugClass)} w ON w.patient_id = r.patient_id`;
  const rg = r.riskGroup, parts = [];
  if (rg && rg.ageThreshold !== undefined) parts.push(`extract(year FROM age((SELECT d FROM ref), pp.birth_date)) >= ${q.add(th(rg.ageThreshold), 'int')}`);
  if (rg && rg.egfrThreshold !== undefined) parts.push(`r.patient_id IN (SELECT patient_id FROM lab_egfr WHERE v < ${q.add(th(rg.egfrThreshold), 'float8')})`);
  return `SELECT r.patient_id FROM ${u} JOIN lab_${ident(r.lab)} l ON l.patient_id = r.patient_id${rg && rg.ageThreshold !== undefined ? ' JOIN p pp ON pp.patient_id = r.patient_id' : ''} WHERE l.v ${r.comparator} ${q.add(th(r.threshold), 'float8')}${parts.length ? ` AND (${parts.join(' OR ')})` : ''}`;
}

// Catalog polish (C9). Param: pick one drug class where the profile has more than one (an unknown or empty value means all classes).
const classParam = (names, label) => names.length > 1 ? [{ name: 'drugClass', label, type: 'select', default: '', options: [{ value: '', label: 'All classes' }, ...names.map(n => ({ value: n, label: n }))] }] : [];
const DEMO_SENTENCE = ' Demo thresholds, clinician review needed.';
const METHOD_NOTE = ' Modes: V2 uses coded records and no dates (V3 runs the same query); V4 uses coded records with dates, cut at the as-of date (V5 runs the same query); text mode (V1) is not offered.' + DEMO_SENTENCE;

// True when the condition and every named drug class and lab have text terms (needed for text mode).
const hasTerms = (p, classes, labs) => partsOf(p).every(x => (x.condition.terms || []).length) && classes.every(n => (classOf(p, n).terms || []).length) && labs.every(n => (labOf(p, n).terms || []).length);
const TEXT_NOTE = ' Modes: V1 finds the condition, drugs and results in text (no codes, no dates; simple negations only, so a term such as "diabetes" also matches other types; a result is the mean of all values); V2 uses coded records and no dates (V3 runs the same query); V4 uses coded records with dates, cut at the as-of date (V5 runs the same query).' + DEMO_SENTENCE;

const BUILDERS = {
  overview(S, p) {
    const comps = partsOf(p).flatMap(x => x.complications || []);
    const sec = mode => (a, c) => {
      const d = dated(mode);
      const out = [
        S('denominator', `Patients with ${p.title}`, q => `${c.with}, ${cohortCte(p, mode, q)}\n    SELECT count(*)::int AS patients${d ? ', min(index_date)::text AS first_index_date, max(index_date)::text AS last_index_date' : ''} FROM dcohort`),
        S('age_sex', 'Patients by age band and sex (age at the as-of date)', q => `${c.with}, ${cohortCte(p, mode, q)}\n    SELECT ${bandCase('extract(year FROM age((SELECT d FROM ref), p.birth_date))', AGE_EDGES, q, AGE_LABELS)} AS age_band, p.gender, count(*)::int AS patients FROM dcohort JOIN p USING (patient_id) GROUP BY 1, 2 ORDER BY 1, 2`),
        S('comorbidity', 'Listed complications per patient (0, 1, 2, 3 or more)', q => {
          if (!comps.length) return `${c.with}, ${cohortCte(p, mode, q)}\n    SELECT 'none listed in profile' AS complications, count(*)::int AS patients FROM dcohort`;
          const flags = comps.map(k => `SELECT DISTINCT patient_id, ${q.add(k.name, 'text')} AS comp FROM dx WHERE ${codeMatch(k.codes, q)}${d ? ` AND ${cutDate('onset_date')}` : ''}`).join('\n      UNION\n      ');
          return `${c.with}, ${cohortCte(p, mode, q)},\n    cc AS (SELECT patient_id, count(DISTINCT comp)::int AS n FROM (${flags}) f WHERE patient_id IN (SELECT patient_id FROM dcohort) GROUP BY patient_id)\n    SELECT CASE WHEN COALESCE(cc.n, 0) >= 3 THEN '3 or more' ELSE COALESCE(cc.n, 0)::text END AS complications, count(*)::int AS patients FROM dcohort LEFT JOIN cc USING (patient_id) GROUP BY 1 ORDER BY 1`;
        })
      ];
      if (d) {
        out.push(
          S('new_cases_per_year', 'New cases per year (year of first dated diagnosis)', q => `${c.with}, ${cohortCte(p, mode, q)}\n    SELECT extract(year FROM index_date)::int AS year, count(*)::int AS new_cases FROM dcohort GROUP BY 1 ORDER BY 1`),
          S('years_since_diagnosis', 'Years since diagnosis at the as-of date', q => `${c.with}, ${cohortCte(p, mode, q)}\n    SELECT ${bandCase('extract(year FROM age((SELECT d FROM ref), index_date))', YEAR_EDGES, q, YEAR_LABELS)} AS since_diagnosis, count(*)::int AS patients FROM dcohort GROUP BY 1 ORDER BY min(index_date) DESC`)
        );
      }
      out.push(thresholdsSection(S, p, c));
      return out;
    };
    return {
      title: `${p.title}: overview`,
      description: `Patients with ${p.title} (coded diagnosis${p.resolved ? 's, all of them' : ''}): how many, by age band and sex, and how many of the profile's listed complications each has. V2 counts any coded record. V4 counts only dated records up to the as-of date and adds new cases per year and years since diagnosis. Demo thresholds, clinician review needed.`,
      v3: sec('v2'), v4: sec('v4')
    };
  },
  control(S, p) {
    const sp = controlSpec(p);
    if (!sp) return null;
    const c = sp.c, l1 = c.lab, l2 = c.lab2, A = `lab_${ident(l1)}`, B = l2 ? `lab_${ident(l2)}` : null;
    const { goal, indList, altParams } = goalTools(p, sp);
    const indCtes = (mode, q) => indList(mode, q).map(x => `,\n    ${x}`).join('');
    const pct = (n, d) => `round(100.0 * ${n} / NULLIF(${d}, 0), 1)::float8`;
    const head = (mode, q, c0) => `${c0.with}, ${cohortCte(p, mode, q)},\n    ${latestLab(p, l1, mode, q)}${l2 ? `,\n    ${latestLab(p, l2, mode, q)}` : ''}${indCtes(mode, q)}`;
    const join = extra => `${A} a${l2 ? ` LEFT JOIN ${B} b ON b.patient_id = a.patient_id${extra ? extra() : ''}` : ''}`;   // extra is a function so its parameter is only added when it is used
    const sec = mode => (a, c0) => {
      const d = dated(mode);
      const out = [
        S('bands', `Patients by ${l1} band (${mode === 'v1' ? 'mean of all results, found in text' : `latest result${d ? ' up to the as-of date' : ''}`})`, q => {
          const cases = sp.edges.map((e, i) => `WHEN a.v ${sp.inc[i] ? '<=' : '<'} ${q.add(e, 'float8')} THEN ${i}`).join(' ');
          // second lab (blood pressure): band by the higher of the two readings; a missing second reading counts as band 0
          const cases2 = sp.edges2 ? sp.edges2.map((e, i) => [e, i]).filter(([e]) => e !== null).reverse().map(([e, i]) => `WHEN b.v >= ${q.add(e, 'float8')} THEN ${i + 1}`).join(' ') : '';
          const bandNo = sp.edges2 ? `GREATEST(CASE ${cases} ELSE ${sp.edges.length} END, CASE ${cases2} ELSE 0 END)` : `CASE ${cases} ELSE ${sp.edges.length} END`;
          return `${head(mode, q, c0)}\n    SELECT band, patients FROM (\n      SELECT band_no AS ord, (ARRAY[${c.bands.map(b => q.add(b, 'text')).join(', ')}]::text[])[band_no + 1] AS band, count(*)::int AS patients FROM (SELECT ${bandNo} AS band_no FROM ${join()}) x GROUP BY band_no\n      UNION ALL SELECT 999, 'no result', count(*)::int FROM dcohort WHERE patient_id NOT IN (SELECT patient_id FROM ${A})) t WHERE patients > 0 ORDER BY ord`;
        }),
        S('at_goal', `Patients at goal${l2 ? ' (both readings)' : ''} (${mode === 'v1' ? 'mean of all results, found in text' : `latest result${d ? ' up to the as-of date' : ''}`})`, q => `${head(mode, q, c0)}\n    SELECT (SELECT count(*) FROM dcohort)::int AS cohort, count(*)::int AS with_result, count(*) FILTER (WHERE ${goal(q, 'a.v', 'b.v', a, mode)})::int AS at_goal, ${pct(`count(*) FILTER (WHERE ${goal(q, 'a.v', 'b.v', a, mode)})`, 'count(*)')} AS pct_at_goal FROM ${join()}`)
      ];
      if (d) {
        const win = q => `(SELECT d FROM ref) - (${q.add(CONTROL_MONTHS, 'int')} * INTERVAL '1 month')`;
        out.push(
          S('recent', `Patients with a ${l1} result in the last ${CONTROL_MONTHS} months before the as-of date`, q => `${head(mode, q, c0)}\n    SELECT (SELECT count(*) FROM dcohort)::int AS cohort, count(*)::int AS with_recent_result, count(*) FILTER (WHERE ${goal(q, 'a.v', 'b.v', a, mode)})::int AS at_goal, ${pct(`count(*) FILTER (WHERE ${goal(q, 'a.v', 'b.v', a, mode)})`, 'count(*)')} AS pct_at_goal, ((SELECT count(*) FROM dcohort) - count(*))::int AS without_recent_result FROM ${join(() => ` AND b.d > ${win(q)}`)} WHERE a.d > ${win(q)}`),
          S('control_by_year', `Control rate by year (last ${l1} result of each patient in that year)`, q => `${c0.with}, ${cohortCte(p, mode, q)},\n    ${allResults(p, l1, q)}${l2 ? `,\n    ${allResults(p, l2, q)}` : ''}${indCtes(mode, q)},\n    y1 AS (SELECT DISTINCT ON (patient_id, extract(year FROM d)) patient_id, extract(year FROM d)::int AS yr, v FROM res_${ident(l1)} ORDER BY patient_id, extract(year FROM d), d DESC)${l2 ? `,\n    y2 AS (SELECT DISTINCT ON (patient_id, extract(year FROM d)) patient_id, extract(year FROM d)::int AS yr, v FROM res_${ident(l2)} ORDER BY patient_id, extract(year FROM d), d DESC)` : ''}\n    SELECT a.yr AS year, count(*)::int AS patients_tested, count(*) FILTER (WHERE ${goal(q, 'a.v', 'b.v', a, mode)})::int AS at_goal, ${pct(`count(*) FILTER (WHERE ${goal(q, 'a.v', 'b.v', a, mode)})`, 'count(*)')} AS pct_at_goal FROM y1 a${l2 ? ' LEFT JOIN y2 b ON b.patient_id = a.patient_id AND b.yr = a.yr' : ''} GROUP BY a.yr ORDER BY a.yr`),
          S('days_between_tests', `Days between ${l1} tests`, q => `${c0.with}, ${cohortCte(p, mode, q)},\n    ${allResults(p, l1, q)},\n    g AS (SELECT patient_id, d - lag(d) OVER (PARTITION BY patient_id ORDER BY d) AS gap FROM (SELECT DISTINCT patient_id, d FROM res_${ident(l1)}) r)\n    SELECT count(DISTINCT patient_id) FILTER (WHERE gap IS NOT NULL)::int AS patients_with_2_or_more_tests, count(gap)::int AS intervals, round(avg(gap)::numeric, 1)::float8 AS mean_days, (percentile_cont(0.5) WITHIN GROUP (ORDER BY gap::float8))::float8 AS median_days FROM g`)
        );
      }
      out.push(thresholdsSection(S, p, c0));
      return out;
    };
    return {
      title: `${p.title}: control`,
      params: altParams,
      description: `How well ${p.title} is controlled, from the latest ${l1}${l2 ? ` and ${l2}` : ''} result of each patient: bands (by ${l1}), the share at goal${l2 ? ' (both readings must be at goal; a missing second reading counts as not at goal)' : ''}, and patients with no result. V2 uses the latest dated result with no date cut. V4 cuts at the as-of date and adds results in the last ${CONTROL_MONTHS} months, control rate by year and days between tests. Goals and band edges come from the profile (demo, clinician review needed).`,
      v1: text && hasTerms(p, [], [c.lab, c.lab2].filter(Boolean)) ? sec('v1') : undefined,
      v3: sec('v2'), v4: sec('v4')
    };
  },
  treatment(S, p) {
    const classes = p.drugClasses || [];
    if (!classes.length) return null;
    const sec = mode => (a, c0) => {
      const d = dated(mode);
      const pick = a && a.drugClass ? classes.map((k, i) => [k, i]).filter(([k]) => k.name === a.drugClass) : [];
      const shown = pick.length ? pick : classes.map((k, i) => [k, i]);   // param drugClass: the by_class table shows only that class (the other sections still use every class)
      // one rx_<class> CTE per profile drug class, then pc = one row per patient and class (ord = position in the profile)
      const head = q => `${c0.with}, ${cohortCte(p, mode, q)},\n    ${classes.map(k => drugUse(p, k.name, mode, q)).join(',\n    ')},\n    pc AS (${classes.map((k, i) => `SELECT patient_id, ${q.add(k.name, 'text')} AS cls, ${i} AS ord${d ? ', first_date' : ''} FROM rx_${ident(k.name)}`).join(' UNION ALL ')})`;
      const perPatient = ',\n    k AS (SELECT c.patient_id, count(pc.cls)::int AS n FROM dcohort c LEFT JOIN pc ON pc.patient_id = c.patient_id GROUP BY c.patient_id)';
      const out = [
        S('by_class', 'Patients on each drug class (any record' + (d ? ' up to the as-of date)' : ')'), q => `${head(q)}\n    SELECT v.cls AS drug_class, count(pc.patient_id)::int AS patients, round(100.0 * count(pc.patient_id) / NULLIF((SELECT count(*) FROM dcohort), 0), 1)::float8 AS pct_of_cohort FROM (VALUES ${shown.map(([k, i]) => `(${q.add(k.name, 'text')}, ${i})`).join(', ')}) v(cls, ord) LEFT JOIN pc ON pc.ord = v.ord GROUP BY v.cls, v.ord ORDER BY v.ord`),
        S('classes_per_patient', 'Number of drug classes per patient (0, 1, 2, 3 or more)', q => `${head(q)}${perPatient}\n    SELECT CASE WHEN n >= 3 THEN '3 or more' ELSE n::text END AS classes, count(*)::int AS patients FROM k GROUP BY 1 ORDER BY 1`),
        S('regimen', 'No drug, monotherapy or combination (2 or more classes ever recorded, not necessarily at the same time)', q => `${head(q)}${perPatient}\n    SELECT CASE WHEN n = 0 THEN 'no drug' WHEN n = 1 THEN 'monotherapy' ELSE 'combination' END AS regimen, count(*)::int AS patients FROM k GROUP BY 1 ORDER BY min(n)`)
      ];
      if (d) {
        const first = ',\n    f AS (SELECT DISTINCT ON (patient_id) patient_id, cls, first_date FROM pc ORDER BY patient_id, first_date, ord)';
        out.push(
          S('first_class', 'First drug class started (a tie on the same day goes to the class listed first in the profile)', q => `${head(q)}${first}\n    SELECT cls AS first_drug_class, count(*)::int AS patients FROM f GROUP BY cls ORDER BY count(*) DESC, cls`),
          S('days_to_first_drug', 'Days from diagnosis to the first drug (patients who started on or after the diagnosis date; earlier starts are counted separately)', q => `${head(q)}${first}\n    SELECT count(*)::int AS patients_with_drug, count(*) FILTER (WHERE days < 0)::int AS started_before_diagnosis, round((avg(days) FILTER (WHERE days >= 0))::numeric, 1)::float8 AS mean_days, (percentile_cont(0.5) WITHIN GROUP (ORDER BY days::float8) FILTER (WHERE days >= 0))::float8 AS median_days FROM (SELECT f.first_date - c.index_date AS days FROM f JOIN dcohort c USING (patient_id)) x`)
        );
      }
      out.push(thresholdsSection(S, p, c0));
      return out;
    };
    return {
      title: `${p.title}: treatment`,
      params: classParam(classes.map(k => k.name), 'Drug class (by-class table shows only this class)'),
      description: `Drug treatment in ${p.title} by the profile's drug classes: patients per class, number of classes per patient, and no drug / monotherapy / combination. A class counts when a coded prescription record exists (not that the patient is on it today), so combination means 2 or more classes ever recorded. V2 uses any record. V4 cuts at the as-of date and adds the first class started and days from diagnosis to the first drug. Demo thresholds, clinician review needed.`,
      v1: text && hasTerms(p, classes.map(k => k.name), []) ? sec('v1') : undefined,
      v3: sec('v2'), v4: sec('v4')
    };
  },
  monitoring(S, p) {
    const items = p.monitoring || [];
    if (!items.length) return null;
    const TBL = { lab: ['ob', 'effective_date'], procedure: ['pr', 'performed_date'] };   // where each kind of item is recorded
    const sec = mode => (a, c0) => {
      const d = dated(mode);
      const per = (m, i, q) => {
        const [t, col] = TBL[m.kind], base = `FROM ${t} WHERE code = ${q.add(m.code, 'text')} AND patient_id IN (SELECT patient_id FROM dcohort)`;
        const head = `SELECT ${i} AS ord, ${q.add(m.item, 'text')} AS item, ${q.add(m.kind, 'text')} AS kind`;
        return d
          ? `${head}, ${q.add(m.windowDays, 'int')} AS window_days, count(DISTINCT patient_id) FILTER (WHERE ${col}::date > (SELECT d FROM ref)::date - ${q.add(m.windowDays, 'int')})::int AS patients_done_in_window, count(DISTINCT patient_id)::int AS patients_done_ever ${base} AND ${cutDate(col)}`
          : `${head}, count(DISTINCT patient_id)::int AS patients_done ${base}`;
      };
      const pc = n => `round(100.0 * ${n} / NULLIF((SELECT count(*) FROM dcohort), 0), 1)::float8`;
      return [
        S('items', d ? 'Monitoring items done in their window before the as-of date (share of the cohort)' : 'Monitoring items ever recorded (share of the cohort)', q => {
          const union = items.map((m, i) => per(m, i, q)).join('\n      UNION ALL ');
          return `${c0.with}, ${cohortCte(p, mode, q)}\n    SELECT item, kind, ${d ? `window_days, patients_done_in_window, ${pc('patients_done_in_window')} AS pct_in_window, patients_done_ever, ${pc('patients_done_ever')} AS pct_ever` : `patients_done, ${pc('patients_done')} AS pct_done`} FROM (\n      ${union}) t ORDER BY ord`;
        }),
        thresholdsSection(S, p, c0)
      ];
    };
    return {
      title: `${p.title}: monitoring`,
      description: `Share of ${p.title} patients with each monitoring item of the profile (labs and procedures) recorded. V2 counts an item if it was ever recorded. V4 counts it only within the item's window (in days, from the profile) before the as-of date, and also shows how many had it recorded at any time up to the as-of date. Demo thresholds, clinician review needed.`,
      v3: sec('v2'), v4: sec('v4')
    };
  },
  safety(S, p) {
    const allRules = p.safety || [];
    if (!allRules.length) return null;
    const classesOf = rs => [...new Set(rs.flatMap(r => [r.drugClass, r.withDrugClass]).filter(Boolean))];
    const labsOf = rs => [...new Set(rs.flatMap(r => [r.lab, r.riskGroup && r.riskGroup.egfrThreshold !== undefined ? 'egfr' : null]).filter(Boolean))];   // a riskGroup eGFR test reads the profile lab named egfr
    const flag = (r, q) => safetyFlag(p, r, q);
    const sec = mode => (a, c0) => {
      const only = a && a.drugClass ? allRules.filter(r => r.drugClass === a.drugClass || r.withDrugClass === a.drugClass) : allRules;   // param drugClass: rules that involve that class
      const rules = only.length ? only : allRules, classes = classesOf(rules), labs = labsOf(rules);
      const head = q => `${c0.with}, ${cohortCte(p, mode, q)},\n    ${[...classes.map(k => drugUse(p, k, mode, q)), ...labs.map(l => latestLab(p, l, mode, q))].join(',\n    ')}`;
      const pc = n => `round(100.0 * ${n} / NULLIF((SELECT count(*) FROM dcohort), 0), 1)::float8`;
      return [
        S('by_rule', `Patients flagged by each safety rule (drug class record plus the latest lab result${dated(mode) ? ' up to the as-of date' : ''}; a missing result never flags)`, q => {
          const rows = rules.map((r, i) => `SELECT ${i} AS ord, ${q.add(r.message, 'text')} AS rule, ${q.add(r.drugClass, 'text')} AS drug_class, (SELECT count(*) FROM rx_${ident(r.drugClass)})::int AS patients_on_drug_class, (SELECT count(*) FROM (${flag(r, q)}) x)::int AS patients_flagged`).join('\n      UNION ALL ');
          return `${head(q)}\n    SELECT rule, drug_class, patients_on_drug_class, patients_flagged, ${pc('patients_flagged')} AS pct_of_cohort, round(100.0 * patients_flagged / NULLIF(patients_on_drug_class, 0), 1)::float8 AS pct_of_drug_users FROM (\n      ${rows}) t ORDER BY ord`;
        }),
        S('any_flag', 'Patients flagged by at least one rule', q => `${head(q)}\n    SELECT (SELECT count(*) FROM dcohort)::int AS cohort, count(DISTINCT patient_id)::int AS patients_flagged, ${pc('count(DISTINCT patient_id)')} AS pct_of_cohort FROM (${rules.map(r => flag(r, q)).join('\n      UNION ALL ')}) f`),
        thresholdsSection(S, p, c0)
      ];
    };
    return {
      title: `${p.title}: safety`,
      params: classParam(classesOf(allRules), 'Drug class (show only the rules that involve it)'),
      description: `Patients in the ${p.title} cohort flagged by each safety rule of the profile: a drug class record together with a latest lab result that passes the rule's comparator (some rules apply only to an age or eGFR risk group), or two drug classes recorded together. A patient with no result for the lab is never flagged. V2 uses the latest dated result with no date cut. V4 cuts drugs and labs at the as-of date. Rules and thresholds come from the profile (demo, clinician review needed).`,
      v3: sec('v2'), v4: sec('v4')
    };
  },
  complications(S, p) {
    const comps = p.complications || [];
    if (!comps.length) return null;
    const sec = mode => (a, c0) => {
      const d = dated(mode);
      // cc = one row per cohort patient and complication (ord = position in the profile); V4 counts only dated records up to the as-of date
      const head = q => `${c0.with}, ${cohortCte(p, mode, q)},\n    cc AS (${comps.map((k, i) => `SELECT DISTINCT patient_id, ${i} AS ord FROM dx WHERE ${codeMatch(k.codes, q)}${d ? ` AND ${cutDate('onset_date')}` : ''} AND patient_id IN (SELECT patient_id FROM dcohort)`).join(' UNION ALL ')})`;
      const names = q => `(VALUES ${comps.map((k, i) => `(${q.add(k.name, 'text')}, ${i})`).join(', ')}) v(comp, ord)`;
      return [
        S('prevalence', `Patients with each listed complication (coded record${d ? ' up to the as-of date' : ''}, share of the cohort)`, q => `${head(q)}\n    SELECT v.comp AS complication, count(cc.patient_id)::int AS patients, round(100.0 * count(cc.patient_id) / NULLIF((SELECT count(*) FROM dcohort), 0), 1)::float8 AS pct_of_cohort FROM ${names(q)} LEFT JOIN cc ON cc.ord = v.ord GROUP BY v.comp, v.ord ORDER BY v.ord`),
        S('by_age_band', 'Complications by age band (age at the as-of date; patients without a birth date are left out)', q => {
          const cases = AGE_EDGES.map((e, i) => `WHEN a < ${q.add(e, 'int')} THEN ${i}`).join(' ');
          return `${head(q)},\n    ages AS (SELECT patient_id, CASE ${cases} ELSE ${AGE_EDGES.length} END AS band_no FROM (SELECT patient_id, extract(year FROM age((SELECT d FROM ref), p.birth_date)) AS a FROM dcohort JOIN p USING (patient_id) WHERE p.birth_date IS NOT NULL) x),\n    bt AS (SELECT band_no, count(*)::int AS n FROM ages GROUP BY band_no)\n    SELECT (ARRAY[${AGE_LABELS.map(l => q.add(l, 'text')).join(', ')}]::text[])[bt.band_no + 1] AS age_band, v.comp AS complication, count(cc.patient_id)::int AS patients_with, bt.n AS band_patients, round(100.0 * count(cc.patient_id) / bt.n, 1)::float8 AS pct_of_band FROM bt CROSS JOIN ${names(q)} LEFT JOIN ages ag ON ag.band_no = bt.band_no LEFT JOIN cc ON cc.patient_id = ag.patient_id AND cc.ord = v.ord GROUP BY bt.band_no, bt.n, v.comp, v.ord ORDER BY bt.band_no, v.ord`;
        }),
        thresholdsSection(S, p, c0)
      ];
    };
    return {
      title: `${p.title}: complications`,
      description: `How common each complication listed in the ${p.title} profile is among the cohort, overall and by age band (under 40, 40-59, 60-74, 75+, age at the as-of date). A complication counts when a coded diagnosis record exists. V2 counts any coded record. V4 counts only dated records up to the as-of date. Demo thresholds, clinician review needed.`,
      v3: sec('v2'), v4: sec('v4')
    };
  },
  care_gaps(S, p) {
    const sp = controlSpec(p);
    if (!sp) return null;
    const c = sp.c, l1 = c.lab, l2 = c.lab2, A = `lab_${ident(l1)}`, B = l2 ? `lab_${ident(l2)}` : null;
    const classes = p.drugClasses || [];
    const minDays = p.thresholds.inertiaMinDays ? p.thresholds.inertiaMinDays.value : 0;   // time to act after the second above-goal result (profile threshold; none = 0)
    const { goal, indList, altParams } = goalTools(p, sp);
    const win = q => `(SELECT d FROM ref) - (${q.add(CONTROL_MONTHS, 'int')} * INTERVAL '1 month')`;
    // Gaps (ord, label, SQL of the patients in the gap as columns patient_id, ord). "Above goal" uses the control rule of the profile on the
    // latest result (blood pressure: both readings). V2 has no dates, so it only knows above goal and never tested.
    const gaps = mode => {
      const d = dated(mode), out = [{ label: `Latest ${l1} result above goal${l2 ? ' (either reading)' : ''}`, sql: (q, i) => `SELECT patient_id, ${i} AS ord FROM lat WHERE above` }];
      if (!d) return [...out, { label: `No ${l1} result recorded`, sql: (q, i) => `SELECT patient_id, ${i} AS ord FROM dcohort WHERE patient_id NOT IN (SELECT patient_id FROM lat)` }];
      out.push(
        { label: `No ${l1} result in the last ${CONTROL_MONTHS} months before the as-of date (never tested included)`, sql: (q, i) => `SELECT patient_id, ${i} AS ord FROM dcohort WHERE patient_id NOT IN (SELECT patient_id FROM lat WHERE last_d > ${win(q)})` },
        { label: `Above goal and no ${l1} result in the last ${CONTROL_MONTHS} months`, sql: (q, i) => `SELECT patient_id, ${i} AS ord FROM lat WHERE above AND last_d <= ${win(q)}` });
      if (classes.length) out.push({ label: `Above goal on 2 or more dates and no new drug class since the second one (second result at least ${minDays} days before the as-of date, latest result still above goal)`, sql: (q, i) => `SELECT l.patient_id, ${i} AS ord FROM lat l JOIN second s ON s.patient_id = l.patient_id WHERE l.above AND s.d2 <= (SELECT d FROM ref)::date - ${q.add(minDays, 'int')} AND NOT EXISTS (SELECT 1 FROM started t WHERE t.patient_id = l.patient_id AND t.first_date >= s.d2)` });
      return out;
    };
    const base = (mode, q, c0, a) => {
      const d = dated(mode), g = gaps(mode);
      const ctes = [cohortCte(p, mode, q), latestLab(p, l1, mode, q), ...(l2 ? [latestLab(p, l2, mode, q)] : []), ...indList(mode, q),
        `lat AS (SELECT a.patient_id, a.d AS last_d, NOT ${goal(q, 'a.v', 'b.v', a, mode)} AS above FROM ${A} a${l2 ? ` LEFT JOIN ${B} b ON b.patient_id = a.patient_id` : ''})`];
      if (d) {
        ctes.push(allResults(p, l1, q), ...(l2 ? [allResults(p, l2, q)] : []), ...classes.map(k => drugUse(p, k.name, mode, q)),
          `ag AS (SELECT a.patient_id, a.d FROM res_${ident(l1)} a${l2 ? ` LEFT JOIN res_${ident(l2)} b ON b.patient_id = a.patient_id AND b.d = a.d` : ''} WHERE NOT ${goal(q, 'a.v', 'b.v', a, mode)} GROUP BY a.patient_id, a.d)`,
          `second AS (SELECT patient_id, d AS d2 FROM (SELECT patient_id, d, row_number() OVER (PARTITION BY patient_id ORDER BY d) AS rn FROM ag) x WHERE rn = 2)`,
          `started AS (${classes.length ? classes.map(k => `SELECT patient_id, first_date FROM rx_${ident(k.name)}`).join(' UNION ALL ') : 'SELECT NULL::text AS patient_id, NULL::date AS first_date WHERE FALSE'})`);
      }
      ctes.push(`g AS (${g.map((x, i) => x.sql(q, i)).join('\n      UNION ALL ')})`);
      const names = () => `(VALUES ${g.map((x, i) => `(${q.add(x.label, 'text')}, ${i})`).join(', ')}) v(gap, ord)`;   // a function: the label parameters are added only by the sections that list them
      return { head: `${c0.with}, ${ctes.join(',\n    ')}`, names };
    };
    const sec = mode => (a, c0) => {
      const pc = n => `round(100.0 * ${n} / NULLIF((SELECT count(*) FROM dcohort), 0), 1)::float8`;
      const one = (q, drill) => { const b = base(mode, q, c0, a); return { b, tail: drill
        ? `SELECT v.gap, (array_agg(g.patient_id::text ORDER BY g.patient_id) FILTER (WHERE g.patient_id IS NOT NULL))[1:${DRILL_CAP}] AS __dd_ids, count(g.patient_id)::int AS __dd_n FROM ${b.names()} LEFT JOIN g ON g.ord = v.ord GROUP BY v.gap, v.ord ORDER BY v.ord`
        : `SELECT v.gap, count(g.patient_id)::int AS patients, ${pc('count(g.patient_id)')} AS pct_of_cohort FROM ${b.names()} LEFT JOIN g ON g.ord = v.ord GROUP BY v.gap, v.ord ORDER BY v.ord` }; };
      const any = (q, drill) => { const b = base(mode, q, c0, a); return `${b.head}\n    SELECT (SELECT count(*) FROM dcohort)::int AS cohort, ${drill ? `(array_agg(DISTINCT patient_id::text))[1:${DRILL_CAP}] AS __dd_ids, count(DISTINCT patient_id)::int AS __dd_n` : `count(DISTINCT patient_id)::int AS patients_with_a_gap, ${pc('count(DISTINCT patient_id)')} AS pct_of_cohort`} FROM g`; };
      return [
        S('gaps', `Patients in each care gap${dated(mode) ? ' at the as-of date' : ''} (a patient can be in several; the drill-down lists the patient ids)`, q => { const o = one(q, false); return `${o.b.head}\n    ${o.tail}`; },
          { keys: ['gap'], sql: q => { const o = one(q, true); return `${o.b.head}\n    ${o.tail}`; } }),
        S('any_gap', 'Patients with at least one care gap', q => any(q, false), { keys: ['cohort'], sql: q => any(q, true) }),
        thresholdsSection(S, p, c0)
      ];
    };
    return {
      title: `${p.title}: care gaps`,
      params: altParams,
      description: `Patients with a care gap in ${p.title}, with their patient ids in the drill-down. A patient is above goal when the latest ${l1}${l2 ? ` or ${l2}` : ''} result misses the profile goal (same rule as the control analytic). V2 (no dates) shows above goal and patients with no ${l1} result. V4 cuts at the as-of date and adds no result in the last ${CONTROL_MONTHS} months, above goal and not tested in that window, and therapy inertia: above goal on 2 or more dates, the latest still above goal, the second above-goal result at least the profile's inertiaMinDays before the as-of date, and no drug class of the profile first recorded on or after that second result. Demo thresholds, clinician review needed.`,
      v3: sec('v2'), v4: sec('v4')
    };
  },
  overlap(S, p) {
    if (!p.resolved) return null;   // combined profiles only
    const o = p.overlap || {}, parts = p.resolved, dcn = x => `dc_${idOf(x.key)}`;
    const uniq = a => [...new Set(a)];
    const sec = mode => (a, c0) => {
      const d = dated(mode);
      const pc = n => `round(100.0 * ${n} / NULLIF((SELECT count(*) FROM dcohort), 0), 1)::float8`;
      const base = q => `${c0.with}, ${cohortCte(p, mode, q)}`;
      const out = [S('both_conditions', 'Patients with each condition and with both (share of each condition group who have both)', q => {
        const rows = [...parts.map((x, i) => `SELECT ${i} AS ord, ${q.add('With ' + x.title, 'text')} AS grp, (SELECT count(*) FROM ${dcn(x)})::int AS patients, round(100.0 * (SELECT count(*) FROM dcohort) / NULLIF((SELECT count(*) FROM ${dcn(x)}), 0), 1)::float8 AS pct_with_both`),
          `SELECT ${parts.length} AS ord, ${q.add('With both', 'text')} AS grp, (SELECT count(*) FROM dcohort)::int AS patients, NULL::float8 AS pct_with_both`];
        return `${base(q)}\n    SELECT grp, patients, pct_with_both FROM (\n      ${rows.join('\n      UNION ALL ')}) t ORDER BY ord`;
      })];
      if (o.bothControlled) {
        const sps = parts.map(x => ({ x, sp: controlSpec(x) }));
        out.push(S('control', `Control in patients with both conditions (latest result${d ? ' up to the as-of date' : ''}; a missing result is not at goal)`, q => {
          const labs = uniq(sps.flatMap(({ sp }) => [sp.c.lab, sp.c.lab2].filter(Boolean)));
          const cg = sps.map(({ x, sp }) => {
            const c = sp.c, A = `lab_${ident(c.lab)}`, B = c.lab2 ? `lab_${ident(c.lab2)}` : null;
            const g = `(a.v ${sp.op} ${q.add(sp.goal1, 'float8')}${B ? ` AND b.v IS NOT NULL AND b.v ${sp.op} ${q.add(sp.goal2, 'float8')}` : ''})`;
            return `cg_${idOf(x.key)} AS (SELECT a.patient_id, ${g} AS ok FROM ${A} a${B ? ` LEFT JOIN ${B} b ON b.patient_id = a.patient_id` : ''})`;
          });
          const ok = x => `(SELECT patient_id FROM cg_${idOf(x.key)} WHERE ok)`;
          const rows = [...sps.map(({ x }, i) => `SELECT ${i} AS ord, ${q.add(x.title + ' at goal', 'text')} AS measure, (SELECT count(*) FROM ${ok(x)} z)::int AS patients`),
            `SELECT ${parts.length} AS ord, ${q.add('Both at goal', 'text')}, (SELECT count(*) FROM dcohort WHERE ${parts.map(x => `patient_id IN ${ok(x)}`).join(' AND ')})::int`,
            `SELECT ${parts.length + 1} AS ord, ${q.add('Neither at goal', 'text')}, (SELECT count(*) FROM dcohort WHERE ${parts.map(x => `patient_id NOT IN ${ok(x)}`).join(' AND ')})::int`,
            `SELECT ${parts.length + 2} AS ord, ${q.add('No result for one or both', 'text')}, (SELECT count(*) FROM dcohort WHERE ${parts.map(x => `patient_id NOT IN (SELECT patient_id FROM cg_${idOf(x.key)})`).join(' OR ')})::int`];
          return `${base(q)},\n    ${[...labs.map(l => latestLab(p, l, mode, q)), ...cg].join(',\n    ')}\n    SELECT measure, patients, ${pc('patients')} AS pct_of_cohort FROM (\n      ${rows.join('\n      UNION ALL ')}) t ORDER BY ord`;
        }));
      }
      const shared = o.sharedClasses || [];
      if (shared.length) out.push(S('shared_classes', `Shared drug classes in patients with both conditions (any record${d ? ' up to the as-of date' : ''})`, q => {
        const rows = [...shared.map((k, i) => `SELECT ${i} AS ord, ${q.add(k, 'text')} AS drug_class, (SELECT count(*) FROM rx_${ident(k)})::int AS patients`),
          `SELECT ${shared.length} AS ord, ${q.add('Any of: ' + shared.join(', '), 'text')}, (SELECT count(*) FROM (${shared.map(k => `SELECT patient_id FROM rx_${ident(k)}`).join(' UNION ')}) z)::int`];
        return `${base(q)},\n    ${shared.map(k => drugUse(p, k, mode, q)).join(',\n    ')}\n    SELECT drug_class, patients, ${pc('patients')} AS pct_of_cohort FROM (\n      ${rows.join('\n      UNION ALL ')}) t ORDER BY ord`;
      }));
      const items = (o.sharedMonitoring || []).map(n => parts.flatMap(x => x.monitoring || []).find(m => m.item === n));   // window taken from the first included profile that lists the item
      if (items.length) {
        const TBL = { lab: ['ob', 'effective_date'], procedure: ['pr', 'performed_date'] };
        out.push(S('shared_monitoring', d ? 'Shared monitoring items in patients with both conditions, done in their window before the as-of date' : 'Shared monitoring items in patients with both conditions, ever recorded', q => {
          const per = (m, i) => {
            const [t, col] = TBL[m.kind], from = `FROM ${t} WHERE code = ${q.add(m.code, 'text')} AND patient_id IN (SELECT patient_id FROM dcohort)`, head = `SELECT ${i} AS ord, ${q.add(m.item, 'text')} AS item`;
            return d ? `${head}, ${q.add(m.windowDays, 'int')} AS window_days, count(DISTINCT patient_id) FILTER (WHERE ${col}::date > (SELECT d FROM ref)::date - ${q.add(m.windowDays, 'int')})::int AS patients_done_in_window, count(DISTINCT patient_id)::int AS patients_done_ever ${from} AND ${cutDate(col)}`
              : `${head}, count(DISTINCT patient_id)::int AS patients_done ${from}`;
          };
          return `${base(q)}\n    SELECT item, ${d ? `window_days, patients_done_in_window, ${pc('patients_done_in_window')} AS pct_in_window, patients_done_ever, ${pc('patients_done_ever')} AS pct_ever` : `patients_done, ${pc('patients_done')} AS pct_done`} FROM (\n      ${items.map(per).join('\n      UNION ALL ')}) t ORDER BY ord`;
        }));
      }
      const withRules = parts.filter(x => (x.safety || []).length);
      if (o.safetyFlag && withRules.length) out.push(S('safety_flag', `Patients with both conditions flagged by the safety rules of the included profiles (drug class record plus latest lab${d ? ' up to the as-of date' : ''})`, q => {
        const rules = withRules.flatMap(x => x.safety.map(r => ({ x, r })));
        const classes = uniq(rules.flatMap(({ r }) => [r.drugClass, r.withDrugClass]).filter(Boolean));
        const labs = uniq(rules.flatMap(({ r }) => [r.lab, r.riskGroup && r.riskGroup.egfrThreshold !== undefined ? 'egfr' : null]).filter(Boolean));
        const fl = withRules.map(x => `fl_${idOf(x.key)} AS (SELECT DISTINCT patient_id FROM (${x.safety.map(r => safetyFlag(x, r, q)).join(' UNION ALL ')}) f)`);
        const rows = [...withRules.map((x, i) => `SELECT ${i} AS ord, ${q.add(x.title + ': at least one rule', 'text')} AS flagged_by, (SELECT count(*) FROM fl_${idOf(x.key)})::int AS patients`),
          `SELECT ${withRules.length} AS ord, ${q.add('Rules of either profile', 'text')}, (SELECT count(*) FROM (${withRules.map(x => `SELECT patient_id FROM fl_${idOf(x.key)}`).join(' UNION ')}) z)::int`,
          ...(withRules.length > 1 ? [`SELECT ${withRules.length + 1} AS ord, ${q.add('Rules of both profiles', 'text')}, (SELECT count(*) FROM (${withRules.map(x => `SELECT patient_id FROM fl_${idOf(x.key)}`).join(' INTERSECT ')}) z)::int`] : [])];
        return `${base(q)},\n    ${[...classes.map(k => drugUse(p, k, mode, q)), ...labs.map(l => latestLab(p, l, mode, q)), ...fl].join(',\n    ')}\n    SELECT flagged_by, patients, ${pc('patients')} AS pct_of_cohort FROM (\n      ${rows.join('\n      UNION ALL ')}) t ORDER BY ord`;
      }));
      out.push(thresholdsSection(S, p, c0));
      return out;
    };
    return {
      title: `${p.title}: overlap`,
      description: `Patients who have both ${parts.map(x => x.title).join(' and ')}: how many, how many have each control measure at goal (both, neither, or a missing result), coverage of the shared drug classes (${(o.sharedClasses || []).join(', ') || 'none'}), shared monitoring (${(o.sharedMonitoring || []).join(', ') || 'none'}), and how many are flagged by the safety rules of the included profiles. V2 uses any coded record and the latest dated result. V4 cuts at the as-of date. Goals and rules come from the included profiles (demo, clinician review needed).`,
      v3: sec('v2'), v4: sec('v4')
    };
  }
};

// h = { def, S } from analytics.js (rule R4: this file never requires analytics.js). Throws at startup on a bad profile file (DM-5).
function register(h, profiles = loadProfiles()) {
  text = h.TXT && h.POS && h.NEG ? { TXT: h.TXT, POS: h.POS, NEG: h.NEG } : null;
  const ids = [];
  for (const p of profiles.values()) {
    for (const name of p.analytics || []) {
      const build = BUILDERS[name];
      if (!build) continue;                       // not built yet
      const b = build(h.S, p);
      if (!b) continue;                           // this profile has nothing for it (for example no control section)
      const id = `${idOf(p.key)}_${name}`;
      h.def({ id, category: `Disease: ${p.title}`, title: b.title, description: (b.description.endsWith(DEMO_SENTENCE) ? b.description.slice(0, -DEMO_SENTENCE.length) : b.description) + (b.v1 ? TEXT_NOTE : METHOD_NOTE), params: b.params || [], ...(b.v1 ? { v1: b.v1 } : { only: ['v2', 'v3', 'v4', 'v5'] }), v3: b.v3, v4: b.v4 });
      ids.push(id);
    }
  }
  return ids;
}

// The app's own catalog. registerLive() fills it at start; reload() swaps the disease analytics in place, so no restart is needed.
let live = null;   // { catalog, helpers, defs, at }
function buildDefs(helpers, profiles) { const defs = []; register({ ...helpers, def: a => defs.push(a) }, profiles); return defs; }
function registerLive(catalog, helpers) {
  const defs = buildDefs(helpers, loadProfiles());
  live = { catalog, helpers, defs, at: catalog.length };
  catalog.push(...defs);
}
// Reads the installed list again. Everything is built before anything is swapped: if it throws, the old analytics stay.
function reload(env = process.env) {
  const next = loadProfilesChecked(DIR, require('./market-active').active(env));
  if (live) {
    const defs = buildDefs(live.helpers, next.profiles);
    const old = new Set(live.defs);
    for (let i = live.catalog.length - 1; i >= 0; i--) if (old.has(live.catalog[i])) live.catalog.splice(i, 1);
    live.catalog.splice(live.at, 0, ...defs);
    live.defs = defs;
  }
  started = next;
  for (const e of next.errors) console.warn(`[marketplace] module ${e.id}: ${e.error}`);
}

module.exports = { registerLive, reload, SCHEMA, validateProfile, loadProfiles, loadProfilesChecked, startup, LOINC_RANGE, register, cohortCte, latestLab, allResults, drugUse, codeMatch, BUILDERS };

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
  for (const c of ['19926-5', '20150-9', '59408-5', '26449-9']) { const p = base(); p.labs[0].loinc = c; ok(!validateProfile(p).errors.some(e => /no plausible range known for LOINC/.test(e) && e.includes(c)), 'COPD lab code has a range: ' + c); }   // S13.09a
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
  const dm2 = require('./disease-rules').readBuiltin('dm2', DIR);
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
  const htn = require('./disease-rules').readBuiltin('htn', DIR);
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
  const both = require('./disease-rules').readBuiltin('dm2-htn', DIR);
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
    fs.cpSync(path.join(DIR, 'rules'), path.join(d, 'rules'), { recursive: true });
    const c3 = JSON.parse(JSON.stringify(both)); mut(c3); fs.writeFileSync(path.join(d, 'dm2-htn.json'), JSON.stringify(c3));
    let msg = ''; try { loadProfiles(d); } catch (e) { msg = e.message; }
    ok(msg.includes(frag), `loader should throw "${frag}", got "${msg}"`);
  };
  ov(c3 => { c3.overlap.sharedClasses = ['acei', 'ccb']; }, 'is not a drug class of "dm2"');
  ov(c3 => { c3.overlap.sharedMonitoring = ['Foot exam']; }, 'is not a monitoring item of "htn"');
  ov(c3 => { c3.includes = ['dm2', 'nope']; }, 'no such profile');
  // the real folder must load 
  ok(loadProfiles() instanceof Map, 'real disease-modules/ folder loads');

  // C0: registration and SQL blocks
  class FakeQ { constructor() { this.params = []; } add(v, cast) { this.params.push(v); return `$${this.params.length}${cast ? '::' + cast : ''}`; } }
  const FS = (name, title, sql, drill) => (drill ? { name, title, sql, drill } : { name, title, sql });
  const defs = [];
  const idsReg = register({ def: a => defs.push(a), S: FS }, real);
  const BUILT_IN = 'dm2_care_gaps,dm2_complications,dm2_control,dm2_htn_overlap,dm2_htn_overview,dm2_monitoring,dm2_overview,dm2_safety,dm2_treatment,htn_care_gaps,htn_control,htn_monitoring,htn_overview,htn_safety,htn_treatment'.split(',');
  const prefixes = [...real.keys()].map(k => k.replace(/-/g, '_'));
  ok(BUILT_IN.every(id => idsReg.includes(id)) && idsReg.every(id => prefixes.some(pf => id.startsWith(pf + '_'))), 'register ids: the built-in ones are all there and every id belongs to a loaded profile (a profile added by data only adds its own ids): ' + idsReg.join());
  const byId = Object.fromEntries(defs.map(d => [d.id, d]));
  ok(byId.dm2_overview.category === 'Disease: Type 2 diabetes' && byId.htn_overview.category === 'Disease: Hypertension' && byId.dm2_htn_overview.category === 'Disease: DM2 + HTN', 'categories (DM-2)');
  ok(byId.dm2_control.category === 'Disease: Type 2 diabetes' && byId.htn_control.category === 'Disease: Hypertension' && !byId.dm2_htn_control, 'control: dm2 and htn only (combined profile lists no control)');
  ok(defs.every(d => Array.isArray(d.params)), 'every analytic has a params array (engine.catalog maps over it)');
  ok(defs.every(d => d.only.join() === 'v2,v3,v4,v5' && typeof d.v3 === 'function' && typeof d.v4 === 'function' && d.v1 === undefined), 'modes: V2 to V5, no V1');
  const fakeCtx = { with: 'WITH ref AS (SELECT DATE \'2024-01-01\' AS d)' };
  const run = (d, fn) => { const q = new FakeQ(); const secs = d[fn]({}, fakeCtx); return { secs, sqls: secs.map(x => x.sql(q)), q }; };
  const r2 = run(byId.dm2_overview, 'v3');
  ok(r2.secs.map(x => x.name).join() === 'denominator,age_sex,comorbidity,thresholds', 'V2 sections: ' + r2.secs.map(x => x.name));
  ok(r2.secs[3].title === 'Thresholds used (demo, clinician review needed)', 'thresholds section title (R6)');
  ok(r2.sqls[0].includes('FROM dx WHERE (code IN ($1::text)') && r2.sqls[0].includes('code LIKE $2::text'), 'V2 cohort: SNOMED exact, ICD10 prefix: ' + r2.sqls[0]);
  ok(!r2.sqls[0].includes('onset_date') && !r2.sqls[0].includes('index_date'), 'V2 uses no dates');
  ok(r2.q.params[0] === '44054006' && r2.q.params[1] === 'E11%', 'V2 params are the profile codes');
  ok(r2.sqls[3].includes('VALUES') && r2.q.params.includes('hba1cGoal') && r2.q.params.includes(7), 'thresholds come from the profile');
  const r4 = run(byId.dm2_overview, 'v4');
  ok(r4.sqls[0].includes('MIN(onset_date::date) AS index_date') && r4.sqls[0].includes('onset_date::date <= (SELECT d FROM ref)'), 'V4 cohort has an index date and is cut at the as-of date');
  const rb = run(byId.dm2_htn_overview, 'v4');
  ok(rb.sqls[0].includes('dc_dm2 AS') && rb.sqls[0].includes('dc_htn AS') && rb.sqls[0].includes('JOIN dc_htn USING (patient_id)') && rb.sqls[0].includes('GREATEST(dc_dm2.index_date, dc_htn.index_date)'), 'combined cohort joins both diseases');
  ok(rb.q.params.includes('I10%') && rb.q.params.includes('E11%') && rb.q.params.includes('38341003'), 'combined params use both profiles codes');
  ok(rb.secs.map(x => x.name).join() === 'denominator,age_sex,comorbidity,new_cases_per_year,years_since_diagnosis,thresholds', 'V4 sections: ' + rb.secs.map(x => x.name));
  ok(rb.sqls[5].includes('VALUES') && rb.q.params.includes('dm2: hba1cGoal') && rb.q.params.includes('htn: sbpGoal'), 'combined thresholds are listed with their profile key');
  // blocks on their own
  const qa = new FakeQ();
  const ll = latestLab(real.get('dm2'), 'hba1c', 'v4', qa);
  ok(ll.startsWith('lab_hba1c AS (SELECT DISTINCT ON (patient_id)') && ll.includes('effective_date::date <= (SELECT d FROM ref)') && qa.params[0] === '4548-4', 'latestLab V4');
  ok(!latestLab(real.get('dm2'), 'hba1c', 'v2', new FakeQ()).includes('(SELECT d FROM ref)'), 'latestLab V2 does not filter by date');
  ok(latestLab(real.get('dm2-htn'), 'sbp', 'v4', new FakeQ()).includes('lab_sbp'), 'latestLab finds a lab of an included profile');
  const du4 = drugUse(real.get('dm2'), 'metformin', 'v4', new FakeQ());
  ok(du4.includes('MIN(prescribed_date::date) AS first_date') && du4.includes('rx_metformin'), 'drugUse V4 has first and last dates');
  ok(drugUse(real.get('dm2'), 'metformin', 'v2', new FakeQ()).startsWith('rx_metformin AS (SELECT DISTINCT patient_id FROM rx'), 'drugUse V2 has no dates');
  const dual = new FakeQ(); drugUse(real.get('dm2-htn'), 'acei', 'v2', dual);
  ok(dual.params.join() === '314077,29046', 'drugUse on a combined profile merges the same class once');
  let threw = ''; try { latestLab(real.get('dm2'), 'nope', 'v2', new FakeQ()); } catch (e) { threw = e.message; }
  ok(threw.includes('no lab "nope"'), 'latestLab throws for an unknown lab');
  // C2: control analytic
  const c2d = run(byId.dm2_control, 'v3'), c4d = run(byId.dm2_control, 'v4'), c4h = run(byId.htn_control, 'v4');
  ok(c2d.secs.map(x => x.name).join() === 'bands,at_goal,thresholds', 'control V2 sections: ' + c2d.secs.map(x => x.name));
  ok(c4d.secs.map(x => x.name).join() === 'bands,at_goal,recent,control_by_year,days_between_tests,thresholds', 'control V4 sections: ' + c4d.secs.map(x => x.name));
  ok(c2d.q.params.includes(7) && c2d.q.params.includes(8) && c2d.q.params.includes(9) && c2d.q.params.includes('>9.0'), 'control V2 uses the profile goal, band edges and band names');
  ok(!c2d.sqls.slice(0, 2).join().includes('effective_date::date <= (SELECT d FROM ref)'), 'control V2 does not cut by date');
  ok(c4d.sqls[1].includes('effective_date::date <= (SELECT d FROM ref)') && c4d.sqls[2].includes("INTERVAL '1 month'") && c4d.q.params.includes(12), 'control V4 cuts at the as-of date and has the 12-month window');
  ok(c4h.sqls[1].includes('LEFT JOIN lab_dbp b ON') && c4h.sqls[1].includes('b.v IS NOT NULL') && c4h.q.params.includes(130) && c4h.q.params.includes(80) && c4h.q.params.includes(120) && c4h.q.params.includes(140), 'htn control: both readings, systolic bands from sbpElevated/Stage1/Stage2');
  ok(!c4d.sqls[1].includes('lab_dbp') && c4d.sqls[1].includes('a.v <= (CASE WHEN'), 'dm2 control: one lab, goal is at or below (per-patient goal)');
  // Parity with the case app (docs/CASE_COHORT_PARITY.md, sections 4.1 to 4.3)
  ok(c2d.sqls[0].includes('a.v <= $') && c2d.sqls[0].includes('a.v < $'), 'control bands: the 9.0 edge is inclusive (<=), the 7.0 and 8.0 edges are not');
  ok(c4d.sqls[1].includes('relaxed_pt') && c4d.sqls[1].includes('CASE WHEN a.patient_id IN (SELECT patient_id FROM relaxed_pt)') && c4d.sqls[1].includes('lab_egfr') && c4d.sqls[1].includes('LIKE $') && c4d.q.params.includes(8) && c4d.q.params.includes('N18.4%'), 'dm2 control V4: per-patient goal (relaxed by age, eGFR or coded advanced CKD)');
  ok(c2d.sqls[1].includes('relaxed_pt') && c4d.sqls.some(x => x.includes('y1 a') && x.includes('relaxed_pt')), 'per-patient goal also in V2 and in control by year');
  const gd2 = run(byId.dm2_care_gaps, 'v4');
  ok(gd2.sqls[0].includes('relaxed_pt') && gd2.sqls[0].includes('CASE WHEN a.patient_id IN'), 'dm2 care gaps use the same per-patient goal');
  ok(!c4h.sqls[0].includes('relaxed_pt') && !c4h.sqls[1].includes('relaxed_pt'), 'htn has no per-patient goal');
  ok(c4h.sqls[0].includes('GREATEST(') && c4h.sqls[0].includes('b.v >= $') && c4h.q.params.includes(90) && c4h.q.params.includes(80), 'htn control bands: the higher of the systolic and diastolic band (either reading)');
  const hAlt = byId.htn_control.v4({ bpGoal: '140/90' }, fakeCtx), qAlt = new FakeQ(), hAltSql = hAlt.map(x => x.sql(qAlt));
  ok(qAlt.params.includes(140) && qAlt.params.includes(90) && hAltSql[1].includes('b.v < $'), 'htn control: param bpGoal 140/90 uses the relaxed goal pair');
  ok(byId.htn_control.params.length === 1 && byId.htn_control.params[0].name === 'bpGoal' && byId.htn_care_gaps.params.some(x => x.name === 'bpGoal') && !byId.dm2_control.params.length, 'bpGoal param only on htn control and care gaps');
  const badCtl = (mut, frag) => { const m = new Map([['x', (() => { const z = JSON.parse(JSON.stringify(real.get('dm2'))); z.key = 'x'; mut(z); return z; })()]]); let msg = ''; try { register({ def: () => {}, S: FS }, m); } catch (e) { msg = e.message; } ok(msg.includes(frag), `control: expected \"${frag}\", got \"${msg}\"`); };
  badCtl(z => { delete z.control.bandThresholds; }, 'must name 3 thresholds');
  badCtl(z => { z.control.bandThresholds = ['hba1cBand2', 'hba1cBand1', 'hba1cBand3']; }, 'ascending');
  const vbad = (mut, frag) => { const z = JSON.parse(JSON.stringify(real.get('dm2'))); delete z.resolved; mut(z); const r = validateProfile(z); ok(!r.ok && r.errors.some(e => e.includes(frag)), `validate: expected \"${frag}\", got ${JSON.stringify(r.errors)}`); };
  vbad(z => { z.control.inclusiveEdges = ['nope']; }, 'inclusiveEdges');
  vbad(z => { z.control.goalInclusive = 'yes'; }, 'goalInclusive');
  vbad(z => { z.control.bandThresholds2 = [null, 'hba1cBand1', 'hba1cBand2']; }, 'needs control.lab2');
  vbad(z => { z.control.individualGoal.egfrLab = 'hba1c'; }, 'egfrLab must name a lab');
  vbad(z => { z.control.individualGoal = { }; }, 'needs at least one of');
  vbad(z => { z.control.individualGoal.relaxedGoalThreshold = 'nope'; }, 'relaxedGoalThreshold');
  vbad(z => { z.control.altGoal = { label: '140/90', goalThreshold: 'hba1cGoal', goalThreshold2: 'hba1cGoal' }; }, 'goalThreshold2');
  vbad(z => { z.control.bandThresholds = ['hba1cBand1']; }, 'one threshold name fewer');
  vbad(z => { z.control.bandThresholds = ['hba1cBand1', 'hba1cBand2', 'nope']; }, 'one threshold name fewer');
  // C3: treatment analytic
  ok(byId.dm2_treatment.category === 'Disease: Type 2 diabetes' && byId.htn_treatment.category === 'Disease: Hypertension' && !byId.dm2_htn_treatment, 'treatment: dm2 and htn only');
  const t2 = run(byId.dm2_treatment, 'v3'), t4 = run(byId.dm2_treatment, 'v4'), th4 = run(byId.htn_treatment, 'v4');
  ok(t2.secs.map(x => x.name).join() === 'by_class,classes_per_patient,regimen,thresholds', 'treatment V2 sections: ' + t2.secs.map(x => x.name));
  ok(t4.secs.map(x => x.name).join() === 'by_class,classes_per_patient,regimen,first_class,days_to_first_drug,thresholds', 'treatment V4 sections: ' + t4.secs.map(x => x.name));
  ok(['861007', '310488', '665033', '1545653', '1551291', '311041', '617310', '314077', '979492'].every(c => t2.q.params.includes(c)), 'treatment uses every dm2 drug class code');
  ok(t2.sqls[0].includes('rx_metformin AS (SELECT DISTINCT patient_id') && !t2.sqls[0].includes('prescribed_date'), 'treatment V2 uses no dates');
  ok(t4.sqls[0].includes('prescribed_date::date <= (SELECT d FROM ref)') && t4.sqls[4].includes('first_date - c.index_date'), 'treatment V4 is cut at the as-of date and uses the index date');
  ok(th4.q.params.includes('197361') && th4.q.params.includes('310798') && !th4.q.params.includes('861007'), 'htn treatment uses htn drug class codes only');
  // C4: monitoring analytic
  ok(!byId.dm2_htn_monitoring, 'monitoring: not for the combined profile');
  const m2 = run(byId.dm2_monitoring, 'v3'), m4 = run(byId.dm2_monitoring, 'v4');
  ok(m2.secs.map(x => x.name).join() === 'items,thresholds' && m4.secs.map(x => x.name).join() === 'items,thresholds', 'monitoring sections: items then thresholds');
  ok(['9318-7', '33914-3', '18262-6', '274795007', '401191002'].every(c => m2.q.params.includes(c)), 'monitoring uses every dm2 monitoring code');
  ok(m2.sqls[0].includes('FROM ob WHERE code = ') && m2.sqls[0].includes('FROM pr WHERE code = ') && m2.sqls[0].split('UNION ALL').length === 5, 'labs read ob, procedures read pr, one row per item');
  ok(!m2.sqls[0].includes('effective_date') && !m2.sqls[0].includes('performed_date'), 'monitoring V2 uses no dates');
  ok(m4.sqls[0].includes('performed_date::date <= (SELECT d FROM ref)') && m4.sqls[0].includes('FILTER (WHERE effective_date::date > (SELECT d FROM ref)::date - $') && m4.q.params.includes(365), 'monitoring V4 cuts at the as-of date and uses the profile window in days');
  ok(run(byId.htn_monitoring, 'v4').q.params.includes('2823-3'), 'htn monitoring uses htn codes');
  // C9: catalog polish (params, method wording)
  const catAll = []; register({ def: a => catAll.push(a), S: FS }, real);
  ok(catAll.length >= 15 && catAll.every(a => Array.isArray(a.params)), 'every disease analytic has a params array');
  const sel = id => catAll.find(a => a.id === id).params;
  ok(['dm2_treatment', 'dm2_safety', 'htn_treatment', 'htn_safety'].every(id => sel(id).length === 1 && sel(id)[0].name === 'drugClass' && sel(id)[0].type === 'select' && sel(id)[0].default === '' && sel(id)[0].options[0].value === ''), 'treatment and safety offer a drugClass select (default all)');
  ok(sel('dm2_treatment')[0].options.length === 10 && sel('htn_treatment')[0].options.length === 7, 'treatment options: every profile class plus all');
  ok(sel('dm2_safety')[0].options.map(o => o.value).join() === ',metformin,insulin,sulfonylurea' && sel('htn_safety')[0].options.map(o => o.value).join() === ',acei,arb', 'safety options: only classes that have a rule');
  ok(['dm2_overview', 'dm2_control', 'dm2_monitoring', 'dm2_complications', 'dm2_care_gaps', 'dm2_htn_overlap'].every(id => sel(id).length === 0), 'other analytics have no params (one control measure per profile)');
  ok(catAll.every(a => a.description.endsWith('V4 uses coded records with dates, cut at the as-of date (V5 runs the same query); text mode (V1) is not offered. Demo thresholds, clinician review needed.') && a.description.split('Demo thresholds, clinician review needed').length === 2), 'every description ends with the method note and the demo sentence once');
  const sArg = (id, args, fn) => { const q = new FakeQ(); const secs = catAll.find(a => a.id === id)[fn](args, fakeCtx); return { secs, sqls: secs.map(x => x.sql(q)), q }; };
  ok(sArg('dm2_safety', {}, 'v3').sqls[0].split('UNION ALL').length === 4 && sArg('dm2_safety', { drugClass: 'metformin' }, 'v3').sqls[0].split('UNION ALL').length === 2 && sArg('dm2_safety', { drugClass: 'nope' }, 'v3').sqls[0].split('UNION ALL').length === 4, 'safety drugClass: metformin keeps its 2 rules, an unknown class means all rules');
  ok(sArg('htn_safety', { drugClass: 'arb' }, 'v4').sqls[0].split('UNION ALL').length === 3 && sArg('htn_safety', { drugClass: 'arb' }, 'v4').sqls[0].includes('rx_acei AS'), 'safety drugClass arb: its 2 rules plus the dual RAAS rule (which needs the ACEi CTE)');
  ok(/\(VALUES \(\$\d+::text, 3\)\) v\(cls, ord\)/.test(sArg('dm2_treatment', { drugClass: 'sglt2i' }, 'v3').sqls[0]) && /\(VALUES \(\$\d+::text, 0\), \(/.test(sArg('dm2_treatment', {}, 'v3').sqls[0]), 'treatment drugClass: by_class keeps only that class (position kept)');
  // C8: overlap analytic (combined profile only)
  ok(byId.dm2_htn_overlap && byId.dm2_htn_overlap.category === 'Disease: DM2 + HTN' && !byId.dm2_overlap && !byId.htn_overlap, 'overlap: combined profile only');
  const o2 = run(byId.dm2_htn_overlap, 'v3'), o4 = run(byId.dm2_htn_overlap, 'v4');
  ok(o2.secs.map(x => x.name).join() === 'both_conditions,control,shared_classes,shared_monitoring,safety_flag,thresholds' && o4.secs.map(x => x.name).join() === o2.secs.map(x => x.name).join(), 'overlap sections: ' + o2.secs.map(x => x.name));
  ok(o2.sqls[0].includes('dc_dm2') && o2.sqls[0].includes('dc_htn') && o2.sqls[0].includes('FROM dcohort'), 'overlap both_conditions reads both cohorts and the combined one');
  ok(o2.sqls[1].includes('cg_dm2 AS') && o2.sqls[1].includes('cg_htn AS') && o2.sqls[1].includes('LEFT JOIN lab_dbp b') && o2.q.params.includes(7) && o2.q.params.includes(130) && o2.q.params.includes(80), 'overlap control: dm2 and htn goals from their own profiles, BP needs both readings');
  ok(o2.sqls[2].includes('rx_acei') && o2.sqls[2].includes('rx_arb') && o2.q.params.includes('314077') && o2.q.params.includes('979492'), 'overlap shared classes: acei and arb codes');
  ok(o2.sqls[3].includes('FROM ob WHERE code = ') && !o2.sqls[3].includes('effective_date') && o4.sqls[3].includes('effective_date::date > (SELECT d FROM ref)::date - $') && o4.q.params.includes(365), 'overlap shared monitoring: eGFR, V2 no dates, V4 window from the profile');
  ok(o2.sqls[4].includes('fl_dm2 AS') && o2.sqls[4].includes('fl_htn AS') && o2.sqls[4].includes('INTERSECT') && o2.sqls[4].includes('lab_egfr') && o2.sqls[4].includes('lab_potassium') && o2.q.params.includes(45) && o2.q.params.includes(5.5), 'overlap safety: rules of both profiles with their own thresholds, shared eGFR lab once');
  ok(o2.sqls[4].split('lab_egfr AS (').length === 2, 'overlap safety: lab_egfr defined once');
  // C7: care gaps analytic
  ok(byId.dm2_care_gaps && byId.htn_care_gaps && !byId.dm2_htn_care_gaps, 'care gaps: dm2 and htn only');
  const g2 = run(byId.dm2_care_gaps, 'v3'), g4 = run(byId.dm2_care_gaps, 'v4'), gh = run(byId.htn_care_gaps, 'v4');
  ok(g2.secs.map(x => x.name).join() === 'gaps,any_gap,thresholds' && g4.secs.map(x => x.name).join() === 'gaps,any_gap,thresholds', 'care gaps sections: gaps, any_gap, thresholds');
  ok(g4.secs[0].drill && g4.secs[1].drill && g4.secs[0].drill.keys.join() === 'gap' && g4.secs[1].drill.keys.join() === 'cohort' && !g4.secs[2].drill, 'care gaps: gaps and any_gap have a drill hook');
  const dsql = g4.secs[0].drill.sql(new FakeQ());
  ok(dsql.includes('AS __dd_ids') && dsql.includes('AS __dd_n') && dsql.includes('[1:500]'), 'care gaps drill SQL returns __dd_ids and __dd_n');
  ok(g2.sqls[0].includes('v(gap, ord)') && g2.q.params.includes('No hba1c result recorded') && !g2.q.params.some(x => String(x).includes('last 12 months')), 'care gaps V2 rows: above goal and no result only');
  ok(!g2.sqls[0].includes('row_number') && !g2.sqls[0].includes('effective_date::date <= (SELECT d FROM ref)'), 'care gaps V2: no dates, no inertia');
  ok(g4.sqls[0].includes('row_number() OVER (PARTITION BY patient_id ORDER BY d)') && g4.sqls[0].includes('t.first_date >= s.d2') && g4.q.params.includes(90) && g4.q.params.includes(12) && g4.q.params.includes(7), 'care gaps V4: second above-goal result, new class since then, profile inertiaMinDays (90), 12-month window, goal 7');
  ok(gh.sqls[0].includes('LEFT JOIN res_dbp b ON b.patient_id = a.patient_id AND b.d = a.d') && gh.q.params.includes(130) && gh.q.params.includes(80), 'care gaps htn: both readings (same date) against the two goals');
  // C6: complications analytic
  ok(byId.dm2_complications && !byId.htn_complications && !byId.dm2_htn_complications, 'complications: dm2 only (htn lists none, combined profile has no builder entry)');
  const k2 = run(byId.dm2_complications, 'v3'), k4 = run(byId.dm2_complications, 'v4');
  ok(k2.secs.map(x => x.name).join() === 'prevalence,by_age_band,thresholds' && k4.secs.map(x => x.name).join() === 'prevalence,by_age_band,thresholds', 'complications sections: prevalence, by_age_band, thresholds');
  ok(['709044004', 'N18%', '4855003', 'E11.3%', '230572002', 'E11.4%', '53741008', 'I20%', 'I63%'].every(c => k2.q.params.includes(c)), 'complications use every dm2 complication code (ICD10 as prefixes)');
  ok(['CKD', 'Retinopathy', 'Neuropathy', 'Cardiovascular disease', 'under 40', '75+'].every(c => k2.q.params.includes(c)) && k2.q.params.includes(40) && k2.q.params.includes(75), 'complication names and age band labels and edges are parameters');
  ok(!k2.sqls[0].includes('onset_date') && !k2.sqls[1].includes('onset_date'), 'complications V2 uses no dates');
  ok(k4.sqls[0].includes('onset_date::date <= (SELECT d FROM ref)') && k4.sqls[1].includes('age((SELECT d FROM ref), p.birth_date)'), 'complications V4 cuts at the as-of date; age at the as-of date');
  // C5: safety analytic
  ok(!byId.dm2_htn_safety && byId.dm2_safety.category === 'Disease: Type 2 diabetes' && byId.htn_safety.category === 'Disease: Hypertension', 'safety: dm2 and htn only');
  const s2 = run(byId.dm2_safety, 'v3'), s4 = run(byId.dm2_safety, 'v4'), sh = run(byId.htn_safety, 'v4');
  ok(s2.secs.map(x => x.name).join() === 'by_rule,any_flag,thresholds' && s4.secs.map(x => x.name).join() === 'by_rule,any_flag,thresholds', 'safety sections: by_rule, any_flag, thresholds');
  ok(s2.sqls[0].split('UNION ALL').length === 4 && sh.sqls[0].split('UNION ALL').length === 5, 'safety: one row per profile rule (dm2 4, htn 5)');
  ok([30, 45, 6.5, 75, 60].every(v => s2.q.params.includes(v)) && s2.q.params.includes('Metformin with latest eGFR below the stop line (contraindicated)'), 'safety dm2 uses profile thresholds (stop, review, hypo HbA1c, age, CKD eGFR) and messages');
  ok(s2.sqls[0].includes('extract(year FROM age((SELECT d FROM ref), pp.birth_date)) >= $') && s2.sqls[0].includes('lab_egfr WHERE v < $') && s2.sqls[0].includes('l.v < $'), 'safety riskGroup: age at the as-of date or latest eGFR below the line');
  ok(!s2.sqls[0].includes('prescribed_date') && !s2.sqls[0].includes('effective_date::date <= (SELECT d FROM ref)'), 'safety V2 uses no date cut');
  ok(s4.sqls[0].includes('prescribed_date::date <= (SELECT d FROM ref)') && s4.sqls[0].includes('effective_date::date <= (SELECT d FROM ref)'), 'safety V4 cuts drugs and labs at the as-of date');
  ok(sh.sqls[0].includes('JOIN rx_arb w ON w.patient_id = r.patient_id') && sh.q.params.includes(5.5) && sh.q.params.includes('Dual RAAS blockade: ACE inhibitor and ARB together (review)'), 'safety htn: potassium and eGFR lines, dual RAAS is a drug combination');
  ok(sh.sqls[0].includes('l.v > $') && !sh.sqls[0].includes('birth_date'), 'safety htn: comparator > for potassium, no riskGroup');
  const none = []; register({ def: a => none.push(a), S: FS }, new Map([['x', { ...base(), key: 'x', analytics: ['followup'] }]]));
  ok(none.length === 0, 'analytics without a builder are skipped for now');
  console.log(`disease-module selftest: ${n} checks passed`);
}
