// Synthetic data for the disease modules (disease-modules/*.json), added on top of what synthetic.js already generates.
//
// synthetic.js already gives diabetes and hypertension patients metformin, insulin, a statin, ACE inhibitors, ARBs, calcium channel
// blockers, HbA1c, eGFR, LDL, creatinine and blood pressure. It never produces the other drug classes, UACR, potassium, retinal and
// foot exams, retinopathy or neuropathy, so the disease analytics (dm2_*, htn_*) would show zeros for them. This module fills those gaps.
//
// How it works: it reads the profiles (codes, drug classes, labs, monitoring items, complications) and, for every patient who already has
// the profile's condition, adds what is missing. Adding a disease means adding a profile; only the RATES table below is generator tuning.
// Off by default (option `disease`), own random streams per patient (`rng2`), so an existing seed without the option gives the same bundle.
//
//   generateBundle({ ..., disease: true })        all profiles with a condition
//   generateBundle({ ..., disease: 'dm2,htn' })   only those keys
//
// Synthetic data only. Rates are demo values to give the analytics something to find, not epidemiology.
'use strict';
const DAY = 86400000, YEAR = 365.25 * DAY;
const RXNORM = 'http://www.nlm.nih.gov/research/umls/rxnorm', LOINC = 'http://loinc.org', SNOMED = 'http://snomed.info/sct';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Generator tuning. Chance that a patient with the condition gets a drug class (when no record of it exists yet), and the
// complication rates. Keyed by profile key, then by the name used in the profile. Unlisted names use DEFAULT_RATE.
const DEFAULT_RATE = 0.1, SAFETY_RATE = 0.07, INERTIA_RATE = 0.35;   // chance per patient and rule / per patient for the planted safety and inertia cases
const RATES = {
  dm2: {
    drug: { sulfonylurea: 0.18, dpp4: 0.15, sglt2i: 0.20, glp1ra: 0.10 },
    complication: { Retinopathy: 0.12, Neuropathy: 0.15 },
    attend: { 'Retinal exam': 0.55, 'Foot exam': 0.60, UACR: 0.65, eGFR: 0.75, 'Lipid panel (LDL)': 0.70 }
  },
  htn: {
    drug: { thiazide: 0.25, betablocker: 0.15, mra: 0.06 },
    complication: {},
    attend: { Potassium: 0.70, Creatinine: 0.65, eGFR: 0.65 }
  }
};
// Usual range of an added result, by lab name (generator tuning, not clinical limits). potassium and uacr have their own shapes below.
// A lab with no entry here and no `generator.typical` entry in its profile is not generated: a made-up scale would put nonsense values in front of the analytics.
const TYPICAL = { hba1c: [6, 10], egfr: [50, 105], ldl: [60, 170], creatinine: [0.6, 1.4] };
// the profile's own `generator` block wins over the RATES table above
const rate = (prof, kind, name) => ((prof.generator || {})[kind] || {})[name] ?? ((RATES[prof.key] || {})[kind] || {})[name] ?? DEFAULT_RATE;

function wanted(opt) {   // true / 'on' / 'all' -> null (every profile); 'dm2,htn' -> a Set of keys; anything else -> false
  if (opt === true || /^(1|true|on|yes|all)$/i.test(String(opt))) return null;
  const keys = String(opt || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return keys.length ? new Set(keys) : false;
}

// When a disease is asked for BY KEY (not `true`), its profile may ask for more patients with the condition (generator.cohortShare).
// Returns [{ snomed: [...], share, minAge }] for synthetic.js, which maps the codes to its own conditions.
function cohortBoosts(opt, profiles = require('./disease-module').loadProfiles()) {
  const only = wanted(opt);
  if (!only) return [];
  return [...profiles.values()].filter(p => only.has(p.key) && p.condition && p.generator && p.generator.cohortShare > 0)
    .map(p => ({ snomed: p.condition.codes.filter(c => c.system === 'SNOMED').map(c => c.code), share: p.generator.cohortShare, minAge: p.generator.minAge || 18 }));
}

// S13.05: the diseases the generator offers = the loaded profiles (built-in plus installed Marketplace modules that are ON) that carry a `generator` block.
// A removed or switched-off module is not loaded, so it is not offered. Combined profiles (`includes`) are not offered. -> [{ key, title, cohortShare, minAge }]
function offered(profiles = require('./disease-module').loadProfiles()) {
  return [...profiles.values()].filter(p => p.condition && !p.includes && p.generator && typeof p.generator === 'object')
    .map(p => ({ key: p.key, title: p.title || p.key, cohortShare: p.generator.cohortShare || 0, minAge: p.generator.minAge || 18 }));
}

// The `disease` option as a list of keys: refuses a key that is not offered (a name the generator would silently ignore). `true`, 'all' and false pass as they are.
function checkWanted(opt, profiles = require('./disease-module').loadProfiles()) {
  if (!opt || /^(0|false|off|no|none)$/i.test(String(opt))) return null;
  const only = wanted(opt);
  if (!only) return null;
  const known = new Set(offered(profiles).map(o => o.key).concat(['dm2', 'htn']));
  const bad = [...only].filter(k => !known.has(k));
  return bad.length ? `no generator for: ${bad.join(', ')}. Install the disease first (Marketplace); one that is removed or off has no generator.` : null;
}

// ctx = { end, years, stats, only (the `disease` option), profiles (optional, for tests) }
function addDiseaseData(entries, rng2, ctx) {
  const { end, years, stats } = ctx;
  const only = wanted(ctx.only);
  const profiles = ctx.profiles || require('./disease-module').loadProfiles();
  const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const div = txt => ({ status: 'generated', div: `<div xmlns="http://www.w3.org/1999/xhtml">${esc(txt)}</div>` });
  const coding = (system, code, display) => ({ coding: [{ system, code, display }], text: display });
  const mine = [...profiles.values()].filter(p => p.condition && !p.includes && (only === null || (only && only.has(p.key))));

  // code sets of every combination safety rule, across profiles (the classes are shared: dm2 also lists acei and arb)
  const codesOf = (p, name) => new Set(((p.drugClasses || []).find(d => d.name === name) || { rxnorm: [] }).rxnorm);
  const pairs = mine.flatMap(p => (p.safety || []).filter(s => s.withDrugClass).map(s => [codesOf(p, s.drugClass), codesOf(p, s.withDrugClass)]));

  const wouldPair = (k, rx) => pairs.some(([x, y]) => (k.rxnorm.some(c => x.has(c)) && [...y].some(c => rx.has(c))) || (k.rxnorm.some(c => y.has(c)) && [...x].some(c => rx.has(c))));

  // one pass over the bundle: who has which condition (earliest onset), drug codes and lab codes
  const pts = {};
  const P = id => pts[id] || (pts[id] = { onset: {}, rx: new Set(), ob: new Set(), pr: new Set(), dx: new Set(), rxFirst: {}, series: {} });
  const ref = x => (x.subject || x.patient || {}).reference;
  for (const e of entries) {
    const x = e.resource, r = ref(x), id = r && r.startsWith('Patient/') ? r.slice(8) : null;
    if (x.resourceType === 'Patient') { const p = P(x.id); p.birth = Date.parse(x.birthDate); p.dead = x.deceasedDateTime ? Date.parse(x.deceasedDateTime) : null; }
    else if (!id) continue;
    else if (x.resourceType === 'Condition' && x.code && x.code.coding) { const c = x.code.coding[0].code, t = Date.parse(x.onsetDateTime); P(id).dx.add(c); (P(id).onsets || (P(id).onsets = {}))[c] = Math.min(t, (P(id).onsets[c] ?? Infinity)); }
    else if (x.resourceType === 'MedicationStatement' && x.medicationCodeableConcept) { const c = x.medicationCodeableConcept.coding[0].code, t = Date.parse(x.effectiveDateTime); P(id).rx.add(c); P(id).rxFirst[c] = Math.min(t, P(id).rxFirst[c] ?? Infinity); }
    else if (x.resourceType === 'Observation' && x.code && x.code.coding) { const c = x.code.coding[0].code; P(id).ob.add(c); if (x.valueQuantity) (P(id).series[c] || (P(id).series[c] = [])).push({ t: Date.parse(x.effectiveDateTime), v: x.valueQuantity.value }); }
    else if (x.resourceType === 'Procedure' && x.code && x.code.coding) P(id).pr.add(x.code.coding[0].code);
  }

  let seq = 0;
  const push = r => { r.id = `disease-${++seq}-${r.resourceType.toLowerCase()}`; entries.push({ fullUrl: `urn:uuid:${r.id}`, resource: r }); return r; };
  const info = { profiles: mine.map(p => p.key), patients_with_condition: {}, drug_records: {}, lab_records: {}, exam_records: {}, complications: {}, hyperkalemia_patients: 0, safety_planted: {}, inertia_patients: 0 };
  const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

  for (const prof of mine) {
    const snomed = prof.condition.codes.filter(c => c.system === 'SNOMED').map(c => c.code);
    const members = Object.keys(pts).filter(id => snomed.some(c => pts[id].dx.has(c)) && pts[id].birth !== undefined && !isNaN(pts[id].birth));
    info.patients_with_condition[prof.key] = members.length;
    for (const pid of members) {
      const p = pts[pid], subject = { reference: 'Patient/' + pid };
      const onset = Math.min(...snomed.filter(c => p.onsets && p.onsets[c] !== undefined).map(c => p.onsets[c]));
      if (!isFinite(onset)) continue;
      const stop = Math.min(end - 30 * DAY, p.dead ? p.dead - DAY : Infinity);
      if (onset >= stop - 60 * DAY) continue;
      const rr = topic => { const r = rng2(`${pid}:dis:${prof.key}:${topic}`); return { r, between: (a, b) => a + (b - a) * r() }; };

      // drug classes with no record yet
      for (const k of prof.drugClasses || []) {
        if (k.rxnorm.some(c => p.rx.has(c))) continue;
        // a class that a combination safety rule pairs with one the patient already has (dual RAAS) is left to the planted cases below
        if (wouldPair(k, p.rx)) continue;
        const { r, between } = rr('rx:' + k.name);
        if (r() >= rate(prof, 'drug', k.name)) continue;
        let t = onset + between(30, 900) * DAY;
        if (t >= stop) continue;
        const display = k.terms && k.terms[0] ? k.terms[0] : k.name;
        do {
          push({ resourceType: 'MedicationStatement', status: 'active', medicationCodeableConcept: coding(RXNORM, k.rxnorm[0], display), subject, effectiveDateTime: iso(t), text: div(`${display} prescribed`) });
          stats.medications++; bump(info.drug_records, `${prof.key}:${k.name}`);
          t += between(160, 200) * DAY;
        } while (t < stop && r() < 0.93);
        k.rxnorm.forEach(c => p.rx.add(c));
      }

      // labs with no record yet (potassium, UACR): a series every 4 to 12 months from the onset
      for (const lab of prof.labs || []) {
        const own = ((prof.generator || {}).typical || {})[lab.name];   // S13.07a: the profile's own scale for this lab
        if (p.ob.has(lab.loinc) || !(own || TYPICAL[lab.name] || lab.name === 'potassium' || lab.name === 'uacr')) continue;
        const mon = (prof.monitoring || []).find(m => m.code === lab.loinc);
        const { r, between } = rr('ob:' + lab.name);
        if (r() >= (mon ? rate(prof, 'attend', mon.item) : DEFAULT_RATE)) continue;
        const onRaas = ['acei', 'arb'].some(n => { const k = (prof.drugClasses || []).find(d => d.name === n); return k && k.rxnorm.some(c => p.rx.has(c)); }) || p.rx.has('314077') || p.rx.has('979492');
        const hyperK = lab.name === 'potassium' && onRaas && r() < 0.08;   // some patients on ACEi/ARB end with a high potassium (feeds the htn safety rule)
        if (hyperK) bump(info, 'hyperkalemia_patients', 1);
        let t = onset + between(60, 400) * DAY, i = 0;
        while (t < stop) {
          let v;
          if (lab.name === 'potassium') v = hyperK && t + 300 * DAY > stop ? between(5.6, 6.3) : 4.3 + (r() + r() - 1) * 0.5;
          else if (own || lab.name === 'uacr') { const u = own || { median: 18, spread: 1.6 }; v = Math.exp(Math.log(u.median) + (r() + r() + r() - 1.5) * u.spread); }
          else v = between(...TYPICAL[lab.name]);
          v = Math.round(v * 10) / 10;
          push({ resourceType: 'Observation', status: 'final', category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }], code: coding(LOINC, lab.loinc, lab.name), subject, effectiveDateTime: iso(t), valueQuantity: { value: v, unit: lab.unit, system: 'http://unitsofmeasure.org', code: lab.unit }, text: div(`${lab.name}: ${v} ${lab.unit}`) });
          stats.observations++; bump(info.lab_records, `${prof.key}:${lab.name}`); i++;
          t += between(120, 400) * DAY;
        }
        p.ob.add(lab.loinc);
      }

      // procedures from the monitoring list (retinal exam, foot exam), about once a year for patients who attend
      for (const m of prof.monitoring || []) {
        if (m.kind !== 'procedure' || p.pr.has(m.code)) continue;
        const { r, between } = rr('pr:' + m.item);
        if (r() >= rate(prof, 'attend', m.item)) continue;
        let t = onset + between(60, 500) * DAY;
        while (t < stop) {
          push({ resourceType: 'Procedure', status: 'completed', code: coding(SNOMED, m.code, m.item), subject, performedDateTime: iso(t), text: div(`${m.item} performed`) });
          stats.procedures++; bump(info.exam_records, `${prof.key}:${m.item}`);
          t += between(300, 460) * DAY;
          if (r() < 0.15) t += between(200, 700) * DAY;   // some patients skip a year or more, which gives care gaps something to find
        }
        p.pr.add(m.code);
      }

      // complications the generator never creates (retinopathy, neuropathy): chance rises with years since the onset
      for (const comp of prof.complications || []) {
        const codes = comp.codes.filter(c => c.system === 'SNOMED').map(c => c.code);
        if (!codes.length || codes.some(c => p.dx.has(c))) continue;
        const base = rate(prof, 'complication', comp.name);
        if (!(comp.name in ((RATES[prof.key] || {}).complication || {}))) continue;   // only the listed ones; CKD and CVD already come from synthetic.js
        const { r, between } = rr('dx:' + comp.name);
        const yrs = (stop - onset) / YEAR;
        if (r() >= base * clamp(yrs / 6, 0.3, 2)) continue;
        const at = onset + (stop - onset) * (0.3 + 0.65 * r());
        push({ resourceType: 'Condition', clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }] }, code: coding(SNOMED, codes[0], comp.name), subject, onsetDateTime: iso(at), recordedDate: iso(at), text: div(`${comp.name} - follow up`) });
        stats.conditions++; bump(info.complications, `${prof.key}:${comp.name}`);
        codes.forEach(c => p.dx.add(c));
      }

      // Safety and care-gap cases (S2): plant what the profile rules look for, so each rule has patients. Numbers come from the profile thresholds.
      const T = name => (prof.thresholds[name] || {}).value;
      const classOf = name => (prof.drugClasses || []).find(k => k.name === name);
      const has = name => { const k = classOf(name); return !!k && k.rxnorm.some(c => p.rx.has(c)); };
      const age = (end - p.birth) / YEAR, planted = {};
      const lastAt = Math.min(end - 2 * DAY, p.dead ? p.dead - DAY : Infinity);
      const putObs = (lab, t, v) => {
        v = Math.round(v * 10) / 10;
        push({ resourceType: 'Observation', status: 'final', category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }], code: coding(LOINC, lab.loinc, lab.name), subject, effectiveDateTime: iso(t), valueQuantity: { value: v, unit: lab.unit, system: 'http://unitsofmeasure.org', code: lab.unit }, text: div(`${lab.name}: ${v} ${lab.unit}`) });
        stats.observations++; bump(info.lab_records, `${prof.key}:${lab.name}`);
        (p.series[lab.loinc] || (p.series[lab.loinc] = [])).push({ t, v });
      };
      const putDrug = (name, t, renew) => {
        const k = classOf(name), r = rng2(`${pid}:dis:${prof.key}:plant:${name}`), display = k.terms && k.terms[0] ? k.terms[0] : k.name;
        do {
          push({ resourceType: 'MedicationStatement', status: 'active', medicationCodeableConcept: coding(RXNORM, k.rxnorm[0], display), subject, effectiveDateTime: iso(t), text: div(`${display} prescribed`) });
          stats.medications++; bump(info.drug_records, `${prof.key}:${k.name}`);
          p.rxFirst[k.rxnorm[0]] = Math.min(t, p.rxFirst[k.rxnorm[0]] ?? Infinity);
          t += (160 + 40 * r()) * DAY;
        } while (renew && t < lastAt && r() < 0.93);
        k.rxnorm.forEach(c => p.rx.add(c));
      };
      (prof.safety || []).forEach((rule, i) => {
        const r = rng2(`${pid}:dis:${prof.key}:safety:${i}`), between = (x, y) => x + (y - x) * r();
        if (r() >= SAFETY_RATE) return;
        const key = `${prof.key}:${rule.drugClass}${rule.withDrugClass ? '+' + rule.withDrugClass : ':' + rule.lab + rule.comparator + rule.threshold}`;
        if (!classOf(rule.drugClass)) return;
        if (rule.withDrugClass) {   // two classes together (dual RAAS blockade): the second starts some months after the first
          const k2 = classOf(rule.withDrugClass);
          if (!k2 || !has(rule.drugClass) || has(rule.withDrugClass)) return;
          const t = (p.rxFirst[classOf(rule.drugClass).rxnorm[0]] ?? onset) + between(30, 300) * DAY;
          if (t >= lastAt - 30 * DAY) return;
          putDrug(rule.withDrugClass, t, true); bump(info.safety_planted, key); return;
        }
        const lab = (prof.labs || []).find(l => l.name === rule.lab), thr = T(rule.threshold);
        if (!lab || thr === undefined || planted[lab.name]) return;
        if (rule.riskGroup && !(age >= T(rule.riskGroup.ageThreshold))) return;   // risk group: older (the CKD route is left to the eGFR series)
        if (!has(rule.drugClass) && wouldPair(classOf(rule.drugClass), p.rx)) return;   // adding it would create the combination by accident
        if (!has(rule.drugClass)) { const t0 = onset + between(30, 300) * DAY; if (t0 >= lastAt - 60 * DAY) return; putDrug(rule.drugClass, t0, true); }
        const v = rule.comparator === '<' ? thr * (0.8 + 0.15 * r()) : thr * (1.05 + 0.12 * r());
        putObs(lab, lastAt, v); planted[lab.name] = v; bump(info.safety_planted, key);
      });

      // Therapy inertia: above goal on 2 or more dates, latest still above goal, and no profile drug class first recorded on or after the second date.
      const ctl = prof.control;
      if (ctl && !ctl.lab2) {
        const lab = (prof.labs || []).find(l => l.name === ctl.lab), goal = T(ctl.goalThreshold), minDays = T('inertiaMinDays') || 0;
        const r = rng2(`${pid}:dis:${prof.key}:inertia`), between = (x, y) => x + (y - x) * r();
        if (lab && goal !== undefined && !planted[lab.name] && r() < INERTIA_RATE) {
          const above = v => ctl.goal === 'below' ? !(v < goal) : !(v > goal);
          const seen = (p.series[lab.loinc] || []).filter(x => above(x.v)).map(x => x.t).sort((a, b) => a - b);
          const dates = [...new Set(seen)];
          const need = Math.max(0, 2 - dates.length), tAt = [end - 330 * DAY, end - 250 * DAY].slice(2 - need);
          const second = need === 0 ? dates[1] : tAt[tAt.length - 1];
          const firsts = (prof.drugClasses || []).flatMap(k => k.rxnorm.map(c => p.rxFirst[c])).filter(t => t !== undefined);
          const bad = need && tAt[0] <= Math.max(...dates, 0);   // the planted dates must come after the real ones
          if (!bad && second <= end - minDays * DAY && firsts.every(t => t < second) && onset < second - 30 * DAY) {
            tAt.forEach(t => putObs(lab, t, ctl.goal === 'below' ? goal * (1.1 + 0.25 * r()) : goal * (0.8 - 0.1 * r())));
            putObs(lab, lastAt, ctl.goal === 'below' ? goal * (1.1 + 0.3 * r()) : goal * (0.8 - 0.1 * r()));
            planted[lab.name] = true; info.inertia_patients++;
          }
        }
      }
    }
  }
  return info;
}

module.exports = { addDiseaseData, cohortBoosts, RATES, wanted, offered, checkWanted };

// ---- self-test: node synthetic-disease.js --selftest (needs synthetic.js and the disease profiles; no database) ----
if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('assert');
  const { generateBundle } = require('./synthetic');
  const { loadProfiles } = require('./disease-module');
  let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
  const run = o => generateBundle({ count: 600, seed: 11, endDate: '2024-12-31', ...o });
  const a = run({}), b = run({}), d = run({ disease: true }), d2 = run({ disease: true });
  ok(JSON.stringify(a.bundle) === JSON.stringify(b.bundle), 'same seed, no option: identical');
  ok(JSON.stringify(d.bundle) === JSON.stringify(d2.bundle), 'same seed with the option: identical');
  ok(d.bundle.entry.length > a.bundle.entry.length && a.summary.disease === undefined && d.summary.disease, 'option adds records and a summary; off by default');
  // everything the option adds is on top: the first entries (the plain story) are unchanged
  ok(a.bundle.entry.every((e, i) => JSON.stringify(d.bundle.entry[i]) === JSON.stringify(e)), 'option only appends records');
  // every code the profiles list appears at least once
  const seen = new Set();
  for (const e of d.bundle.entry) { const r = e.resource, c = (r.code && r.code.coding && r.code.coding[0]) || (r.medicationCodeableConcept && r.medicationCodeableConcept.coding[0]); if (c) seen.add(c.code); }
  const need = [];
  for (const p of loadProfiles().values()) { if (p.includes) continue;
    (p.drugClasses || []).forEach(k => need.push(['drug ' + k.name, k.rxnorm[0]]));
    (p.labs || []).forEach(l => need.push(['lab ' + l.name, l.loinc]));
    (p.monitoring || []).forEach(m => need.push(['monitoring ' + m.item, m.code]));
    (p.complications || []).forEach(c => need.push(['complication ' + c.name, (c.codes.find(x => x.system === 'SNOMED') || {}).code])); }
  const missing = need.filter(([, c]) => c && !seen.has(c)).map(x => x.join('='));
  ok(!missing.length, 'profile codes with no generated record: ' + missing.join(', '));
  ok(d.summary.disease.hyperkalemia_patients > 0, 'some patients on an ACEi or ARB end with a high potassium');
  // S2: every safety rule of every profile has at least one patient in the bundle itself (drug class recorded and latest lab past the line; two classes together)
  const per = {}, lastLab = {}, gotRx = {};
  for (const e of d.bundle.entry) { const r = e.resource, id = ((r.subject || {}).reference || '').slice(8);
    if (r.resourceType === 'Observation' && r.valueQuantity) { const c = r.code.coding[0].code, t = Date.parse(r.effectiveDateTime), cur = (lastLab[id] || (lastLab[id] = {}))[c]; if (!cur || t >= cur.t) lastLab[id][c] = { t, v: r.valueQuantity.value }; }
    if (r.resourceType === 'MedicationStatement') (gotRx[id] || (gotRx[id] = new Set())).add(r.medicationCodeableConcept.coding[0].code); }
  const birth = {}; for (const e of d.bundle.entry) if (e.resource.resourceType === 'Patient') birth[e.resource.id] = Date.parse(e.resource.birthDate);
  const endMs = Date.parse('2024-12-31'), noPlant = [];
  for (const p of loadProfiles().values()) { if (p.includes) continue;
    const code = name => p.drugClasses.find(k => k.name === name).rxnorm[0], th = name => p.thresholds[name].value;
    for (const rule of p.safety || []) {
      let hit = 0;
      for (const id of Object.keys(gotRx)) {
        if (!gotRx[id].has(code(rule.drugClass))) continue;
        if (rule.withDrugClass) { if (gotRx[id].has(code(rule.withDrugClass))) hit++; continue; }
        const lab = p.labs.find(l => l.name === rule.lab), x = (lastLab[id] || {})[lab.loinc];
        if (!x) continue;
        if (rule.riskGroup && !((endMs - birth[id]) / (365.25 * 86400000) >= th(rule.riskGroup.ageThreshold) || (lastLab[id][p.labs.find(l => l.name === 'egfr').loinc] || { v: 1e9 }).v < th(rule.riskGroup.egfrThreshold))) continue;
        if (rule.comparator === '<' ? x.v < th(rule.threshold) : x.v > th(rule.threshold)) hit++;
      }
      if (!hit) noPlant.push(`${p.key}:${rule.message}`);
    } }
  ok(!noPlant.length, 'safety rules with no flagged patient: ' + noPlant.join(' | '));
  ok(d.summary.disease.inertia_patients > 0, 'some patients have therapy inertia (above goal twice, no new class since)');
  const { LOINC_RANGE } = require('./disease-module');
  const added = d.bundle.entry.slice(a.bundle.entry.length).map(e => e.resource).filter(x => x.resourceType === 'Observation');
  const odd = added.filter(x => { const g = LOINC_RANGE[x.code.coding[0].code]; return g && (x.valueQuantity.value < g[0] || x.valueQuantity.value > g[1]); });
  ok(added.length > 0 && odd.length === 0, 'every added result is inside the plausible range of its LOINC code');
  const dual = bundle => { const on = code => new Set(bundle.entry.map(e => e.resource).filter(x => x.resourceType === 'MedicationStatement' && x.medicationCodeableConcept.coding[0].code === code).map(x => x.subject.reference)); const arb = on('979492'); return [...on('314077')].filter(id => arb.has(id)).length; };
  ok(dual(d.bundle) - dual(a.bundle) === Object.entries(d.summary.disease.safety_planted).filter(([k]) => k.endsWith('acei+arb')).reduce((t, [, v]) => t + v, 0), 'ACEi and ARB together only come from the plain story or the planted rule');
  const only = run({ disease: 'htn' });
  ok(only.summary.disease.profiles.join() === 'htn' && !only.summary.disease.drug_records['dm2:sglt2i'], 'disease: htn leaves dm2 alone');
  ok(d.bundle.entry.every(e => e.resource.id) && new Set(d.bundle.entry.map(e => e.resource.id)).size === d.bundle.entry.length, 'ids are unique');
  // S13.03: asking for CKD by key makes a CKD cohort; `true` leaves the plain story as it was
  const ck = run({ disease: 'ckd' }), ck2 = run({ disease: 'ckd' });
  const ckdN = x => x.bundle.entry.filter(e => e.resource.resourceType === 'Condition' && e.resource.code.coding[0].code === '709044004').length;
  ok(JSON.stringify(ck.bundle) === JSON.stringify(ck2.bundle), 'CKD cohort: same seed, identical');
  ok(ckdN(ck) > 3 * ckdN(d) && ckdN(d) === ckdN(a), `CKD by key raises CKD patients (${ckdN(a)} -> ${ckdN(ck)}); true does not`);
  // S13.05: a made-up disease installed from the Marketplace brings its generator; off or removed, it is gone
  {
    const DM = require('./disease-module'), fs = require('fs'), path = require('path');
    const made = JSON.parse(fs.readFileSync(path.join(__dirname, 'disease-modules', 'ckd.json'), 'utf8'));
    made.key = 'madeup'; made.title = 'Made-up disease (test)';
    made.analytics = [];   // no analytics of its own: only the generator is under test
    made.condition = { ...made.condition, codes: [{ system: 'SNOMED', code: '99999001' }] };
    const plain = JSON.parse(JSON.stringify(made)); plain.key = 'madeplain'; delete plain.generator;
    const load = items => DM.loadProfilesChecked(DM.DIR || path.join(__dirname, 'disease-modules'), { items: items.map(c => ({ item: { id: c.key }, content: c })), problems: [] });
    const keys = items => offered(load(items).profiles).map(o => o.key);
    ok(keys([]).includes('ckd') && !keys([]).includes('madeup'), 'clean app: ckd offered, the made-up disease is not');
    ok(keys([made]).includes('madeup'), 'installed (on): the made-up disease is offered');
    ok(!keys([made]).includes('madeplain') && !keys([plain]).includes('madeplain'), 'a module without a generator block is not offered');
    ok(!keys([]).includes('madeup'), 'off or removed (not in the active list): gone');
    const pr = load([made]).profiles;
    ok(checkWanted('madeup', pr) === null && /madeup/.test(checkWanted('madeup', load([]).profiles) || ''), 'asking for it is allowed only while it is offered');
    const cb = cohortBoosts('madeup', pr);
    ok(cb.length === 1 && cb[0].snomed[0] === '99999001' && cb[0].share === made.generator.cohortShare && cohortBoosts('madeup', load([]).profiles).length === 0, 'its generator block is read while installed and gone after');
    ok(checkWanted(false) === null && checkWanted(true) === null && checkWanted('dm2,htn,ckd') === null && /nokey/.test(checkWanted('nokey')), 'false, true and known keys pass; an unknown key is refused');
  }
  // S13.07a: a lab with no built-in scale is generated from the profile's own generator.typical; without one it is not
  {
    const DM = require('./disease-module'), fs = require('fs'), path = require('path');
    const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'disease-modules', 'ckd.json'), 'utf8'));
    const lab = { name: 'ntprobnp', loinc: '33762-6', unit: 'pg/mL' };
    const hf = { ...base, key: 'madelab', analytics: [], labs: [...base.labs, lab], monitoring: [], condition: { ...base.condition, codes: [{ system: 'SNOMED', code: '99999002' }] }, generator: { typical: { ntprobnp: { median: 900, spread: 0.8 } } } };
    const run = prof => {
      const entries = [];
      for (let i = 0; i < 40; i++) entries.push({ resource: { resourceType: 'Patient', id: 'p' + i, birthDate: '1960-01-01' } }, { resource: { resourceType: 'Condition', id: 'c' + i, subject: { reference: 'Patient/p' + i }, code: { coding: [{ code: '99999002' }] }, onsetDateTime: '2020-01-01' } });
      const seeded = k => { let h = [...k].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7); return () => (h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 4294967296; };
      addDiseaseData(entries, seeded, { end: Date.parse('2026-01-01'), years: 6, stats: { medications: 0, observations: 0, procedures: 0, conditions: 0 }, only: 'madelab', profiles: new Map([[prof.key, prof]]) });
      return entries.map(e => e.resource).filter(x => x.resourceType === 'Observation' && x.code.coding[0].code === lab.loinc).map(x => x.valueQuantity.value);
    };
    const v = run(hf), mid = [...v].sort((a, b) => a - b)[v.length >> 1];
    ok(v.length > 40 && mid > 500 && mid < 1600 && v.every(x => x > 200 && x < 3100), `a new lab is generated on the profile's scale (${v.length} results, median ${mid})`);
    ok(run({ ...hf, generator: {} }).length === 0, 'without a scale the new lab is not generated');
    ok(DM.validateProfile(hf).ok, DM.validateProfile(hf).errors.join('; '));
    for (const typical of [{ nosuchlab: { median: 1, spread: 1 } }, { potassium: { median: 4, spread: 0.1 } }, { ntprobnp: { median: 0, spread: 1 } }, { ntprobnp: { median: 9, spread: 1, low: 1 } }])
      ok(!DM.validateProfile({ ...hf, generator: { typical } }).ok, 'refused: ' + JSON.stringify(typical));
  }
  console.log(`synthetic-disease selftest passed (${n} checks)`);
}
