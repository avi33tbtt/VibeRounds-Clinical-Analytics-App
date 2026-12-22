# Disease Module for the Cohort Analytics App: Plan and Tracker

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Repo (work here): https://github.com/avi33tbtt/VibeRounds-Clinical-Analytics-App
Pattern to copy (read only): https://github.com/avi33tbtt/VibeRounds-Case-Based-Clinical-Analytics-App (`case-dm-htn.js`, `disease-profile.js`, `profiles/`, `templates/`)
Studio / marketplace context (read only, later): https://github.com/avi33tbtt/Vibe-Rounds---Clinical-Intelligence-Studio

Prototype. Synthetic or de-identified data only. Not for clinical use. All thresholds and codes are DEMO values until a named clinician reviews them (same rule as CD-8 in the case app).

---

## PROGRESS SNAPSHOT (Claude updates this at the end of every task)

- Last task delivered: G1 (2026-12-08), docs only
- Next task: none open (Z tasks are locked)
- Base commit of the repo when work started: 228083dcae7666806eb6597b39d602c52c5f423d (C1 session base: ccf779f4132a26247711c3090061c29ad953270d)
- Open questions for the owner: none

## PROGRESS LOG (newest first, one line per delivered task)

- 2026-12-08 G1 DONE (docs only): `docs/CASE_COHORT_PARITY.md`, linked from the README. Same: diagnosis, lab and all 15 drug-class codes (checked by script), goal, safety and inertia numbers. Different: HbA1c band edge at 9.0, per-patient HbA1c target (case) vs one goal (cohort), BP stage by either reading (case) vs systolic only (cohort), BP goal choice, ICD-10 matching, V1 text rules. Found: 18 profile thresholds in `dm2.json` and `htn.json` that no cohort analytic reads. No code changed.
- 2026-12-08 F4 DONE and tested: `disease-modules/ckd.json` (data only; UACR control, eGFR and potassium monitoring, metformin and RAAS safety rules, CVD and hypertension as complications). It appears in the catalog as `ckd_*` (7 analytics) with no change to the builder. Two self-test lines in `disease-module.js` had pinned the exact list of three profiles (`register ids`, `catAll.length === 15`); they now check that the built-in ones are present and that every id belongs to a loaded profile. `npm test` exit 0, `check:disease` 87/87, new `disease-ckd-check.js` (`npm run check:disease:ckd`) 5/5 on planted patients. NOT done: step 6 of HOW_TO_ADD_A_DISEASE (playbook and domain in `index.html`), so the CKD analytics show under "Other analytics" on the dashboard. FOUND, older than this task: `npm run check:disease:e2e` reports 4 problems (V1 of dm2/htn control and treatment: the script registers without the text helpers); the product is fine, the script needs the helpers.
- 2026-12-08 E4 + F5 TESTED, passed: `npm test` exit 0; `npm run check:disease` 87 checks on PGlite; new `disease-v1-check.js` (`npm run check:disease:v1`, 4 checks) proves F5 on planted text-only patients (negated diagnosis left out, mean of all results, drug classes by name); E4 `dashDiseaseHtml` run on a fake result set: tiles and counts as expected, empty string when no disease analytic ran. No code bug found; the E4 strip was not looked at in a browser.
- 2026-12-04 E4 + F5 DONE (owner asked for both): E4: `dashDiseaseHtml` in `index.html` shows a "Disease summary" strip (patients, % at goal, % with a care gap; DM2+HTN: patients, both at goal) from results already run. F5: text mode V1 for `dm2_control`, `htn_control`, `dm2_treatment`, `htn_treatment`: condition, drugs and labs found by profile terms (`TXT`, `POS`, `NEG` passed by the hook line in `analytics.js`); a V1 result is the mean of all values; added `terms` to the hba1c, sbp and dbp labs (validator and template updated); `disease-e2e-check.js` also runs the V1 analytics. node --check passed; no tests run. Session base commit 8ec0148.
- 2026-12-04 S5 DONE: tests run. FIXED in `synthetic-disease.js`: (1) added eGFR, LDL, HbA1c and creatinine results had values of 1 to 2 (now ranges in `TYPICAL`; a lab with no range is not generated); (2) ACEi + ARB together was created by accident, both by the missing-class step (also across dm2 and htn) and by planting lab rules (now only the plain story or the dual RAAS rule creates it); added eGFR, LDL and creatinine attendance rates. 2 new selftest checks. FIXED in `disease-module.js`: selftest expected 14 analytics (15 exist); care-gap drill-down SQL now ordered by gap (the PGlite check depended on row order). Results, 1500 patients seed 7: metformin below eGFR stop line 42 to 22 patients, dual RAAS 63 to 21. Passing: `npm test`, `check:disease` (87), `check:disease:e2e` (15 analytics). LEFT AS IS: dm2 at goal about 24% and htn 27% come mainly from the plain story in `synthetic.js` (R2). Seeds used with `disease: true` give a different bundle than before. Not tested: browser UI, real PostgreSQL.
- 2026-12-04 S6 + F2 + F3 DONE: `package.json` test script includes `node synthetic-disease.js --selftest`; README Files rows and a "Disease modules" section; CHANGES entry; new `docs/HOW_TO_ADD_A_DISEASE.md`. Done before S4 was run (owner asked). S5 not started: it depends on the S4 results. package.json load checked; tests not run. Session base commit 4e92817 (S4).
- 2026-12-04 S4 DONE: new `disease-e2e-check.js` and script `check:disease:e2e`: 1500 synthetic patients (seed 7, `disease: true`) loaded into in-memory `fhir_*_e2e` tables (copy of the import route's extraction, not the route), all disease analytics run in V2 and V4 through `createEngine`; fails on zero sections or listed rows; compares overview denominators, by_class and complication prevalence with counts from the bundle, and requires dm2 V4 inertia patients. node --check passed; the check itself has NOT been run, so some failures may be the script's own. Session base commit e3182f7 (S3).
- 2026-12-04 S3 DONE: `index.html`: checkbox `synDisease` "Disease modules (type 2 diabetes and hypertension)" in the synthetic data form (after "Extra volume", off by default); `synGenerate` sends `disease: true/false`, so it applies to both import and bundle download. Session base commit 776367f. `node --check` does not apply to index.html; not tested, not opened in a browser.
- 2026-12-04 S2 DONE: `synthetic-disease.js` now plants the cases the safety and care-gap analytics look for, driven by each profile's `safety`, `control` and `thresholds` (no new clinical numbers). Per patient and rule, 7% chance (`SAFETY_RATE`): the drug class is added if missing, and a last lab (2 days before the end date, so it is the latest) is written past the profile's line (comparator `<`: 80 to 95% of the threshold; `>`: 105 to 117%); `riskGroup` rules only for patients at or over the profile age line (the CKD route is left to the eGFR series); `withDrugClass` rules (dual RAAS) add the second class some months after the first. Inertia (profiles with one control lab, so dm2; htn has two BP readings and is left to S5): 35% of patients (`INERTIA_RATE`) are tried; planted above-goal results are added so there are 2 or more above-goal dates and the latest is above goal, and the patient is kept only if no profile drug class was first recorded on or after the second above-goal date (checked on the real records). Summary keys `safety_planted` (per rule) and `inertia_patients`. On 1500 patients (seed 7): flagged by rule insulin 4, metformin stop 17, metformin review 15, sulfonylurea 1, acei+potassium 22, arb+potassium 14, acei+low eGFR 27, arb+low eGFR 17, dual RAAS 6; inertia 31. Selftest (10 checks) counts, from the bundle alone, at least one flagged patient for every safety rule of every profile, and inertia above 0; `node synthetic.js --selftest` passed; node --check passed. Not yet checked through the real analytics (that is S4): the care-gap counts may differ from `inertia_patients` because the analytic also needs the second above-goal date at least `inertiaMinDays` before the as-of date. Counts for sulfonylurea and insulin are small (age 75 and over only); raise `SAFETY_RATE` or add a risk-group route if S4 shows empty sections.
- 2026-12-04 S1 DONE: new `synthetic-disease.js` (profile-driven add-on generator) plus a hook of 2 lines in `synthetic.js` (option `disease`, summary key `disease`) and `disease` passed through in the `/api/synthetic/generate` route in `analytics.js`. Why: measured on 1500 synthetic patients, the old generator never produced these profile codes: dm2 sulfonylurea, DPP4, SGLT2i, GLP1RA, UACR, retinal exam, foot exam, retinopathy, neuropathy; htn thiazide, beta blocker, MRA, potassium. The analytics would show zeros for them. With `disease: true` (or `'dm2,htn'`) it adds, for patients who already have the condition, the missing drug classes (renewals every ~6 months), UACR and potassium series, yearly retinal and foot exams (some patients skip years, so care gaps exist), retinopathy and neuropathy (chance grows with years since onset) and a high potassium in about 8% of ACEi/ARB patients. Rates are in one `RATES` table in the file (demo values). Off by default; own random streams per patient; the plain records come first and are unchanged, so an old seed without the option gives the same bundle (selftest checks this). Result on 1500 patients (seed 7): every SNOMED, LOINC and RxNorm code in dm2.json and htn.json now appears; the ICD10 codes appear only in messy mode (not changed). Selftest `node synthetic-disease.js --selftest` 8 checks passed; `node synthetic.js --selftest` passed; node --check passed on the 3 changed .js files. DECISION DM-6: rule R2 (do not edit `synthetic.js`) was overridden by the owner for this task. The hook is 3 lines, but `sync-from-cohort.js` in the case app will now see a different hash for `synthetic.js`: re-sync or copy `synthetic-disease.js` with it. Not done yet: safety rule and inertia planting (S2), UI checkbox (S3), end-to-end check through the real analytics (S4).
- 2026-12-04 F1 DONE: `package.json`: `node disease-module.js --selftest` added at the end of the `test` script; new script `check:disease` = `node disease-sql-check.js` (needs `npm install --no-save @electric-sql/pglite` first, not a dependency, so it is not part of `test`). JSON checked by `node -e require('./package.json')`; tests not run.
- 2026-12-04 E3 DONE: checked the real engine (`createEngine` + `analytics.js` catalog, real `resolveScope` and `runSections`) against an in-memory PGlite database with fhir_* tables and 5 planted patients, outside the repo (no file added). All 15 disease analytics ran in V2, V3, V4, V5, with and without `drilldown`; every result is JSON-serialisable (session save and export send the same objects). Catalog (`engine.catalog`) lists 15 with the 4 `drugClass` params; `drugClass: metformin` leaves 1 row in by_class. FOUND AND FIXED 2 REAL BUGS (real Postgres rejects a parameter the SQL never uses): (1) `dm2_care_gaps` failed in V2 and V4 ("supplies 22 parameters, requires 18"): the `any_gap` section added the gap-label parameters without using them; `names` in `base` is now a function called only by the `gaps` section. (2) `dm2_control` V4 failed ("could not determine data type of parameter $6"): `recent` added the window parameter even when the profile has one lab (dm2); the `join` helper now takes a function and adds it only when a second lab is joined (htn). File touched beyond the task list: `disease-module.js` (those two edits only). Counts checked by hand for care_gaps V4 (2 above goal, 1 not tested in 12 months, ids d1 d3 and d4 match the drill-down). NOT FIXED (degrades gracefully with a "case ids not available" note, only affects drill-down on sections without a `drill` hook): `days_to_first_drug` (dm2 and htn treatment, V4/V5), `by_age_band` (dm2_complications), `at_goal`, `recent` and `control_by_year` (htn_control); the auto drill-down rewrite of `analytics.js` cannot split these queries. Only the care_gaps sections were meant to drill down (C7). Not tested: the browser UI itself (Output tab clicks, session save, export buttons); the front end reads the generic section shape, nothing in `index.html` depends on disease ids. node --check passed; selftest and PGlite check (`disease-sql-check.js`) not run after the two edits, run them first. Idea for F1: add a selftest that every `$n` is used in each section SQL.
- 2026-12-04 E2 DONE: new dashboard group `disease` ("Disease modules") added to `DASH_DOMAINS` in `index.html`, before `tools`. The existing groups are static id lists (not category matches), so it lists the 15 built disease analytic ids in profile order (dm2 7, htn 6, dm2_htn 2); a new disease needs its ids added here (or a later change to match on category `Disease: *`). Without it these ids fell into "Other analytics". Not opened in a browser.
- 2026-12-04 E1 DONE: three playbooks added to `DASH_PLAYBOOKS` in `index.html` (`dm2`, `htn`, `dm2-htn`, inserted before `custom`). Ids listed are only the ones built (checked by running `register` with a fake `def`): dm2 7 (overview, control, treatment, monitoring, safety, complications, care_gaps), htn 6 (same, no complications; `htn_followup` is not built so it is left out), dm2-htn 2 (`dm2_htn_overview`, `dm2_htn_overlap`). Unbuilt ids are skipped at run time by the existing filter, but the playbook description shows `ids.length`, so only built ids were listed. Titles follow the DM-2 category labels. `node --check` does not apply to index.html; not opened in a browser.
- 2026-12-04 C9 DONE: catalog polish in `disease-module.js`. (1) `params`: `dm2_treatment`, `htn_treatment`, `dm2_safety`, `htn_safety` get one optional select param `drugClass` (default all; safety lists only classes that have a rule). Safety with a class shows only the rules that involve it (a combination rule counts for both its classes); treatment shows only that class in the by_class table, the other sections still use every class. An empty or unknown value means all classes. No analytic gets a control-measure param: each profile has exactly one control measure (htn's two readings are one measure), so there is nothing to pick. `register` now passes `b.params`. (2) Wording: every description ends with one shared method note (V2 coded and no dates, V3 same query; V4 coded with dates cut at the as-of date, V5 same query; no V1) plus the demo sentence, once. `methodInfo` itself is a global per-mode text in `analytics.js` (not per analytic), which is outside this task's files, so the per-analytic V2/V4 wording lives in the description. Titles kept (`<disease title>: <topic>`). PGlite check: 4 new checks (drugClass for safety and treatment). node --check passed on both files; selftest 8 new checks, not run yet; PGlite check not run yet. Phase C is complete.
- 2026-12-04 C8 DONE: `overlap` builder in `disease-module.js` (`dm2_htn_overlap`, combined profile only; each section follows the profile's `overlap` switches). Sections: both_conditions (patients with each condition and with both, % of each group who have both), control (each profile's control rule on the latest result, both at goal, neither at goal, no result for one or both; BP needs both readings), shared_classes (`sharedClasses`, plus any of them: ACEi/ARB coverage), shared_monitoring (`sharedMonitoring`; V2 ever, V4 window from the first included profile that lists the item), safety_flag (`safetyFlag`: patients flagged by at least one rule of each included profile, either, both), thresholds (both profiles). Refactor: the lab/combination rule SQL moved out of the `safety` builder into one function `safetyFlag(part, rule, q)` used by both (same SQL, thresholds read from the profile that owns the rule). No profile change. PGlite check: main planted patients (both_conditions, control) plus a small second database (5 patients with both, 2 decoys with one condition) for classes, monitoring and safety, 8 new checks. node --check passed; selftest 8 new checks, not run yet; PGlite check not run yet. Because of the `safetyFlag` move, the C5 selftest and PGlite checks are the ones to watch first.
- 2026-12-04 C7 DONE: `care_gaps` builder in `disease-module.js` (`dm2_care_gaps`, `htn_care_gaps`, driven by profile `control`, `drugClasses` and threshold `inertiaMinDays`; not built for the combined profile). Sections: gaps (one row per gap, zeros included, patients and % of cohort), any_gap (patients with at least one gap, counted once), thresholds. Gaps: V2 (no dates) = latest result above goal (same rule as `control`, BP needs both readings), no result recorded. V4 (cut at the as-of date) = above goal, no result in the last 12 months (never tested included; 12 is the C2 constant), above goal and not tested in that window, and therapy inertia: above goal on 2 or more dates (BP pairs systolic and diastolic on the same date), latest result still above goal, second above-goal date at least `inertiaMinDays` (profile, demo) before the as-of date, and no profile drug class first recorded on or after that second date (any class counts as a treatment change; refills and dose changes are not visible). Drill-down: `gaps` and `any_gap` use the section `drill` hook (keys `gap` and `cohort`, companion SQL returns `__dd_ids` and `__dd_n`, cap 500 like analytics.js), which `analytics.js` already supports, so no change there. No profile change. PGlite check: main planted patients (ids behind each count, V2 and V4, htn) plus a small second database for inertia (5 patients), 8 new checks. node --check passed on both files; selftest 8 new checks, not run yet; PGlite check not run yet; real `/run` with `drilldown: true` not tried (needs express and a database).
- 2026-12-04 C6 DONE: `complications` builder in `disease-module.js` (`dm2_complications`; htn lists none, so no analytic; not built for the combined profile). Sections: prevalence (every profile complication in profile order, zeros included, patients and % of cohort), by_age_band (age at the as-of date, bands under 40 / 40-59 / 60-74 / 75+, only bands with patients; patients with the complication, band size, % of band; patients without a birth date left out), thresholds. A complication counts when a coded diagnosis record exists (ICD10 codes as prefixes). V2 counts any coded record, V4 only dated records up to the as-of date. No profile change. PGlite check on the main planted patients (complications from C1), 5 new checks. node --check passed on both files; selftest 6 new checks, not run yet; PGlite check not run yet.
- 2026-12-04 C5 DONE: `safety` builder in `disease-module.js` (`dm2_safety`, `htn_safety`, driven by profile `safety`). Sections: by_rule (one row per profile rule in profile order: message, drug class, patients on the class, patients flagged, % of cohort, % of drug users), any_flag (patients flagged by at least one rule, counted once), thresholds. Lab rule: drug class record plus latest lab passes the comparator; a missing result never flags. `riskGroup`: age at the as-of date at or over `ageThreshold`, or latest eGFR (profile lab `egfr`) under `egfrThreshold`. `withDrugClass` rule (dual RAAS): both classes recorded (not necessarily together). V2 has no date cut (latest dated result); V4 cuts drugs and labs at the as-of date. Not built for the combined profile (C8). No profile change. PGlite check uses its own second in-memory database (schema moved to a `SCHEMA` constant) with 10 dm2 and 7 htn planted patients, so earlier planted data and checks are untouched; 10 new checks. node --check passed on both files; selftest 119 + 8 new checks, not run yet; PGlite check not run yet.
- 2026-12-04 C4 DONE: `monitoring` builder in `disease-module.js` (`dm2_monitoring`, `htn_monitoring`, driven by profile `monitoring`). One `items` section, one row per profile item in profile order (labs read `ob`, procedures read `pr`, matched by code on cohort patients). V2: patients with the item ever recorded and % of cohort. V4: window in days taken from the item (`windowDays`), patients done within the window before the as-of date and %, plus patients done at any time up to the as-of date and %. Window is `date > as-of - windowDays` (a result on the as-of date counts). Not built for the combined profile (it lists no monitoring analytic; C8 reads `overlap.sharedMonitoring`). No profile change. PGlite check: planted labs and procedures (including decoys outside the cohort and after the as-of date), 6 new checks. node --check passed; selftest 119 checks passed; PGlite check not run yet.
- 2026-12-04 C3 DONE: `treatment` builder in `disease-module.js` (`dm2_treatment`, `htn_treatment`, driven by profile `drugClasses`). V2 and V4 sections: by_class (every profile class, zeros included, % of cohort), classes_per_patient (0, 1, 2, 3 or more), regimen (no drug / monotherapy / combination); V4 adds first_class (ties go to the class listed first in the profile) and days_to_first_drug (mean and median for starts on or after the diagnosis date; starts before it are counted in `started_before_diagnosis`). A class counts when a coded prescription record exists, so combination means 2 or more classes ever recorded, not necessarily at the same time. No profile change. PGlite check: planted drugs for dm2 and htn, 13 new checks. node --check passed; selftest 112 checks passed; PGlite check not run yet.
- 2026-12-04 C2 DONE: `control` builder in `disease-module.js` (one builder for `dm2_control` and `htn_control`, driven by profile `control`). V2 and V4 sections: bands (latest result, plus a 'no result' row), at_goal; V4 adds recent (results in the last 12 months before the as-of date), control_by_year, days_between_tests. HTN is at goal only when systolic and diastolic are both present and both at goal; bands use systolic. New helper `allResults` (dated results, exported). Profile change (needed so band edges are data, R6): new optional `control.bandThresholds` (one fewer name than `bands`) in the validator, `dm2.json`, `htn.json` and `_template.json`; dm2 band labels now '8.0 to <9.0' and '9.0 or more' to match the half-open edges. The 12-month window and the 'below means under, above means at or over' rule are constants in the builder, not profile thresholds. PGlite check: older `latestLab` expectations updated (d5 now has an HbA1c), 14 new checks. node --check passed; selftest 105 checks passed; PGlite check not run yet.
- 2026-12-04 C1 FIX: app showed "Catalog unavailable: Catalog failed" because `register` did not give each analytic a `params` array and `engine.catalog` maps over `a.params`. Added `params: []` in `disease-module.js` (+ selftest check). Also corrected the C0 selftest expectation of the id order (loader sorts files: dm2-htn, dm2, htn). Selftest 93 checks passed; real `engine.catalog` lists the 3 disease analytics. `analytics.js` selftest not run (express not installed here).
- 2026-12-04 C1 DONE: `overview` builder now has sections denominator, age_sex (age at as-of date, bands under 40 / 40-59 / 60-74 / 75+), comorbidity (number of the profile's listed complications per patient: 0, 1, 2, 3 or more; profiles with none, such as htn, show one 'none listed in profile' row; combined profiles use the included profiles' complications), and in V4 new_cases_per_year and years_since_diagnosis (under 1 / 1-4 / 5-9 / 10+). Age and year band edges are display constants in `disease-module.js`, not clinical thresholds. Selftest updated; PGlite check extended (complications planted, 13 new checks). node --check passed on both files; selftest and PGlite check not run yet.
- 2026-12-04 D1 DONE: `disease-sql-check.js` (PGlite harness, stand-in views, 6 DM2 + 4 HTN planted patients, 2 with both). Checks: overview denominators for dm2, htn and dm2_htn in V2 and V4, thresholds section, and the shared blocks latestLab and drugUse. node --check passed; PGlite check not run yet (needs `npm install --no-save @electric-sql/pglite`).
- 2026-12-04 C0 DONE: `register(h)` (h = { def, S }), `cohortCte`, `latestLab`, `drugUse`, `<key>_overview` placeholder (denominator + thresholds sections) for dm2, htn, dm2_htn; one hook line in `analytics.js` after the `analyticsExt` line (the last point where defs are added). `only` is ['v2','v3','v4','v5'] (see note). node --check passed on both files; selftest not run yet.
- 2026-12-04 B3 DONE: `disease-modules/dm2-htn.json` (includes dm2, htn; overlap rules). Validator checks the `overlap` shape; `loadProfiles` checks overlap names against the included profiles. Selftest extended. node --check passed; selftest not run yet. Phase B complete.
- 2026-12-04 B2 DONE: `disease-modules/htn.json` (codes from case app). Validator extended: optional `lab2` + `goalThreshold2` on `control` (BP needs systolic and diastolic), and safety rules with `withDrugClass` (drug combination, for dual RAAS blockade). Selftest extended. node --check passed; selftest not run yet.
- 2026-12-04 B1 DONE: `disease-modules/dm2.json` (codes from case app). In `disease-module.js`: added case-app LOINC codes 33914-3, 18262-6, 38483-4 to the range table, and an optional `riskGroup` on safety rules (age or eGFR risk group); selftest extended. node --check passed; selftest not run yet.
- 2026-12-04 A2 DONE: `disease-module.js` (validateProfile, loadProfiles, --selftest) and `disease-modules/_template.json`. node --check passed; selftest not run yet.
- 2026-12-04 A1 DONE: added `docs/DISEASE_MODULE_DESIGN.md`; landmarks confirmed in analytics.js; base commit 228083d.

---

## PROTOCOL (instructions for Claude, built for small free-plan sessions)

1. **One task per session.** Do only the next task whose Status is TODO and whose "Needs" tasks are DONE. Never start a second task unprompted.
2. Clone the cohort repo (`git clone https://github.com/avi33tbtt/VibeRounds-Clinical-Analytics-App`). Read this file first. Record the base commit: `git rev-parse HEAD`.
3. **Never open `index.html` (11k lines) or `analytics.js` (3.7k lines) whole.** Use `grep -n` to find a landmark, then `sed -n 'A,Bp'` on at most 60 lines. Landmarks (line numbers drift, so re-grep):
   - `analytics.js`: `const VIEWS = [` (scoped views p, dx, ob, rx, pr, en, al, im, ref); `const pct =`; `const S = (name, title, sql, drill)`; `const def = a => CATALOG.push(a)`; `chronic_control` (best example of an analytic with V2 and V4); `hasMode` near line 23 (an analytic's `only: ['v2','v4']` limits its modes); `app.get('/api/analytics/catalog'` near the end.
   - `index.html`: `DASH_PLAYBOOKS` (named sets of analytic ids, near line 8905); the dashboard groups list (`key: 'quality'`, near line 9038); `loadCatalogUI`.
   - `patterns-sql-check.js`: the PGlite harness to copy for real-Postgres checks.
4. Do the task. Touch only the files named in the task. Keep new code small and plain (see Architecture rules).
5. Before zipping run only `node --check <each changed .js file>`. Do **not** run the full test suite unless the owner asks.
6. **Deliver the zip FIRST**, then reply with 3 to 6 lines: what changed, what to check, and then ask: "Run tests, or do the next task (<ID>)?"
7. Update this file in the same zip: set the task row to DONE with the date, update the SNAPSHOT, add one LOG line.
8. Zip rule (changed and new files only, with their repo paths, nothing else):
   ```bash
   git add -A && git diff --cached --name-only --diff-filter=AMR <BASE> | zip ../task-<ID>.zip -@
   git diff --cached --name-only --diff-filter=D <BASE> > DELETED.txt   # only if something was deleted; add it to the zip
   ```
   Then present the zip. The owner unzips over the repo and commits.
9. If a task turns out too big for one session, stop at a natural point, deliver what exists, split the row into `<ID>a` and `<ID>b` in this file, and say so.
10. When asked to "run tests": run the single selftest named in the task (`node <file>.js --selftest`), plus the PGlite check if the task names one (`npm install --no-save @electric-sql/pglite` first). Report pass or fail in 3 lines. Fix only what failed.

---

## ARCHITECTURE (decided up front, to keep complexity low)

**Idea.** A disease is a **JSON profile** (data). One small generic builder turns a profile into catalog analytics. Adding CKD, COPD, etc. later means adding a JSON file, not code. That same JSON file is what the marketplace will publish later.

```
disease-modules/dm2.json  htn.json  dm2-htn.json  _template.json   <- profiles (codes, drug classes, screening, safety rules, DEMO thresholds)
disease-module.js        <- NEW. validateProfile(), loadProfiles(), SQL builders, register(helpers)
disease-sql-check.js     <- NEW, optional. PGlite real-Postgres check with planted patients
analytics.js             <- ONE hook (about 8 lines): require('./disease-module').register({ def, S, pct, ... })
index.html               <- small edit only: playbooks for each disease (no new tab)
```

**Rules**

- **R1 No new tables, no new routes, no new tab.** The analytics appear in the existing catalog (`/api/analytics/catalog`, `/run`, `/run-all`) under category "Disease: <title>", so scope (batch, group, cohort), modes, drill-down, sessions and export all work as they already do.
- **R2 Do not edit** `knowledge.js`, `terminology.js`, `security.js`, `synthetic.js`, `db-readonly.sql`. The case app copies these by hash (`sync-from-cohort.js`); editing them forces a re-sync and risks drift. All new codes live in the profile JSON.
- **R3 Leave `diseases.js` alone.** It is an old profile validator for synthetic data and `server.js` does not load it. The new module is `disease-module.js` (a different, much smaller thing). Delete `diseases.js` yourself later if you want.
- **R4 Dependency injection.** `disease-module.js` never requires `analytics.js`. `analytics.js` passes its helpers in. No circular requires.
- **R5 Modes.** Build V2 (coded, no dates) and V4 (coded, dated, cut at the as-of date) first (`only: ['v2','v4']`; V3 and V5 follow V2 and V4 automatically). V1 (text) is an optional late task (F5).
- **R6 Thresholds are data.** Every number (goal, band, window, eGFR cut-off) lives in the profile under `thresholds` with `"demo": true`. Each analytic shows a text section "Thresholds used (demo, clinician review needed)". No number is hard-coded in SQL builders.
- **R7 Cohort level only.** Counts, rates, bands and distributions. Small cells follow the app's existing rules. Care gaps use the existing `drilldown: true` for patient ids.
- **R8 Same names as the case app** where it makes sense, so the two apps and the marketplace line up later:

| Case app analytic | Cohort analytic id (this plan) |
|---|---|
| `dm2-hba1c-control` | `dm2_control` |
| `dm2-treatment` | `dm2_treatment` |
| `dm2-screening` | `dm2_monitoring` |
| `dm2-safety` | `dm2_safety` |
| `dm2-complications` | `dm2_complications` |
| `htn-bp-control` | `htn_control` |
| `htn-treatment` | `htn_treatment` |
| `htn-safety` | `htn_safety` |
| `htn-risk-followup` | `htn_followup` |
| `dm2-htn-bundle` | `dm2_htn_overlap` |
| (new at cohort level) | `<key>_overview`, `<key>_care_gaps` |

**Profile shape (target, finalised in A2).** `schema` (`vibe-rounds-disease-module/1`), `key`, `title`, `version`, `status` (`demo`), `condition` (codes + text terms + ICD-10 pattern), `labs[]` (name, LOINC, unit), `drugClasses[]` (name, RxNorm codes, terms), `control` (lab, goal direction, bands), `monitoring[]` (item, kind lab or procedure, code, window days), `safety[]` (drug class, lab, comparator, value, message), `complications[]` (name, codes), `thresholds` (all numbers, `demo: true`), `analytics[]` (which analytics this disease gets). Combined profiles (`dm2-htn`) list `includes: ['dm2','htn']`.

---

## DECISIONS (defaults chosen so nothing blocks; tell Claude if you want to change one)

| ID | Decision | Default |
|---|---|---|
| DM-1 | Analytic id style | underscores, `<disease>_<topic>` (cohort catalog style), table in R8 |
| DM-2 | Category label in catalog | `Disease: Type 2 diabetes`, `Disease: Hypertension`, `Disease: DM2 + HTN` |
| DM-3 | Codes | reuse the demo codes from `case-dm-htn.js` (top 60 lines) so both apps agree |
| DM-4 | Modes first | V2 and V4 |
| DM-6 | Synthetic data for diseases | Owner override of R2 for `synthetic.js` only (hook of 3 lines); the logic lives in `synthetic-disease.js`, driven by the profiles, off unless option `disease` is set |
| DM-7 | ICD10 in non-messy synthetic data | Not added: analytics already match the SNOMED code, and the import keeps only the first coding of a record, so a second code would need a duplicate diagnosis |
| DM-5 | Where profiles live | `disease-modules/` folder, loaded at startup, a bad file fails loudly at startup |

---

## STATUS LEGEND

TODO, DONE, SPLIT (row was split), LOCKED (do not start until the owner unlocks), OPTIONAL.
Size: XS under 60 lines, S 60 to 150, M 150 to 250 new lines. No task is larger than M.

---

## PHASE A: Decide and scaffold (docs and pure code, no database)

| ID | Needs | Task (one chunk) | Files touched | Size | Status |
|----|-------|------------------|---------------|------|--------|
| A1 | none | Clone, record base commit, put this plan in the repo root. Write `docs/DISEASE_MODULE_DESIGN.md` (1 page): the architecture and rules above, the profile shape, the analytic list, the "do not touch" list. Confirm in 3 lines that `analytics.js` has the landmarks in the Protocol. Docs only. | this file, `docs/DISEASE_MODULE_DESIGN.md` | XS | DONE 2026-12-04, tested 2026-12-08 |
| A2 | A1 | `disease-module.js` part 1: `validateProfile(p)` returning `{ ok, errors }` (reject unknown fields, bad key, missing codes, thresholds without `demo`, number outside a plausible range per LOINC), `loadProfiles()` (reads `disease-modules/*.json`, throws on an invalid file, resolves `includes`). Add `disease-modules/_template.json` (the annotated empty profile, skipped by the loader). Include `--selftest`. | `disease-module.js`, `disease-modules/_template.json` | M | DONE 2026-12-04, tested 2026-12-08 |

## PHASE B: Profiles (data only, no SQL)

Copy codes from the case app's `case-dm-htn.js` and `profiles/*.json`. Mark every threshold `demo: true`. A clinician reviews later.

| ID | Needs | Task | Files touched | Size | Status |
|----|-------|------|---------------|------|--------|
| B1 | A2 | `disease-modules/dm2.json`: condition codes and terms, HbA1c / eGFR / UACR / LDL labs, drug classes (metformin, sulfonylurea, DPP4, SGLT2i, GLP1RA, insulin, statin, ACEi/ARB), annual monitoring items, safety rules (metformin with low eGFR, insulin or sulfonylurea with low HbA1c in older or CKD patients), complications (CKD, retinopathy, neuropathy, CVD), thresholds. Add its validation to the selftest. | `disease-modules/dm2.json`, `disease-module.js` (selftest only) | S | DONE 2026-12-04, tested 2026-12-08 |
| B2 | A2 | `disease-modules/htn.json`: BP (systolic and diastolic LOINC), drug classes (ACEi, ARB, CCB, thiazide, beta blocker, MRA), monitoring (potassium, creatinine, eGFR, annual BP), safety (ACEi/ARB with high potassium or low eGFR, dual RAAS block), thresholds. Validate in selftest. | `disease-modules/htn.json`, selftest | S | DONE 2026-12-04, tested 2026-12-08 |
| B3 | B1, B2 | `disease-modules/dm2-htn.json`: `includes: ['dm2','htn']`, overlap rules (both controlled, ACEi/ARB use in both, shared monitoring). Selftest checks `includes` resolution. | `disease-modules/dm2-htn.json`, selftest | XS | DONE 2026-12-04, tested 2026-12-08 |

## PHASE C0: Registration hook (proves the wiring end to end)

| ID | Needs | Task | Files touched | Size | Status |
|----|-------|------|---------------|------|--------|
| C0 | B1 | In `disease-module.js` add `register(h)` where `h = { def, S, pct, ... }` (pass only helpers actually used). Add the shared SQL blocks used by every analytic: `cohortCte(profile, mode)` (patients with the disease, with index date in V4), `latestLab(profile, labName, mode)`, `drugUse(profile, className)`. Hook in `analytics.js`: one `require('./disease-module').register({...})` line placed after the last `def(...)`. Register only a placeholder analytic `<key>_overview` returning the denominator, for each loaded profile. Selftest: register into a fake `def`, check ids, categories and `only`. | `disease-module.js`, `analytics.js` (hook only) | M | DONE 2026-12-04, tested 2026-12-08 |
| D1 | C0 | `disease-sql-check.js`: copy the PGlite harness from `patterns-sql-check.js` (stand-in views p, dx, ob, rx, pr, en, ref). Plant 6 DM2 patients and 4 HTN patients with known answers. First check: the `_overview` denominator for dm2 and htn. Later tasks add one check each. `npm install --no-save @electric-sql/pglite` (optional, not a dependency). | `disease-sql-check.js` | S | DONE 2026-12-04, tested 2026-12-08 |

## PHASE C: Analytics (one per task; each adds its SQL builder plus one PGlite check)

Each analytic returns small sections via `S(...)`, in V2 and V4, with the "Thresholds used" text section. Each task adds about 30 lines to `disease-sql-check.js`.

| ID | Needs | Task | Files touched | Size | Status |
|----|-------|------|---------------|------|--------|
| C1 | D1 | `<key>_overview`: denominator, age bands by sex, comorbidity count, V4 adds new cases per year and years since diagnosis. | `disease-module.js`, `disease-sql-check.js` | M | DONE 2026-12-04, tested 2026-12-08 |
| C2 | C1 | `dm2_control` and `htn_control` (one builder, driven by profile `control`): V2 patients by band using the latest result, % at goal; V4 adds latest result within 12 months of the as-of date, control rate by year, days between tests. Model on `chronic_control`. | same (+ profile JSON for `bandThresholds`) | M | DONE 2026-12-04, tested 2026-12-08 |
| C3 | C2 | `<key>_treatment`: patients per drug class, number of classes per patient, monotherapy vs combination; V4 adds first drug class started and days from diagnosis to first drug. | same | M | DONE 2026-12-04, tested 2026-12-08 |
| C4 | C2 | `<key>_monitoring`: % of the disease cohort with each monitoring item done in the window (V2: ever done, V4: within the profile window of the as-of date). | same | S | DONE 2026-12-04, tested 2026-12-08 |
| C5 | C3 | `<key>_safety`: counts of patients flagged by each profile safety rule (drug class plus latest lab comparator). V4 uses latest lab at the as-of date. | same | S | DONE 2026-12-04, tested 2026-12-08 |
| C6 | C1 | `<key>_complications`: prevalence of each listed complication among the cohort, and by age band. | same | S | DONE 2026-12-04, tested 2026-12-08 |
| C7 | C2, C3, C4 | `<key>_care_gaps`: above goal, and not tested in the window, and (V4) no treatment change after the second above-goal result. Section hooks into the existing drill-down so patient (case) ids come back with each count. Check that `drilldown: true` works for this analytic. | same | M | DONE 2026-12-04, tested 2026-12-08 |
| C8 | B3, C2, C5 | `dm2_htn_overlap` for the combined profile: both conditions, both controlled, ACEi/ARB coverage, patients with both and a safety flag. | same | M | DONE 2026-12-04, tested 2026-12-08 |
| C9 | C1 to C8 | Catalog polish: titles, descriptions, `params` (let the user pick the control measure or drug class where the profile has more than one), `methodInfo` wording for V2 and V4. No new logic. | `disease-module.js` | S | DONE 2026-12-04, tested 2026-12-08 |

## PHASE E: UI (smallest possible, existing screens only)

| ID | Needs | Task | Files touched | Size | Status |
|----|-------|------|---------------|------|--------|
| E1 | C2 | `index.html`: add three playbooks to `DASH_PLAYBOOKS` (`dm2`, `htn`, `dm2-htn`) listing that disease's analytic ids. Find the array with `grep -n DASH_PLAYBOOKS`. Playbooks are built from the catalog, so ids must match C1 to C8 (ids of not-yet-built analytics are skipped by the existing code; verify that, else add only built ids). | `index.html` (about 6 lines) | XS | DONE 2026-12-04, tested 2026-12-08 |
| E2 | E1 | `index.html`: make the dashboard group list include category `Disease: *` as one group "Disease modules" (grep `key: 'quality'` for the pattern). | `index.html` (about 10 lines) | XS | DONE 2026-12-04, tested 2026-12-08 |
| E3 | E2 | Check that Output tab, drill-down panel, session save and export work for a disease analytic. Fix only what breaks. Report in 5 lines. | `index.html` if needed | S | DONE 2026-12-04, tested 2026-12-08 |
| E4 | E3 | OPTIONAL: a small "Disease summary" strip on the dashboard (denominator, % at goal, % with a care gap) read from the already-run analytics, no new query. | `index.html` | S | DONE 2026-12-04, tested 2026-12-08 |

## PHASE F: Hardening and docs

| ID | Needs | Task | Files touched | Size | Status |
|----|-------|------|---------------|------|--------|
| F1 | C9 | Add `node disease-module.js --selftest` to the `test` script in `package.json`. Add an npm script `check:disease` for the PGlite check. | `package.json` | XS | DONE 2026-12-04, tested 2026-12-08 |
| F2 | F1 | README: add `disease-module.js`, `disease-modules/` and `disease-sql-check.js` to the Files table; add a short "Disease modules" section (what you get, how to run a playbook). `CHANGES.md`: one entry. | `README.md`, `CHANGES.md` | XS | DONE 2026-12-04, tested 2026-12-08 |
| F3 | F2 | `docs/HOW_TO_ADD_A_DISEASE.md`: step list (copy `_template.json`, fill codes, validate, restart, run playbook), a review checklist for clinicians, the rule that thresholds are demo until reviewed. | `docs/HOW_TO_ADD_A_DISEASE.md` | XS | DONE 2026-12-04, tested 2026-12-08 |
| F4 | F3 | Proof of the pattern: add `disease-modules/ckd.json` (data only). Success means it appears in the catalog with **no code change**. If code had to change, record why in the LOG and fix the builder. | `disease-modules/ckd.json` | S | DONE 2026-12-08 |
| F5 | C9 | OPTIONAL: V1 (text) mode for control and treatment, using the profile's text terms. Add `v1` and drop `only` for those analytics. | `disease-module.js` | M | DONE 2026-12-04, tested 2026-12-08 |
| G1 | C9 | Docs only: a parity table of cohort analytic vs case analytic (same profile codes? same thresholds? what differs). Input for the later marketplace work. | `docs/CASE_COHORT_PARITY.md` | XS | DONE 2026-12-08 |

---

## PHASE S: Synthetic data for the disease modules (added 2026-12-04 at the owner's request)

Goal: a generated bundle that gives every disease analytic (dm2_*, htn_*, dm2_htn_*) something real to count, in V2 and V4. Logic is in `synthetic-disease.js`; it reads the profiles, so a new disease needs a profile (and, if its numbers matter, a line in `RATES`). Old seeds without the option stay identical.

| ID | Needs | Task | Files touched | Size | Status |
|----|-------|------|---------------|------|--------|
| S1 | C9 | `synthetic-disease.js`: missing drug classes, UACR and potassium series, retinal and foot exams, retinopathy and neuropathy, some high potassium. Hook in `synthetic.js` (option `disease`), option passed by the `/api/synthetic/generate` route. Selftest with a code coverage check. | `synthetic-disease.js`, `synthetic.js` (3 lines), `analytics.js` (route, 2 words) | M | DONE 2026-12-04, tested 2026-12-08 |
| S2 | S1 | Plant the cases the safety and care-gap analytics look for, at known rates, so each has patients: metformin with a low eGFR, insulin or sulfonylurea with a low HbA1c in patients over the profile's age line, dual RAAS (ACEi and ARB together), ACEi/ARB with a low eGFR, and therapy inertia (HbA1c above goal on 2 or more dates and no new drug class after the second). Read the numbers from the profile thresholds (no new constants). Selftest: each rule of each profile has at least one patient, counted in the bundle itself. | `synthetic-disease.js` | M | DONE 2026-12-04, tested 2026-12-08 |
| S3 | S1 | `index.html`: add a checkbox "Disease modules (type 2 diabetes and hypertension)" to the synthetic data form and send `disease: true`. Find the form with `grep -n synthetic/generate index.html`. | `index.html` (about 6 lines) | XS | DONE 2026-12-04, tested 2026-12-08 |
| S4 | S2 | `disease-e2e-check.js` (optional, PGlite, not in `npm test`): generate a bundle with `disease: true`, load it into stand-in `fhir_*` tables, run all 15 disease analytics in V2 and V4 through the real engine, assert that no section that should have patients is all zeros and that dm2 and htn counts match the bundle. Reuse the harness approach of E3 (see the E3 log line). | `disease-e2e-check.js`, `package.json` (script `check:disease:e2e`) | M | DONE 2026-12-04, tested 2026-12-08 |
| S5 | S4 | Realism pass, only if S4 shows odd numbers: overlap of dm2 and htn, share at goal, share with a care gap, ICD10 codes outside messy mode (the profiles list ICD10 codes that today appear only in messy data; decide whether to add ICD10 alongside SNOMED). | `synthetic-disease.js` | S | DONE 2026-12-04, tested 2026-12-08 |
| S6 | S4 | Add `node synthetic-disease.js --selftest` to the `test` script; README Files table and "Disease modules" section mention the `disease` option; CHANGES entry; note in `docs/HOW_TO_ADD_A_DISEASE.md` (F3) that a new disease may need a `RATES` entry. Merge with F1 to F3 if they are not done yet. | `package.json`, `README.md`, `CHANGES.md` | XS | DONE 2026-12-04, tested 2026-12-08 |

## PHASE Z: Marketplace and Studio integration (LOCKED, much later)

Do not start any row here until the owner says "unlock Z". Read the case repo's `docs/IR13-STUDIO-MAPPING.md` and Studio `docs/PACKAGE-DESIGN.md` first; both apps should publish the same kind of disease artefact.

| ID | Needs | Task | Status |
|----|-------|------|--------|
| Z0 | F4 | Read Studio and CCIS package contracts. Decide how a profile maps to a pathway package, an analytics package and a **rule pack** (all numbers go to the rule pack, none in the profile body). Docs only. | DONE 2026-12-14 (owner unlocked Z): `docs/PACKAGE_MAPPING.md`; three questions open |
| Z1 | Z0 | Split each profile into `profile body` (codes, classes, items) and `rule pack` (thresholds). Loader reads both. | LOCKED |
| Z2 | Z1 | Export a profile as a package (manifest, checksum, `dataEgress` declaration). | LOCKED |
| Z3 | Z2 | Import a package from the marketplace into `disease-modules/` after the same `validateProfile` check; reviewed-by field required for non-demo status. | LOCKED |
| Z4 | Z3 | Marketplace tab (list, enable, disable). Shared design with the case app tab (its rows J1 to J4). | LOCKED |
| Z5 | Z4 | Studio link: open a disease in Studio, publish edits back. | LOCKED |

---

## ORDER AT A GLANCE

A1, A2, B1, B2, B3, C0, D1, C1, C2, C3, C4, C5, C6, C7, C8, C9, E1, E2, E3, F1, S1, S2, S3, S4, F2, F3, F4, G1, S5, S6, then optional E4 and F5. Z only when unlocked.

First message to Claude in a new session: "Here is the plan file. Clone the repo and do the next TODO task. Zip first, then ask."
