# Phase I: insurance and cost data

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md` (read that first; open this file only when the task needs it).


### Phase I: Insurance and cost data (new for the whole app, not only Patterns)

Why here: the Analytics tab has utilization and readmission analytics but nothing on who pays or what care costs, and the schema, import and synthetic generator have no insurance data at all. The Patterns blocks (P4b) and the new analytics need it. Everything below is **synthetic and descriptive**: "not for billing, pricing or reimbursement decisions".

Data shape (FHIR resources, decided here so every task agrees): **Coverage** (who is insured by whom, when) and **ExplanationOfBenefit** (an adjudicated claim: billed, allowed, paid, patient share; the plain `Claim` resource has no payment, so ExplanationOfBenefit is the main one and a bare `Claim` is imported as billed only).

| Table (per batch `_<suffix>`) | Columns |
|---|---|
| `fhir_coverage` | `fhir_resource_id`, `fhir_resource_type`, `patient_id`, `status`, `payer_type_code`, `payer_type_system`, `payer_name`, `plan_name`, `period_start`, `period_end`, `json_content`, `ingestion_batch_id`, `imported_at` |
| `fhir_eob` | `fhir_resource_id`, `fhir_resource_type`, `patient_id`, `encounter_id` (nullable), `claim_type` (institutional, professional, pharmacy, other), `status`, `outcome` (complete, denied, partial), `service_start`, `service_end`, `payer_type_code`, `billed_amount`, `allowed_amount`, `paid_amount`, `patient_amount`, `currency`, `json_content`, `ingestion_batch_id`, `imported_at` |

Payer categories: a small coded list in `knowledge.js` terminology (demo values, flagged for owner review): `medicare`, `medicaid`, `commercial`, `self_pay` (uninsured), `other_public`, with display names. The coding uses the US Core "source of payment" style (`payer_type_system` says which list), and the generic names above let a non-US owner choose a different scheme; see question 7.

- [x] **I0. Inventory of every place that lists the eight table families (read only)**
  - FINDINGS (2026-12-13, base 34ca801; line numbers drift, re-grep before editing). Each place below must learn `coverage` and `eob` (I1) unless marked I3.
    - `server.js`: master tables 280 (immunization), 306 (allergy); indexes 405-410; per-batch table defs 637-740 (`{ name: 'fhir_immunization', ...}` 637, allergy 663, column lists 699-706, `DEFS` entry 739-740); resource `switch` / `emit` 859 (add `case 'Coverage'`, `'ExplanationOfBenefit'`, `'Claim'`); `BATCH_TABLE_TYPES` 1117 (batch delete); database overview 1215 (label list) and 1243-1245 (`LIKE 'fhir_..._%'` filter); `standardTables` 1276; type map 1458.
    - `analytics.js`: `refRegex` 3153 (cohort criteria suffix swap); view builder `plain` 3174-3178 (add `cv`, `cl` in I3 with `un()`); `NOT_ALLOWED_TABLES` ~60 and `VIEWS` prompt list ~73 (I3).
    - `knowledge.js`: `TABLE_REF` 554 (use at 987); a hit at 390 (immunization domain, no change).
    - `cohort-specs-routes.js`: `TABLE_REF` 12 (used 35).
    - `spec-cohort.js`: no regex; reads `fhir_${table}_${s}` by name (line 32), comment 5 lists tables. Only needs a change if specs may filter on coverage (not planned).
    - `population.js`, `security.js`, `readonly-lock.js`: no table lists (security.js examples only). `db-readonly.sql`: no per-table list, new tables readable automatically (line 34); check the grants comment at 21.
    - Tests naming the families: `batch-reserved.test.js` 15, `cohort-specs-routes.test.js` 13, `emr-rows.test.js` 19 and 96, `spec-cohort.test.js` 17, `disease-e2e-check.js` 36.
    - Pitfall for the regexes: `\bfhir_(...)\b(?!_)` skips already-suffixed names; `fhir_eob` and `fhir_coverage` contain no other family name, so one alternation each is enough.
  - Done when: the list is in the PROGRESS LOG with line numbers. Test: none.

- [x] **I1. Schema, import and cohort table references**
  - Files: `server.js`, `knowledge.js`, `analytics.js`, `cohort-specs-routes.js` and the files from I0.
  - Do: create the two table families (master and per batch) with indexes on `patient_id` and batch; add `coverage` and `eob` to `DEFS`; add `case 'Coverage'` and `case 'ExplanationOfBenefit'` (and `Claim`, billed only) to the import switch, extracting payer, period, claim type, amounts (`total[]` categories submitted, benefit, copay, deductible, coinsurance; `payment.amount`) and the linked encounter (`item[].encounter`) from the JSON, and safely ignoring a resource with no patient; show them in the database overview and delete them with the batch; extend every `TABLE_REF` regex so a cohort criteria may use `fhir_coverage` and `fhir_eob` (the per-batch suffix swap must keep working, and `fhir_coverage_...` names must not be matched twice). Keep `readonly` grants (`db-readonly.sql`) in step: the read-only role must be able to select the new tables.
  - Done when: a small bundle with 2 Coverage and 3 ExplanationOfBenefit resources imports, appears in the overview with counts, and a cohort with criteria `EXISTS (SELECT 1 FROM fhir_coverage c WHERE c.patient_id = fhir_patient.patient_id AND c.payer_type_code = 'medicare')` resolves per batch.
  - Test: `fixtures/` sample bundle plus a PGlite check; `node --test batch-reserved.test.js cohort-specs-routes.test.js`.

- [x] **I2. Synthetic data generator: insurance option (owner request)**
  - Files: `synthetic.js`, `index.html` (generator form near `synDisease` ~2030-2040, and `synGenerate`), `server.js` (pass the option through), `synthetic-disease.js` (no change expected).
  - Do: new option `insurance` (checkbox "Insurance and claims" under the generator, off by default, with a payer mix select: "US-like", "Mostly public", "Mostly private", and an "Uninsured %" number). When on, add, per patient, **Coverage** resources with periods that follow age and life events (65 and over mostly Medicare, children mostly Medicaid or commercial, working-age mix, a share uninsured, some coverage gaps and switches, e.g. commercial to Medicare at 65), and, per generated Encounter, one **ExplanationOfBenefit** with amounts by class (ambulatory, emergency, inpatient with length of stay), payer allowed ratio, patient share (copay and deductible), a small denial rate that differs by payer, and self-pay claims with no payer payment. Also one pharmacy claim per dispensed medication when the existing generator makes medication fills (optional flag inside the same option). Amounts are in one currency (option, default USD).
    - **Do not change old output**: draw all insurance randomness from the separate stream `rng2(id + ':ins')` (the generator already does this for death and others), so with the option off the bundle is byte for byte what it is today, and an existing seed gives the same patients, conditions, labs and encounters when it is on. The `uncoded` modes ignore insurance (payer categories are coded by construction).
    - The summary returned by the generator gets `insurance: { coverages, claims, uninsured_pct }` and the form shows it.
  - Done when: generating 500 patients with the option on and loading them shows Coverage and ExplanationOfBenefit counts in the overview; payer mix roughly follows the chosen mix; with the option off, `generateBundle({ seed: 7, count: 50 })` equals the saved pre-change output.
  - Test: `node synthetic.js --selftest` (add: determinism both ways, age rules, every claim links to an existing encounter and patient, amounts non-negative with `paid + patient_amount <= allowed`, denied claims have paid 0).

- [x] **I3. Scoped views `cv` (coverage) and `cl` (claims)**
  - Files: `analytics.js` (`resolveScope` view builder, readiness profile).
  - Do: add `cv` (`patient_id, payer_type_code, payer_name, plan_name, status, period_start, period_end`) and `cl` (`patient_id, encounter_id, claim_type, status, outcome, service_start, billed_amount, allowed_amount, paid_amount, patient_amount`) next to `dx ob rx pr al im en`, both restricted to the cohort exactly like the others, and an empty-view fallback when a batch has no such table (same `un()` helper). Add them to `NOT_ALLOWED_TABLES`-style allow lists for the custom analytic so a plain-English query can use them; add `needs` entries so Analytics readiness can say "no coverage data" or "no claims". V1, V3 and V5 do not apply (no text, nothing to enrich): `hasMode` returns na with the reason "insurance data is coded by construction; use V2 or V4".
  - Done when: a custom V2 query `SELECT payer_type_code, count(DISTINCT patient_id) FROM cv GROUP BY 1` runs, and the readiness report lists coverage and claims.
  - Test: `node analytics.js --selftest` plus the I5 check.

- [x] **I4. Insurance and cost analytics on the Analytics tab (owner question: "is it covered?" Answer: no, it is missing)**
  - Existing and kept: encounter utilization and readmissions (`encounter_utilization`, `high_utilizers`, `readmission_drivers`). New analytics, category "Insurance & cost", each V2 (no dates) and V4 (with dates) where meaningful, using the `cv` and `cl` views, small groups hidden below `MIN_CELL_FLOOR` (`pathways.js`):
    1. `payer_mix`: patients by payer type (V2: ever covered; V4: covered on a chosen date, default latest), uninsured share, by age band and sex.
    2. `coverage_continuity` (V4): months insured, gaps over N days, switches between payer types, patients who lost coverage.
    3. `cost_summary`: billed, allowed, paid, patient share, per patient, per encounter, by claim type and (V4) by year.
    4. `high_cost_claimants`: share of total paid by the top 1 % and 5 % of patients, with what they have in common (top conditions, admissions) using min-cell hiding.
    5. `utilization_by_payer`: ambulatory, emergency and inpatient encounters per patient and per 1,000 patients, by payer.
    6. `readmission_by_payer` (V4): 30-day readmission rate by payer (reuse the readmission logic of `readmission_drivers`, do not copy it).
    7. `denials_and_burden`: denial rate and patient out-of-pocket share by payer and claim type.
    8. `cost_by_condition`: cost per patient for patients with a chosen condition (the existing condition dropdown), versus the rest of the cohort.
  - Also: a dashboard group "Insurance & cost" (`DASH_DOMAINS` and a playbook), the method table text on the Capabilities tab (replace "Cost / Financial is not supported" with what is now supported and what is not: no pricing, no risk adjustment, no actuarial models), `README.md`, `about.html`, and `index.html` readiness wording. Every analytic's description says: descriptive, unadjusted, synthetic, not for billing or reimbursement.
  - Done when: after generating data with insurance on, each analytic returns rows in V2 and V4, and on data without insurance each says "no coverage / claims data" instead of failing.
  - Test: `node analytics.js --selftest` (each analytic's SQL builds, V1 / V3 / V5 are `na`).

- [x] **I5. Insurance check on a real SQL engine**
  - Do: `insurance-sql-check.js` (PGlite, same harness style as `disease-sql-check.js`) with about 8 planted patients whose payers, gaps and claims are known; assert each analytic's numbers by hand. Add `npm run check:insurance`.
  - Done when: all assertions pass.

- [x] **I6. Docs, and (optional) patient explorer**
  - Do: README section "Insurance and cost data", CHANGES entry, `docs/` page on the data shape and on how to import real Coverage and ExplanationOfBenefit; optional: show coverage periods and claims in the patient explorer.
