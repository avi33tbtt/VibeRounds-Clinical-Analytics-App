// Pattern block catalog (task P4b). Pure data and validators, no database.
// The Patterns page (UI) and the English-to-query prompt (P9) both read this one file.
// Self-test:  node pattern-blocks.js --selftest
// Availability comes from the P4a findings (docs/tracker/PHASE2-BLOCKS.md). `needs` says what data a block depends on;
// the server must check it against the real cohort at build time and show "needs data" when it is missing.
'use strict';

const VIEWS = ['p', 'dx', 'ob', 'rx', 'pr', 'al', 'im', 'en', 'cv', 'cl'];
const GROUPS = ['Disease', 'Labs', 'Drugs', 'Procedures', 'Safety', 'Prevention', 'Demographic', 'Utilization', 'Hospital', 'Insurance', 'Outcome'];
const SYSTEMS = ['snomed', 'icd10', 'loinc', 'rxnorm', 'cvx'];   // keys of knowledge.js SYS_LABEL (other = no system)
const MODES = ['v1', 'v2', 'v3', 'v4', 'v5'];
const CODED_MODES = MODES, NO_TEXT = ['v2', 'v3', 'v4', 'v5'], DATED = ['v4', 'v5'];
const HIERARCHY_SYSTEMS = ['snomed'];   // others are exact unless a link file was loaded (terminology.js decides at run time)
const NEEDS = {
  data: 'in every FHIR import',
  inpatient: 'synthetic inpatient option, or a feed that sends it',
  coverage: 'Coverage resources (Phase I, view cv)',
  claims: 'ExplanationOfBenefit resources (Phase I, view cl)',
  nothing: 'nothing in the data today'
};
const PARAM_TYPES = ['codes', 'select', 'number', 'text', 'boolean'];

const P = {
  codes: { name: 'codes', label: 'Codes', type: 'codes' },
  match: { name: 'match', label: 'Match', type: 'select', options: ['exact', 'descendants', 'ancestors'], default: 'exact' },
  window: { name: 'window_days', label: 'Within the last N days', type: 'number', min: 1, max: 3650, modes: DATED },
  num: (name, label, min, max, extra) => Object.assign({ name, label, type: 'number', min, max }, extra || {})
};
const OP = (n, l) => ({ name: n, label: l, type: 'select', options: ['lt', 'lte', 'gt', 'gte', 'eq', 'ne', 'between'], default: 'gte' });
const clsOpt = { name: 'cls', label: 'Encounter class', type: 'select', options: ['IMP', 'EMER', 'AMB'], default: 'IMP' };
const payerOpt = { name: 'payer_types', label: 'Payer types', type: 'select', options: ['medicare', 'medicaid', 'commercial', 'self_pay', 'other_public'], multiple: true };
const amountKind = { name: 'amount_kind', label: 'Amount', type: 'select', options: ['billed', 'allowed', 'paid', 'patient'], default: 'paid' };

const BLOCKS = [
  { id: 'condition', label: 'Condition', group: 'Disease', fhir: 'Condition', view: 'dx', systems: ['snomed', 'icd10'], hierarchy: true, modes: CODED_MODES, needs: 'data', defaultSystems: ['snomed', 'icd10'],
    params: [P.codes, P.match, { name: 'active_only', label: 'Active only', type: 'boolean' }, P.window] },
  { id: 'lab', label: 'Lab result', group: 'Labs', fhir: 'Observation', view: 'ob', systems: ['loinc'], hierarchy: false, modes: CODED_MODES, needs: 'data', defaultSystems: ['loinc'],
    params: [P.codes, OP('value_op', 'Value is'), P.num('value', 'Value', -1e9, 1e9), { name: 'unit', label: 'Unit (required with a value)', type: 'text', maxLength: 40 },
      { name: 'pick', label: 'Which result', type: 'select', options: ['any', 'first', 'last', 'mean'], default: 'any', modes: DATED }, { name: 'abnormal', label: 'Abnormal flag only', type: 'boolean' }, P.window] },
  { id: 'medication', label: 'Medication', group: 'Drugs', fhir: 'MedicationRequest', view: 'rx', systems: ['rxnorm'], hierarchy: false, modes: CODED_MODES, needs: 'data', defaultSystems: ['rxnorm'],
    params: [P.codes, P.match, { name: 'active_only', label: 'Active only', type: 'boolean' }, P.window] },
  { id: 'procedure', label: 'Procedure', group: 'Procedures', fhir: 'Procedure', view: 'pr', systems: ['snomed'], hierarchy: true, modes: CODED_MODES, needs: 'data', defaultSystems: ['snomed'],
    params: [P.codes, P.match, P.window] },
  { id: 'allergy', label: 'Allergy', group: 'Safety', fhir: 'AllergyIntolerance', view: 'al', systems: ['rxnorm', 'snomed'], hierarchy: true, modes: CODED_MODES, needs: 'data', defaultSystems: ['snomed'],
    params: [P.codes, P.match, { name: 'active_only', label: 'Active only', type: 'boolean' }] },
  { id: 'immunization', label: 'Immunization', group: 'Prevention', fhir: 'Immunization', view: 'im', systems: ['cvx'], hierarchy: false, modes: CODED_MODES, needs: 'data', defaultSystems: ['cvx'],
    params: [P.codes, P.window] },
  { id: 'demographic', label: 'Age, sex', group: 'Demographic', fhir: 'Patient', view: 'p', systems: [], hierarchy: false, modes: MODES, needs: 'data',
    params: [OP('age_op', 'Age is'), P.num('age', 'Age (years)', 0, 120), { name: 'sex', label: 'Sex', type: 'select', options: ['female', 'male', 'other', 'unknown'] }] },
  { id: 'utilization', label: 'Visits in a window (admissions, ED, outpatient)', group: 'Utilization', fhir: 'Encounter', view: 'en', systems: [], hierarchy: false, modes: NO_TEXT, needs: 'data',
    params: [clsOpt, OP('count_op', 'Count is'), P.num('count', 'Count', 0, 1000), P.num('window_days', 'Within the last N days', 1, 3650, { modes: DATED })] },
  { id: 'los', label: 'Length of stay', group: 'Hospital', fhir: 'Encounter', view: 'en', systems: [], hierarchy: false, modes: NO_TEXT, needs: 'data',
    params: [OP('days_op', 'Days are'), P.num('days', 'Days', 0, 3650), P.window] },
  { id: 'icu', label: 'ICU stay', group: 'Hospital', fhir: 'Encounter', view: 'en', systems: [], hierarchy: false, modes: NO_TEXT, needs: 'inpatient',
    params: [P.window] },
  { id: 'readmission', label: 'Readmission within N days', group: 'Hospital', fhir: 'Encounter', view: 'en', systems: [], hierarchy: false, modes: DATED, needs: 'data',
    params: [P.num('days', 'Days after discharge', 1, 365, { default: 30 }), P.window] },
  { id: 'discharge', label: 'Discharge disposition', group: 'Hospital', fhir: 'Encounter', view: 'en', systems: [], hierarchy: false, modes: NO_TEXT, needs: 'inpatient',
    params: [{ name: 'disposition', label: 'HL7 discharge disposition code(s), comma separated', type: 'text', maxLength: 200 }, P.window] },
  { id: 'payer', label: 'Payer type, or uninsured', group: 'Insurance', fhir: 'Coverage', view: 'cv', systems: [], hierarchy: false, modes: NO_TEXT, needs: 'coverage',
    params: [Object.assign({}, payerOpt), { name: 'uninsured', label: 'Uninsured', type: 'boolean' }, { name: 'on', label: 'On date (empty = ever)', type: 'text', maxLength: 10, modes: DATED }] },
  { id: 'coverage_gap', label: 'Coverage gap', group: 'Insurance', fhir: 'Coverage', view: 'cv', systems: [], hierarchy: false, modes: DATED, needs: 'coverage',
    params: [OP('gap_op', 'Days without coverage'), P.num('days', 'Days', 0, 3650), P.num('window_days', 'In the last N days', 1, 3650, { default: 365 })] },
  { id: 'claim_amount', label: 'Claim amount', group: 'Insurance', fhir: 'ExplanationOfBenefit', view: 'cl', systems: [], hierarchy: false, modes: NO_TEXT, needs: 'claims',
    params: [amountKind, { name: 'agg', label: 'Summed or largest', type: 'select', options: ['sum', 'max'], default: 'sum' }, OP('amount_op', 'Amount is'), P.num('amount', 'Amount (USD)', 0, 1e9), P.window] },
  { id: 'claim_count', label: 'Claim count, denied claims', group: 'Insurance', fhir: 'ExplanationOfBenefit', view: 'cl', systems: [], hierarchy: false, modes: NO_TEXT, needs: 'claims',
    params: [{ name: 'denied_only', label: 'Denied only', type: 'boolean' }, OP('count_op', 'Count is'), P.num('count', 'Count', 0, 100000), P.window] },
  { id: 'high_cost', label: 'High-cost patient (top N percent of paid)', group: 'Insurance', fhir: 'ExplanationOfBenefit', view: 'cl', systems: [], hierarchy: false, modes: DATED, needs: 'claims',
    params: [P.num('percent', 'Top percent', 1, 50, { default: 5 }), P.num('window_days', 'In the last N days', 1, 3650, { default: 365 })] },
  { id: 'death', label: 'Death', group: 'Outcome', fhir: 'Patient', view: 'p', systems: [], hierarchy: false, modes: MODES, needs: 'data',
    params: [{ name: 'died', label: 'Died', type: 'boolean', default: true }, P.window] },
  { id: 'last_seen_gap', label: 'Last-seen gap', group: 'Outcome', fhir: 'Encounter', view: 'en', systems: [], hierarchy: false, modes: DATED, needs: 'data',
    params: [P.num('days', 'No encounter for at least N days', 1, 3650)] }
];
// Not buildable today (P4a): serviceType and Location have no data. Listed so the UI can say why they are missing.
const UNAVAILABLE = [{ id: 'service_type', label: 'Service type', needs: 'nothing', why: 'No Encounter.serviceType in the synthetic data or the EMR fixtures.' },
  { id: 'location', label: 'Location / organization', needs: 'nothing', why: 'Location is not imported and Encounters carry no serviceProvider.' }];

// Pure. Returns a list of plain-language problems (empty = valid).
function validateCatalog(blocks = BLOCKS) {
  const err = [], ids = new Set();
  for (const b of blocks) {
    const at = `block "${b && b.id}"`;
    if (!b || !/^[a-z][a-z0-9_]*$/.test(b.id || '')) { err.push(`${at}: id must be lower case letters, digits and _`); continue; }
    if (ids.has(b.id)) err.push(`${at}: duplicate id`); ids.add(b.id);
    if (!b.label) err.push(`${at}: no label`);
    if (!GROUPS.includes(b.group)) err.push(`${at}: unknown group "${b.group}"`);
    if (!b.fhir) err.push(`${at}: no FHIR element`);
    if (!VIEWS.includes(b.view)) err.push(`${at}: view "${b.view}" is not in the allowed list`);
    for (const s of b.systems || []) if (!SYSTEMS.includes(s)) err.push(`${at}: unknown system "${s}"`);
    if (b.defaultSystems !== undefined && (!Array.isArray(b.defaultSystems) || !b.defaultSystems.length || b.defaultSystems.some(s => !(b.systems || []).includes(s)))) err.push(`${at}: defaultSystems must be a non-empty subset of systems`);
    if ((b.systems || []).length && !b.defaultSystems) err.push(`${at}: a coded block needs defaultSystems`);
    if (b.hierarchy && !(b.systems || []).some(s => HIERARCHY_SYSTEMS.includes(s))) err.push(`${at}: hierarchy yes needs a SNOMED system`);
    if (!Array.isArray(b.modes) || !b.modes.length || b.modes.some(m => !MODES.includes(m))) err.push(`${at}: modes must be a non-empty list of v1..v5`);
    if (!NEEDS[b.needs]) err.push(`${at}: unknown needs "${b.needs}"`);
    if (['cv', 'cl'].includes(b.view) && b.modes.includes('v1')) err.push(`${at}: insurance blocks have no V1 text mode`);
    const names = new Set();
    for (const p of b.params || []) {
      const pa = `${at} param "${p && p.name}"`;
      if (!p || !/^[a-z][a-z0-9_]*$/.test(p.name || '')) { err.push(`${pa}: bad name`); continue; }
      if (names.has(p.name)) err.push(`${pa}: duplicate`); names.add(p.name);
      if (!p.label) err.push(`${pa}: no label`);
      if (!PARAM_TYPES.includes(p.type)) err.push(`${pa}: unknown type "${p.type}"`);
      if (p.type === 'number') {
        if (!Number.isFinite(p.min) || !Number.isFinite(p.max) || p.min > p.max) err.push(`${pa}: a number needs min and max bounds`);
        else if (p.default !== undefined && (p.default < p.min || p.default > p.max)) err.push(`${pa}: default outside the bounds`);
      }
      if (p.type === 'select' && (!Array.isArray(p.options) || !p.options.length)) err.push(`${pa}: a select needs options`);
      if (p.type === 'select' && p.default !== undefined && !p.options.includes(p.default)) err.push(`${pa}: default is not an option`);
      if (p.type === 'text' && !(p.maxLength > 0)) err.push(`${pa}: text needs maxLength`);
      if (p.modes && p.modes.some(m => !b.modes.includes(m))) err.push(`${pa}: modes outside the block's modes`);
      if (p.modes && p.modes.some(m => !MODES.includes(m))) err.push(`${pa}: unknown mode`);
      if (p.name === 'codes' && !(b.systems || []).length) err.push(`${pa}: codes need at least one system`);
    }
  }
  return err;
}

// Pure. Catalog shaped for the UI and the prompt: grouped, with availability resolved from facts the server counted.
// facts = { coverage: n, claims: n, inpatient: n } row counts in the cohort (missing = unknown = treated as none).
function describeCatalog(facts = {}) {
  const have = { data: true, inpatient: Number(facts.inpatient) > 0, coverage: Number(facts.coverage) > 0, claims: Number(facts.claims) > 0 };
  const groups = GROUPS.map(g => ({ group: g, blocks: BLOCKS.filter(b => b.group === g).map(b => ({ ...b, available: !!have[b.needs], needsText: NEEDS[b.needs] })) })).filter(g => g.blocks.length);
  return { groups, unavailable: UNAVAILABLE };
}
const getBlock = id => BLOCKS.find(b => b.id === id) || null;

module.exports = { BLOCKS, UNAVAILABLE, VIEWS, GROUPS, SYSTEMS, MODES, NEEDS, validateCatalog, describeCatalog, getBlock };

module.exports.selftest = () => {
  const assert = require('assert');
  assert.deepStrictEqual(validateCatalog(), [], 'the shipped catalog must validate');
  assert.strictEqual(BLOCKS.length, 19);
  // every P4b table row has a block
  for (const id of ['condition', 'lab', 'medication', 'procedure', 'allergy', 'immunization', 'demographic', 'utilization', 'los', 'icu', 'readmission', 'discharge', 'payer', 'coverage_gap', 'claim_amount', 'claim_count', 'high_cost', 'death', 'last_seen_gap'])
    assert(getBlock(id), 'missing block ' + id);
  // hierarchy only where SNOMED is a system; readmission defaults to 30 days
  assert.deepStrictEqual(BLOCKS.filter(b => b.hierarchy).map(b => b.id), ['condition', 'procedure', 'allergy']);
  // P5b: each coded block opens with its domain's default systems
  assert.deepStrictEqual(Object.fromEntries(BLOCKS.filter(b => b.defaultSystems).map(b => [b.id, b.defaultSystems])),
    { condition: ['snomed', 'icd10'], lab: ['loinc'], medication: ['rxnorm'], procedure: ['snomed'], allergy: ['snomed'], immunization: ['cvx'] });
  assert.strictEqual(getBlock('readmission').params.find(p => p.name === 'days').default, 30);
  // the validator catches broken blocks
  const bad = (patch, re) => { const e = validateCatalog([Object.assign({}, getBlock('condition'), patch)]); assert(e.some(x => re.test(x)), JSON.stringify(patch) + ' -> ' + e.join(' | ')); };
  bad({ view: 'zz' }, /view/);
  bad({ group: 'Nope' }, /group/);
  bad({ systems: ['x'] }, /system/);
  bad({ defaultSystems: ['loinc'] }, /defaultSystems/);
  bad({ defaultSystems: undefined }, /needs defaultSystems/);
  bad({ modes: ['v9'] }, /modes/);
  bad({ needs: 'magic' }, /needs/);
  bad({ systems: ['loinc'], hierarchy: true }, /SNOMED/);
  bad({ params: [{ name: 'n', label: 'N', type: 'number' }] }, /bounds/);
  bad({ params: [{ name: 'n', label: 'N', type: 'number', min: 0, max: 5, default: 9 }] }, /default/);
  bad({ params: [{ name: 'n', label: 'N', type: 'select', options: ['a'], default: 'b' }] }, /default/);
  bad({ params: [{ name: 'a', label: 'A', type: 'boolean' }, { name: 'a', label: 'A', type: 'boolean' }] }, /duplicate/);
  assert(validateCatalog([getBlock('lab'), getBlock('lab')]).some(x => /duplicate id/.test(x)));
  assert(validateCatalog([{ ...getBlock('payer'), modes: ['v1', 'v4'] }]).some(x => /V1/.test(x)));
  // availability follows the counted facts, never an assumption
  const flat = f => describeCatalog(f).groups.flatMap(g => g.blocks);
  const av = (f, id) => flat(f).find(b => b.id === id).available;
  assert.strictEqual(av({}, 'condition'), true);
  assert.strictEqual(av({}, 'payer'), false); assert.strictEqual(av({ coverage: 3 }, 'payer'), true);
  assert.strictEqual(av({ coverage: 3 }, 'claim_amount'), false); assert.strictEqual(av({ claims: 1 }, 'high_cost'), true);
  assert.strictEqual(av({}, 'icu'), false); assert.strictEqual(av({ inpatient: 2 }, 'discharge'), true);
  assert.strictEqual(describeCatalog().unavailable.length, 2);
  console.log('pattern-blocks selftest OK (' + BLOCKS.length + ' blocks)');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest();
