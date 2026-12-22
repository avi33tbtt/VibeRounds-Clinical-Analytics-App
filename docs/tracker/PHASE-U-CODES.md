# Phase U: choose by code in the other analytics

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md`.

Owner request (2026-12-13): the Run analytics analytics should do what C1 (control) and S1 (screening) do: keep the built-in choices, and add "use what is in the data" plus "pick by code" (LOINC, RxNorm, SNOMED, ICD-10, CVX).

## Rules for every U task

- Built-in choices stay, and their numbers do not change.
- Dropdowns list what is in the scoped data (the `dx` pattern: `fromData`, `concepts()`), with patient counts. A "Custom (by code)" entry takes one or more codes, capped at 50.
- Codes go into SQL only through `q.add()`. An unknown code says "no results for this code". It never falls back to a default.
- Custom codes are not offered in V1 (no code).
- Minimum cell hiding as elsewhere. Demo goals and code lists are not clinical advice.
- Test: `node analytics.js --selftest`, plus a PGlite or Postgres check that the custom form with the built-in's codes matches the built-in numbers.

## Tasks (audit of the CATALOG parameters, 2026-12-13)

- [x] **U1. Shared condition picker** for `treatment_patterns`, `cost_by_condition`, `checkpoint_timing`, `kaplan_meier`, `medication_sequence`, `pico_study`, `peco_study`, `comorbidity`. Today the list comes from the dictionary (`T.CONDITIONS`, or `TREATMENT_MAP`), and several fall back to diabetes. Add data-driven options and custom diagnosis codes. Do this first: U2 and U6 use it.
- [x] **U2. Custom drugs (RxNorm)** for `treatment_patterns` and `medication_sequence` (today only `TREATMENT_MAP`: user gives the first-line and later-line codes) and `medication_adherence` (today a fixed drug list). **Done:** `rxdrug` (from the data) and `drugcodes` (typed) replace the drug list in treatment_patterns (V2-V5) and medication_adherence; medication_sequence takes `earlier` and `later` code lists (condition optional, else all patients). Custom groups under the minimum cell size are hidden; unknown codes say "No results for this code"; V1 refuses codes. Check: `npm run check:drugcodes`.
- [x] **U3. `guideline_adherence`**: takes no parameters and uses the fixed `CONTROL_MEASURES`. Add a user-defined LOINC measure row. Needs C1; reuse its parameters and SQL. **Done:** optional `test` / `loinc`, `unit`, `op`, `goal`, `goal2`, `poor`, `condition` (same plan and SQL pieces as C1). With a test chosen, a check section and a `custom` section (same columns as the built-in rows, latest result in 12 months, one unit, small groups hidden) follow the unchanged built-in section. Check: `npm run check:guideline`.
- [x] **U4. `vaccination_coverage`**: three fixed vaccines. Add vaccines seen in the data and custom CVX codes. Eligibility by age and sex as in S1. **Done:** `vaccine = custom` with `vxitem` (from the data) or `vxcodes` (typed, wins), `vname`, `vsex`, `vminAge`/`vmaxAge` (whole years), `vcondition`. V2-V5 only. Adds a `check` section (unknown code says "No results for this code"); V4 gives `recent` only (the COVID-19 series stays built-in only); groups under the minimum cell size are hidden. Built-in vaccines unchanged. Check: `npm run check:vaccine`.
- [x] **U5. `allergy_profile`**: the conflict check is penicillin with amoxicillin only. Add a chosen allergen (from data) with chosen RxNorm codes. **Done:** `alitem` (allergen code from the data) or `alcodes` (typed, wins) plus `aldrugs` (RxNorm, required with an allergen). V2-V5; V1 refuses. Adds `check` and `custom` sections after the unchanged built-in ones (V2: ever prescribed; V4: prescribed after the allergy was recorded). Unknown allergen or drug code says "No results for this ... code"; groups under the minimum cell size hidden. Check: `npm run check:allergy`.
- [x] **U6. Custom outcome / event** for `kaplan_meier` (death, readmission), `pico_study` (ED, inpatient) and `equity_check` (ED, inpatient): add "diagnosis or procedure code" as the event. **Done:** shared `evitem` (kind|code from the data) / `evcodes` (typed, wins) / `evkind`. `kaplan_meier`: `event = code` (first record strictly after the first diagnosis; a death first censors). `equity_check`: `event = custom` (V4: last 12 months; small groups hidden). `pico_study` and `peco_study`: outcome `dx` / `pr` with `ocode` or `oitem` (PICO has no silent default code; PECO keeps its old default diagnosis code). Each adds a check section; an unknown code says "No results for this code". Check: `npm run check:events`.
- [x] **U7. `polypharmacy`**: risky pairs come from the dictionary and reviewer overrides. Add one custom RxNorm pair per run. **Done:** one pair per run: side A and side B, each `pairA` / `pairB` (drug code from the data) or `pairAcodes` / `pairBcodes` (typed RxNorm, wins). Both sides needed, no shared code; V2-V5 (V1 refuses). Adds `pair_check` and `pair` after the unchanged built-in sections (V2/V3: ever both; V4/V5: within 90 days). Unknown code says "No results for drug A/B code"; small counts hidden. Check: `npm run check:pair`.

Phase U is complete (U1-U7).

## Checked, no task

- Already take codes: demographics, condition_prevalence, medication_utilization, lab_vital_summary, procedure_volume, test_ordering, seasonal_pattern, peco_study exposure.
- Left as they are: derived_values and risk_stratification (fixed published-style formulas or point scores), disease module analytics (extended by module JSON), data-driven ones (chronic_candidates, treatment_links, coprescription_candidates, learned_terms, lab_ranges, lab_cooccurrence), and the rest of Utilization and Insurance (no code to choose).
- Not audited: Care pathways, Patient trajectory and other panels outside the catalog.
