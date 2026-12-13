'use strict';
// Patterns tracker I1: turns FHIR Coverage, ExplanationOfBenefit and Claim resources into the columns of fhir_coverage_<batch> and fhir_eob_<batch>.
// Pure (no database). PROTOTYPE: synthetic or de-identified data only; not for billing, pricing or reimbursement decisions.
//
// Rules that are choices of this app, not of FHIR:
//   * claim_type is institutional / professional / pharmacy / other (oral, vision and unknown are "other").
//   * FHIR has no "denied" outcome. A claim is `denied` when outcome says "denied", or an adjudication has category `denialreason` and nothing was paid.
//   * allowed_amount is the total "eligible" (or "allowed"); without one it is benefit + patient share when a benefit is stated, else empty.
//   * A bare Claim has billed only. It is stored under the id "Claim/<id>" so it can never overwrite an ExplanationOfBenefit with the same id.

const arr = v => (Array.isArray(v) ? v : []);
const ref = r => {
  const s = r && typeof r.reference === 'string' ? r.reference : '';
  return s ? s.replace(/^urn:uuid:/, '').replace(/^.*?\b(?:Patient|Encounter|Coverage|Claim)\//, '') || null : null;
};
const patientOf = (...refs) => { for (const r of refs) { const id = ref(r); if (id) return id; } return null; };
const text = (v, max) => (v === undefined || v === null || v === '') ? null : String(v).replace(/\u0000/g, '').slice(0, max);
const code = c => (c && arr(c.coding)[0] && arr(c.coding)[0].code) || null;
const num = v => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const cents = n => (n === null ? null : Math.round(n * 100) / 100);
const sum = list => { const n = list.filter(v => v !== null); return n.length ? cents(n.reduce((a, b) => a + b, 0)) : null; };

const CLAIM_TYPES = ['institutional', 'professional', 'pharmacy'];
const claimType = r => { const c = String(code(r.type) || '').toLowerCase(); return CLAIM_TYPES.includes(c) ? c : 'other'; };

// patient, payer and period of one Coverage. null = no patient, so nothing is stored. `payerSystem` is preferred when a resource has several codings.
function coverageRow(r, payerSystem) {
  const patientId = patientOf(r.beneficiary, r.patient, r.subject);
  if (!patientId) return null;
  const codings = arr(r.type && r.type.coding);
  const c = codings.find(x => x && x.system === payerSystem) || codings[0] || {};
  const plan = arr(r.class).find(x => x && code(x.type) === 'plan') || {};
  const payer = arr(r.payor)[0] || r.insurer || {};
  return {
    patient_id: patientId,
    status: text(r.status, 50),
    payer_type_code: text(c.code, 100),
    payer_type_system: text(c.system, 255),
    payer_name: text(payer.display, 255),
    plan_name: text(plan.name || (plan.value && plan.value.value) || plan.value, 255),
    period_start: (r.period && r.period.start) || null,
    period_end: (r.period && r.period.end) || null
  };
}

// every adjudication entry of a claim: claim level, item level
const adjudications = r => [...arr(r.adjudication), ...arr(r.item).flatMap(i => arr(i && i.adjudication))];

// Total of one adjudication category: the claim's `total[]` when it has that category, else the sum over the items. null = not stated.
function total(r, ...categories) {
  for (const cat of categories) {
    const inTotal = arr(r.total).filter(t => code(t && t.category) === cat);
    const list = inTotal.length ? inTotal : arr(r.item).flatMap(i => arr(i && i.adjudication)).filter(a => code(a && a.category) === cat);
    const s = sum(list.map(x => num(x.amount && x.amount.value)));
    if (s !== null) return s;
  }
  return null;
}

function servicePeriod(r) {
  const p = r.billablePeriod || {};
  if (p.start || p.end) return [p.start || p.end, p.end || p.start];
  const dates = arr(r.item).flatMap(i => i ? [i.servicedDate, i.servicedPeriod && i.servicedPeriod.start, i.servicedPeriod && i.servicedPeriod.end] : [])
    .filter(d => typeof d === 'string').sort();
  return dates.length ? [dates[0], dates[dates.length - 1]] : [null, null];
}

const encounterOf = r => { for (const i of arr(r.item)) for (const e of arr(i && i.encounter)) { const id = ref(e); if (id) return id; } return null; };

const firstMoney = r => [...arr(r.total).map(t => t && t.amount), r.payment && r.payment.amount, r.total && r.total.currency ? r.total : null,
  ...adjudications(r).map(a => a && a.amount)].find(m => m && m.currency);

// The claim's insurance entry to read the payer from: the focal one, else the first.
const coverageRefOf = r => { const list = arr(r.insurance); const i = list.find(x => x && x.focal === true) || list[0]; return (i && i.coverage) || null; };

// Payer code of a Coverage carried inside the claim (`contained` + "#id" reference). Coverage resources of their own are joined in the database.
function containedPayer(r, payerSystem) {
  const want = coverageRefOf(r);
  if (!want || !String(want.reference || '').startsWith('#')) return null;
  const c = arr(r.contained).find(x => x && x.resourceType === 'Coverage' && `#${x.id}` === want.reference);
  const row = c && coverageRow({ ...c, beneficiary: c.beneficiary || r.patient }, payerSystem);
  return row ? row.payer_type_code : null;
}

// One ExplanationOfBenefit or bare Claim. null = no patient, so nothing is stored.
function claimRow(r, payerSystem) {
  const patientId = patientOf(r.patient, r.subject);
  if (!patientId) return null;
  const [start, end] = servicePeriod(r);
  const money = firstMoney(r);
  const row = {
    patient_id: patientId,
    encounter_id: encounterOf(r),
    claim_type: claimType(r),
    status: text(r.status, 50),
    outcome: null,
    service_start: start,
    service_end: end,
    payer_type_code: containedPayer(r, payerSystem),
    billed_amount: null, allowed_amount: null, paid_amount: null, patient_amount: null,
    currency: text(money && money.currency, 10)
  };
  if (r.resourceType === 'Claim') {
    row.billed_amount = num(r.total && r.total.value) ?? sum(arr(r.item).map(i => num(i && i.net && i.net.value)));
    return row;
  }
  const benefit = total(r, 'benefit');
  const share = sum([total(r, 'copay'), total(r, 'deductible'), total(r, 'coinsurance')]);
  row.billed_amount = total(r, 'submitted');
  row.paid_amount = num(r.payment && r.payment.amount && r.payment.amount.value) ?? benefit;
  row.patient_amount = share;
  row.allowed_amount = total(r, 'eligible', 'allowed') ?? (benefit === null ? null : sum([benefit, share]));
  const denialReason = adjudications(r).some(a => code(a && a.category) === 'denialreason');
  row.outcome = r.outcome === 'denied' || (denialReason && !row.paid_amount) ? 'denied' : text(r.outcome, 50);
  return row;
}

// Claims named by an ExplanationOfBenefit of the same bundle: those are not "bare" and are not stored a second time.
const claimsCovered = entries => new Set(arr(entries).map(e => e && e.resource).filter(r => r && r.resourceType === 'ExplanationOfBenefit').map(r => ref(r.claim)).filter(Boolean));

module.exports = { coverageRow, claimRow, claimsCovered };
