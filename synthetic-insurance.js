'use strict';
// Patterns tracker I2: synthetic Coverage and ExplanationOfBenefit resources (generator option `insurance`). DEMO DATA: payer rules,
// amounts and denial rates are invented, not any real payer's. Not for billing, pricing or reimbursement decisions.
//
// It only APPENDS resources, drawing from its own stream rng2(patient id + ':ins'), from a snapshot of the clinical story taken before
// the messy and uncoded passes. The one field it may change is the demo `payer` Patient extension, so that it agrees with the Coverage.
const T = require('./knowledge').terminology;
const DAY = 86400000, YEAR = 365.25 * DAY;
const PAYER_EXT = 'http://vibe-rounds/fhir/ext/payer';
const FROM_EXT = { Medicare: 'medicare', Medicaid: 'medicaid', Commercial: 'commercial', Uninsured: 'self_pay' };
const TO_EXT = { medicare: 'Medicare', medicaid: 'Medicaid', commercial: 'Commercial', self_pay: 'Uninsured', other_public: 'Other public' };

// payer shares by age at the end date: child (< 18), adult, old (65+). "us_like" follows the payer the patient already has.
const MIXES = {
  public: {
    child: { medicaid: 0.70, other_public: 0.08, commercial: 0.18, self_pay: 0.04 },
    adult: { medicaid: 0.52, other_public: 0.10, medicare: 0.10, commercial: 0.16, self_pay: 0.12 },
    old: { medicare: 0.92, medicaid: 0.05, commercial: 0.02, self_pay: 0.01 }
  },
  private: {
    child: { commercial: 0.85, medicaid: 0.12, self_pay: 0.03 },
    adult: { commercial: 0.82, medicaid: 0.07, medicare: 0.03, self_pay: 0.08 },
    old: { medicare: 0.72, commercial: 0.26, self_pay: 0.02 }
  }
};
// allowed share of billed, yearly deductible, copay [ambulatory, emergency, inpatient, pharmacy], coinsurance, denial rate
const RULES = {
  commercial:   { allowed: 0.65, deductible: 1000, copay: [30, 150, 300, 10], coins: 0.20, deny: 0.07 },
  medicare:     { allowed: 0.45, deductible: 250,  copay: [20, 90, 250, 5],   coins: 0.20, deny: 0.04 },
  medicaid:     { allowed: 0.32, deductible: 0,    copay: [0, 0, 0, 1],       coins: 0,    deny: 0.10 },
  other_public: { allowed: 0.40, deductible: 100,  copay: [10, 50, 100, 5],   coins: 0.05, deny: 0.05 },
  self_pay:     { allowed: 1,    deductible: 0,    copay: [0, 0, 0, 0],       coins: 1,    deny: 0 }
};
const CLASS_IX = { AMB: 0, EMER: 1, IMP: 2, RX: 3 };
const COSTLY_DRUG = /insulin|apixaban|inhaler|albuterol/i;

const cents = n => Math.round(n * 100) / 100;
const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const day = ms => new Date(ms).toISOString().slice(0, 10);

// The clinical facts claims are made from. Taken before the messy / uncoded passes, so those never change the money.
function snapshot(entries) {
  const patients = [], visits = [], fills = [];
  for (const { resource: r } of entries) {
    const pid = r.subject && String(r.subject.reference || '').replace('Patient/', '');
    if (r.resourceType === 'Patient') patients.push({ id: r.id, birth: Date.parse(r.birthDate), resource: r });
    else if (r.resourceType === 'Encounter' && !r.partOf && CLASS_IX[r.class && r.class.code] !== undefined) {   // ICU / rapid-response child stays are billed with their stay
      visits.push({ id: r.id, pid, cls: r.class.code, start: Date.parse(r.period.start), end: Date.parse(r.period.end) });
    } else if (r.resourceType === 'MedicationStatement') {
      const c = r.medicationCodeableConcept || {};
      fills.push({ id: r.id, pid, cls: 'RX', start: Date.parse(r.effectiveDateTime), name: c.text || (c.coding && c.coding[0] && c.coding[0].display) || 'medication' });
    }
  }
  return { patients, visits, fills };
}

function options(o) {
  const pct = o.uninsuredPct === '' || o.uninsuredPct === null || o.uninsuredPct === undefined ? null : Number(o.uninsuredPct);
  return {
    mix: Object.hasOwn(MIXES, o.payerMix) ? o.payerMix : 'us_like',
    uninsured: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) / 100 : null,
    pharmacy: !(o.pharmacyClaims === false || /^(0|false|off|no)$/i.test(String(o.pharmacyClaims))),
    currency: /^[A-Z]{3}$/.test(String(o.currency)) ? o.currency : 'USD'
  };
}

const draw = (r, shares) => {
  const list = Object.entries(shares), total = list.reduce((t, [, w]) => t + w, 0);
  let x = r() * total;
  for (const [k, w] of list) { x -= w; if (x < 0) return k; }
  return list[list.length - 1][0];
};

// Coverage periods of one patient inside [from, end]. A hole between two periods is a gap in coverage.
function periods(r, current, birth, from, end) {
  const out = [], turns65 = birth + 65 * YEAR, latest = r(), before = r(), gap = r(), when = r(), len = r();
  if (current === 'medicare' && turns65 > from && turns65 < end) {
    out.push({ type: before < 0.8 ? 'commercial' : 'medicaid', from, to: turns65 - DAY }, { type: 'medicare', from: turns65 });
    return out;
  }
  if (latest >= 0.25) return [{ type: current, from }];
  const change = from + (0.15 + 0.7 * when) * (end - from);
  const prior = current === 'commercial' ? 'medicaid' : 'commercial';
  const hole = gap < 0.5 ? (30 + 210 * len) * DAY : DAY;
  if (change - hole > from) out.push({ type: prior, from, to: change - hole });
  out.push({ type: current, from: out.length ? change : from });
  return out;
}
function addInsurance(entries, rng2, snap, ctx) {
  const o = options(ctx.options), push = x => entries.push({ fullUrl: `urn:uuid:${x.id}`, resource: x });
  const byPatient = new Map(snap.patients.map(p => [p.id, []]));
  for (const c of [...snap.visits, ...(o.pharmacy ? snap.fills : [])]) if (byPatient.has(c.pid) && Number.isFinite(c.start)) byPatient.get(c.pid).push(c);
  const info = { coverages: 0, claims: 0, uninsured_pct: 0, payer_mix: o.mix, currency: o.currency };
  let uninsured = 0;
  const coverage = (id, pid, type, from, to) => ({
    resourceType: 'Coverage', id, status: to ? 'cancelled' : 'active',
    type: { coding: [{ system: T.PAYER_SYSTEM, code: type, display: T.PAYER_TYPES[type].display }] },
    beneficiary: { reference: 'Patient/' + pid }, payor: [{ display: `Demo ${T.PAYER_TYPES[type].display}` }],
    ...(type === 'self_pay' ? {} : { class: [{ type: { coding: [{ code: 'plan' }] }, value: `DEMO-${type}`, name: `Demo ${type.replace('_', ' ')} plan` }] }),
    period: { start: day(from), ...(to ? { end: day(to) } : {}) }
  });

  for (const p of snap.patients) {
    const r = rng2(p.id + ':ins'), birth = Number.isFinite(p.birth) ? p.birth : ctx.end - 45 * YEAR;
    const age = (ctx.end - birth) / YEAR, band = age >= 65 ? 'old' : age >= 18 ? 'adult' : 'child';
    const ext = (p.resource.extension || []).find(x => x.url === PAYER_EXT);
    const had = (ext && FROM_EXT[ext.valueString]) || 'commercial';
    const roll = r();
    let current = o.mix === 'us_like' ? had : draw(r, MIXES[o.mix][band]);
    if (o.uninsured !== null && age < 65) {   // the "Uninsured %" number is the share of people under 65
      if (roll < o.uninsured) current = 'self_pay';
      else if (current === 'self_pay') current = draw(r, { ...(o.mix === 'us_like' ? { commercial: 0.7, medicaid: 0.3 } : MIXES[o.mix][band]), self_pay: 0 });
    }
    if (ext && current !== had) ext.valueString = TO_EXT[current];
    if (current === 'self_pay') uninsured++;

    const from = Math.max(birth, ctx.end - ctx.years * YEAR);
    const covs = periods(r, current, birth, from, ctx.end).map((s, i) => ({ ...s, id: `${p.id}-cov-${i + 1}` }));
    for (const s of covs) { push(coverage(s.id, p.id, s.type, s.from, s.to)); info.coverages++; }

    const deductibleUsed = {};   // payer|year -> amount
    for (const c of byPatient.get(p.id).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1))) {
      // the period that holds the service date (dates are whole days); a date before the window uses the first period
      const d = day(c.start);
      const cov = covs.find(s => d >= day(s.from) && (!s.to || d <= day(s.to))) || (d < day(covs[0].from) ? covs[0] : null);
      const type = cov ? cov.type : 'self_pay', rule = RULES[type], ix = CLASS_IX[c.cls];
      const amountRoll = r(), ratioRoll = r(), denyRoll = r();
      const los = Math.max(1, Math.round(((c.end || c.start) - c.start) / DAY));
      const base = c.cls === 'AMB' ? 120 + 230 * amountRoll : c.cls === 'EMER' ? 800 + 2700 * amountRoll
        : c.cls === 'IMP' ? (4000 + 2500 * los) * (0.7 + 0.6 * amountRoll)
        : COSTLY_DRUG.test(c.name) ? 150 + 350 * amountRoll : 10 + 70 * amountRoll;
      const billed = cents(base), denied = denyRoll < rule.deny;
      const allowed = denied ? 0 : type === 'self_pay' ? billed : cents(Math.min(billed, billed * rule.allowed * (0.9 + 0.2 * ratioRoll)));
      const key = type + '|' + d.slice(0, 4);
      const deductible = cents(Math.min(allowed, Math.max(0, rule.deductible - (deductibleUsed[key] || 0))));
      deductibleUsed[key] = (deductibleUsed[key] || 0) + deductible;
      const copay = cents(Math.min(rule.copay[ix], allowed - deductible));
      const coinsurance = cents((allowed - deductible - copay) * rule.coins);
      const paid = Math.max(0, cents(allowed - deductible - copay - coinsurance));
      const money = v => ({ value: v, currency: o.currency });
      const total = (code, v) => ({ category: { coding: [{ code }] }, amount: money(v) });
      const contained = cov ? null : coverage('selfpay', p.id, 'self_pay', c.start, c.start);
      push({
        resourceType: 'ExplanationOfBenefit', id: `${c.id}-eob`, status: 'active', use: 'claim',
        type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/claim-type', code: c.cls === 'RX' ? 'pharmacy' : c.cls === 'AMB' ? 'professional' : 'institutional' }] },
        ...(contained ? { contained: [contained] } : {}),
        patient: { reference: 'Patient/' + p.id }, created: iso(c.end || c.start), outcome: 'complete',
        billablePeriod: { start: iso(c.start), end: iso(c.end || c.start) },
        insurance: [{ focal: true, coverage: { reference: cov ? `Coverage/${cov.id}` : '#selfpay' } }],
        item: [{ sequence: 1, productOrService: { text: c.cls === 'RX' ? c.name : `${c.cls} visit` }, ...(c.cls === 'RX' ? {} : { encounter: [{ reference: `Encounter/${c.id}` }] }) }],
        ...(denied ? { adjudication: [{ category: { coding: [{ code: 'denialreason' }] } }] } : {}),
        total: [total('submitted', billed), total('eligible', allowed), total('benefit', paid), total('copay', copay), total('deductible', deductible), total('coinsurance', coinsurance)],
        payment: { amount: money(paid) }
      });
      info.claims++;
    }
  }
  info.uninsured_pct = snap.patients.length ? Math.round(1000 * uninsured / snap.patients.length) / 10 : 0;
  return info;
}

module.exports = { addInsurance, snapshot };
