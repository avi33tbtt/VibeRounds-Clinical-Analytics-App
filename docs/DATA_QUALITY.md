# Data Quality Engine: design (S34.26 / DQ1)

> **PROTOTYPE. Synthetic data only. Not for clinical use.** Written 2026-12-16. Docs only; no code yet. The same file is in the Case and Cohort repos.

Release 1: structural validation, completeness, duplicates, per-output denominators. Not in release 1: AI, clinical plausibility, terminology mapping. Output is descriptive, never a finding or advice.

## 1. The `quality` object
Built on the server, carried on every analytic result. The page only displays it.

```json
{
  "version": 1,
  "status": "computed",
  "reason": null,
  "population": { "unit": "patient", "total": 120, "eligible": 40, "excluded": 75, "unresolved": 5, "coverage": 0.889 },
  "elements": [ { "key": "hba1c", "label": "HbA1c", "present": 34, "missing": 1, "unknown": 1, "notAssessed": 1,
                  "invalid": 2, "conflicting": 1, "notApplicable": 0, "noRecord": 0, "duplicated": 3 } ],
  "output": { "denominator": 34, "excluded": [ { "reason": "invalid", "count": 2 } ], "coverage": 0.85 },
  "refs": { "hba1c.invalid": [ { "resource": "Observation", "id": "obs-9" } ] }
}
```

- `status`: `computed` or `not-computed` (with `reason`). Never show zeros for something that was not computed.
- `population`: `total = eligible + excluded + unresolved`. `unresolved` = eligibility cannot be decided (e.g. no birth date for an age rule). `coverage = eligible / (eligible + unresolved)`, `null` if that is 0.
- `elements`: counted over **eligible** members. The member counts (`present` to `noRecord`) add up to `eligible`. `duplicated` counts extra records, not members, and is outside that sum.
- `output.denominator` = eligible members with a usable value for every required element. `output.coverage = denominator / eligible`. Each excluded member is counted once, under the first reason in the order of section 2.
- `refs`: at most 50 per key, for drill-down (S34.35, S34.36). Ids only, no values. `elements[].truncated: true` when cut.
- Case app: the unit is the case. For list analytics (one case) `unit` is `record` and the counts are that case's records.
  - Record unit (S34.31c2): each record of a listed type is one member (`id` is `Type/id`); `eligible(member)` is asked per record; an element counts only records of its own type and has `total` (its counts add up to `total`, not to `eligible`; `total` is at most `population.eligible`); a record is usable when it is present for every required element of its type. No `conflicting` and no `noRecord` in this unit. Duplicate extras and entered-in-error records are not members.
  - An element's `resource` may be a type or a list of types (e.g. `MedicationRequest` and `MedicationStatement`, because the stores keep one or the other).
- Cohort app: the small-cell rule applies to every count, including `quality`; suppressed numbers are `null`, and `refs` are omitted for them.

## 2. Categories, read from the stored FHIR JSON
The six categories are never merged. Read `json_content`, not the table columns: the columns lose information (`gender` becomes `'unknown'` when absent; `effective_date` falls back to `issued`; `onset_date` falls back to `recordedDate`).

First match wins, per record:

| Order | Category | Read as |
|---|---|---|
| 0 | (dropped) | `status` / `verificationStatus` = `entered-in-error`: not counted in any category, reported as a note |
| 1 | invalid | fails section 3 |
| 2 | not applicable | `dataAbsentReason` = `not-applicable`, or the output's own rule (e.g. a sex-specific screening) |
| 3 | not assessed | `status` = `not-done`; `dataAbsentReason` = `not-performed`; `Observation.status` = `cancelled`; `statusReason` on a not-done record |
| 4 | unknown | `dataAbsentReason` starting `unknown` or `asked-unknown`, `asked-declined`, `masked`; the value `unknown` as recorded (`gender`, `status`); SNOMED CT 261665006 |
| 5 | missing | the record exists but has no value, date or code that the element needs, and no reason |
| 6 | present | none of the above |

Per member (patient or case), over that member's records for one element:
- **conflicting**: two present records with the same code and the same effective date-time (same date for Condition) and different values or units; or two `birthDate` or `gender` values.
- else the best record wins: present, not assessed, unknown, invalid, missing, not applicable.
- **no record** (`noRecord`): no record at all. It is **not** "not assessed" and not a negative (CD-8). Show it as "no record found". This is a seventh count, kept apart from `missing`.

`ServiceRequest` is not stored by either app, so an order without a result cannot be seen. Release 1 reads "not assessed" only from the statements above. Storing orders would be a new row.

## 3. Structural validation (S34.27)
| Code | Check |
|---|---|
| `REQUIRED` | `resourceType`, `id`; subject or patient; `status` where FHIR requires it; `code` (or `medicationCodeableConcept` / `medicationReference`, `vaccineCode`) |
| `BAD_DATE` | a given date is not a real FHIR date or dateTime, is before the birth date, or is in the future; a period ends before it starts |
| `CODE_NO_SYSTEM` | a `coding` has `code` without `system` |
| `BAD_VALUE` | `valueQuantity.value` is not a finite number |
| `BROKEN_REF` | a subject, encounter or medication reference does not resolve inside the same batch |

A code with no system and only text is not invalid; it is reported, and terminology is not judged. An issue is `{ code, path, ref: { resource, id } }`. Only `BAD_DATE`, `BAD_VALUE` and a missing subject make a value **invalid** for an element; the other issues are listed and the value stays usable.

## 4. Duplicates (S34.29)
Counted, never deleted or left out silently.
- Same `resourceType` + `id` more than once. The tables keep one row per id (upsert), so this is only seen at import or in a bundle.
- Same patient, resource type, system + code, effective date-time, value and unit, under different ids. A record with no date is never matched.
One record of a duplicate set counts toward `present`; the rest go to `duplicated`.

## 5. Shared file and copy check
- Source: `data-quality.js` in the **Case** repo root. Pure: no database, network, clock (`asOf` is passed in) or LLM. Exports `validateResource`, `classify`, `findDuplicates`, `withQuality(result, spec)`; self-test with `node data-quality.js --selftest`.
- Cohort: byte copy in `dq-copy/data-quality.js` with `dq-copy/PROVENANCE.json` (Case commit, sha256), made by `node dq-copy-sync.js <case clone>` (`--check <clone>` compares). `dq-copy.test.js` fails if the file's hash differs from the provenance. Never edit the copy.
- `spec`: `{ unit, eligible(member) -> 'yes'|'no'|'unknown', elements: [{ key, label, resource, codes, needs: ['value','date','code'], required }] }`.

## 6. Cohort: where the counting runs
Cohort analytics aggregate in SQL, while the module classifies resources in JavaScript. **Proposed:** the server reads the eligible patients' `json_content` for the needed resource types in pages (read-only pool) and feeds the module, so there is one rule. Above 200,000 records the result is `not-computed` with that reason; no sampling. If this is too slow, a SQL version may be added only with a test that it gives the same counts as the module.

## 7. Denominator rules
"Usable" = category present. Rules are by family; the exact eligibility of each analytic is the one in its own code, and S34.31 / S34.33 must reuse it, not restate it. Where an analytic has its own time window or exclusions (short follow-up, prior exposure), those are `excluded` reasons.

### Case
| Rule | Eligible | Denominator | Analytics |
|---|---|---|---|
| C1 list | the case's records of the types listed | records usable for code (and date in V4) | `case-snapshot`, `problem-list`, `medication-history`, `allergy-profile`, `encounter-history`, `lab-trends`, `what-changed`, `case-pathway` |
| C2 count over conditions / drugs | selected cases | cases with at least one usable record | `comorbidity-burden`, `medication-safety` |
| C3 disease measure | cases with the disease's code (age / sex rule of the measure) | eligible cases with a usable value of the measured element in the window | `chronic-control`, `dm2-hba1c-control`, `htn-bp-control` (systolic **and** diastolic) |
| C4 disease treatment / safety / follow-up | cases with the disease's codes (both for the bundle) | eligible cases with usable inputs for that row | `dm2-treatment`, `dm2-screening`, `dm2-safety`, `dm2-complications`, `htn-treatment`, `htn-safety`, `htn-risk-followup`, `dm2-htn-bundle`, `ckd-staging` |
| C5 screening | `eligibleOf`: age and sex rule; missing age or sex = unresolved | eligible cases (no record is the gap, not an exclusion) | `care-gaps` |
| C6 quality itself | all selected cases | all | `data-quality` |

### Cohort
| Rule | Eligible | Denominator | Analytics |
|---|---|---|---|
| P1 patients | all patients in scope | patients with usable grouping fields (gender, birth date, race, ...) | `demographics`, `equity_check`, `region_payer`, `multimorbidity`, `high_utilizers`, `risk_stratification` |
| P2 condition group | patients with the condition code | condition group (for a "% with X" output, no record is not an exclusion) | `condition_prevalence`, `comorbidity`, `chronic_candidates`, `treatment_patterns`, `treatment_links`, `medication_sequence`, `checkpoint_timing` |
| P3 measured value | the analytic's disease or test group | eligible patients with a usable value | `lab_vital_summary`, `lab_ranges`, `chronic_control`, `guideline_adherence`, `derived_values` (all inputs) |
| P4 eligibility rule | the rule's age, sex and condition; unknown = unresolved | eligible patients | `preventive_screening`, `vaccination_coverage` |
| P5 records | records of the type in scope | records usable for code and date | `medication_utilization`, `procedure_volume`, `allergy_profile`, `polypharmacy`, `coprescription_candidates`, `learned_terms`, `test_ordering`, `lab_cooccurrence`, `encounter_utilization`, `seasonal_pattern`, `inpatient_trajectory`, `pathway_frequencies` |
| P6 follow-up | patients meeting the index rule | those with usable index date and enough follow-up | `readmission_drivers`, `medication_adherence`, `pico_study`, `peco_study`, `kaplan_meier` |
| P7 insurance | patients or claims in scope | records with usable payer / amount / date | `payer_mix`, `coverage_continuity`, `cost_summary`, `high_cost_claimants`, `utilization_by_payer`, `readmission_by_payer`, `denials_and_burden`, `cost_by_condition` |
| P8 quality itself | all | all | `data_quality` |
| D1 disease group | patients with the disease module's condition codes | the disease group | `dm2_overview`, `htn_overview`, `ckd_overview`, `dm2_htn_overview`, `dm2_htn_overlap`, `dm2_complications`, `htn_complications`, `ckd_complications` |
| D2 disease measure / treatment | the disease group | eligible patients with a usable value of the measured element or inputs | `dm2_control`, `htn_control`, `ckd_control`, `dm2_treatment`, `htn_treatment`, `ckd_treatment`, `dm2_monitoring`, `htn_monitoring`, `ckd_monitoring`, `dm2_safety`, `htn_safety`, `ckd_safety` |
| D3 disease care gaps | the disease group, then the gap rule; unknown = unresolved | eligible patients | `dm2_care_gaps`, `htn_care_gaps`, `ckd_care_gaps` |

Anything not in these tables (examples, custom and LLM-written queries, pattern builder, newly installed disease modules (until their ids are added), trajectory, research steps) returns `status: "not-computed"` until it is given a rule.
