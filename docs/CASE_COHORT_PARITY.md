# Case app and cohort app: parity of the DM2 and HTN analytics

> **PROTOTYPE. Synthetic data only. Not for clinical use.** Task G1, written 2026-12-08. Docs only: no code was changed.
> Input for the later marketplace work (one rule pack for both apps).

**Sources compared.** Case app: `case-dm-htn.js` and `terminology.js` in `VibeRounds-Case-Based-Clinical-Analytics-App`. Cohort app: `disease-modules/dm2.json`, `htn.json`, `dm2-htn.json` and `disease-module.js` in this repo. Codes and drug classes were compared by script; thresholds and rules were read from the two sources. Every number in both apps is a **demo value, clinician review needed**.

## 1. Short answer

- **Same codes, same core thresholds.** Diagnosis codes, lab LOINC codes, all drug-class RxNorm codes and the safety and goal numbers match.
- **Different questions.** The case app answers "what is true for each patient" (rows, record references, a source panel). The cohort app answers "how many patients" (counts and percentages).
- **Real differences exist** (section 4). Three change a number for the same patient: the HbA1c band edge at 9.0, the per-patient HbA1c target, and the blood pressure stage.
- **Unused cohort thresholds.** The cohort profiles hold 18 threshold entries that no cohort analytic reads (section 5). They are listed in the thresholds table, but they change nothing.

## 2. Analytic mapping

| Case app analytic | Cohort app analytic | Match |
|---|---|---|
| `dm2-hba1c-control` | `dm2_control` | Same measure (latest HbA1c against a goal, bands). Goal differs per patient, see 4.2 |
| `dm2-treatment` | `dm2_treatment` | Same drug classes and codes |
| `dm2-screening` | `dm2_monitoring` | Same idea (done within 365 days). Cohort items: UACR, eGFR, LDL, retinal exam, foot exam |
| `dm2-safety` | `dm2_safety` | Same rules and numbers (metformin by eGFR, insulin and sulfonylurea with low HbA1c in a risk group) |
| `dm2-complications` | `dm2_complications` | Partial. Cohort counts coded complications from the profile list only. Case adds CKD stage by eGFR, albuminuria category by UACR and prevention items (statin, ACEi or ARB, SGLT2i or GLP1-RA, LDL goal, aspirin). Cohort reads none of those thresholds (section 5) |
| `htn-bp-control` | `htn_control` | Same "at goal" rule (systolic and diastolic both below goal). Goal choice and stages differ, see 4.3 |
| `htn-treatment` | `htn_treatment` | Same classes and codes |
| `htn-safety` | `htn_safety` | Same: potassium above 5.5, low eGFR, ACEi with ARB together |
| `htn-risk-followup` | `htn_care_gaps` (partly) | Partial. Case adds resistant hypertension (3 or more classes including a diuretic) and RAAS monitoring in a 14 to 90 day window. Cohort does not compute these |
| `dm2-htn-bundle` | `dm2_htn_overlap` | Same intent (both conditions together). Different output shape |
| none | `*_overview`, `dm2_care_gaps` | Cohort only: denominator, age and sex; the dm2 care-gap list (`htn_care_gaps` is the partial match above) |

## 3. What is the same

| Item | Case | Cohort | Same? |
|---|---|---|---|
| Diabetes (SNOMED) | 44054006 | 44054006 | yes |
| Hypertension (SNOMED) | 38341003 | 38341003 | yes |
| HbA1c, SBP, DBP, eGFR, LDL, creatinine (LOINC) | 4548-4, 8480-6, 8462-4, 33914-3, 18262-6, 38483-4 | same | yes |
| Drug classes (RxNorm), dm2: metformin, sulfonylurea, DPP4, SGLT2i, GLP1-RA, insulin, statin, ACEi, ARB | | | all 9 identical (checked by script) |
| Drug classes (RxNorm), htn: ACEi, ARB, CCB, thiazide, beta blocker, MRA | | | all 6 identical (checked by script) |
| HbA1c goal 7, relaxed goal 8, relaxed age 75, advanced CKD eGFR 30, CKD eGFR 60 | yes | yes (values only) | values yes; use differs (4.2) |
| Metformin stop eGFR 30, review eGFR 45 | yes | yes | yes |
| Low HbA1c 6.5 and risk age 75 (insulin, sulfonylurea) | yes | yes | yes |
| Potassium high line 5.5 mmol/L | yes | yes | yes |
| Therapeutic inertia 90 to 180 days | yes | yes | yes |
| Annual monitoring window | 365 days | 365 days | yes |
| BP goal 130/80, at goal = both below | yes | yes | yes |
| Modes | V1 text, V2 codes, V4 codes with dates (V3 and V5 add enrichment) | V2 to V5, V1 only for control and treatment | same idea, V1 coverage differs |

## 4. What differs

### 4.1 HbA1c band edge at exactly 9.0
Case bands: `<7.0`, `7.0 to <8.0`, `8.0 to 9.0` (9.0 included), `>9.0`. Cohort bands: `<7.0`, `7.0 to <8.0`, `8.0 to <9.0`, `9.0 or more`. A patient with a latest HbA1c of exactly 9.0 is in the third band in the case app and the fourth in the cohort app. Case app code: `THRESHOLDS.hba1cBands`; cohort: `control.bandThresholds` in `dm2.json` (a value below an edge stays in the lower band).

### 4.2 HbA1c target
Case app: an individual target per patient, 7.0 by default and 8.0 from age 75 or with latest eGFR below 30. Cohort app: one goal (`hba1cGoal` = 7) for every patient in the cohort. The relaxed values are in the profile but unread, so the same patient can be "above target" in the cohort and "on target" in the case app.

### 4.3 Blood pressure goal and stage
- Goal: the case app lets the user choose 130/80 or 140/90 (`params.bpGoal`). The cohort profile has a fixed 130/80; the 140/90 values are stored but unread.
- Stage: the case app uses either reading (stage 2 at 140 or 90 and above, stage 1 at 130 or 80 and above, otherwise elevated or normal). The cohort bands use the systolic value only (`sbpElevated`, `sbpStage1`, `sbpStage2`); `dbpStage1` and `dbpStage2` are not read.

### 4.4 Matching diagnosis codes
Case app: ICD-10 is matched with a pattern (`E11` then a dot or the end; `I10` to `I16` with a dot or the end) and only when the code system is the ICD-10-CM system. Cohort app: an ICD-10 code in the profile is a prefix (`E11%`, `I10%`, and so on) and the code system is not checked. In the cohort app a code such as `E119` (no dot) would match; in the case app it would not.

### 4.5 Unit of analysis and output
Case app: rows per case, each with record references that open the source panel (batch, source, original record). Cohort app: counts and percentages with drill-down to patient ids. A cohort figure cannot be traced to a record in the way a case row can.

### 4.6 Text mode (V1)
Case app: reads numbers written in the text of a record (for example "bp 150/90") and treats negated mentions as absent. Cohort app: finds records by profile terms in the record text, drops negated mentions, then uses the numeric value of the matched record (mean of all results). Same intent, different reading rules; the results will not always agree.

### 4.7 Analytics only on one side
Case only: resistant hypertension, RAAS monitoring window, CKD stage by eGFR, albuminuria category, prevention items in the complications and bundle views. Cohort only: overview and denominators, age and sex bands, new cases per year (V4), care-gap lists (`dm2_care_gaps`, and `htn_care_gaps` beyond what the case app shows), the CKD profile (`ckd.json`, task F4).

## 5. Cohort thresholds defined but not read

These entries are in the profile and appear in the thresholds table, but no cohort analytic uses them (checked by searching the profile and `disease-module.js`).

- `dm2.json`: `hba1cGoalRelaxed`, `relaxedAge`, `advancedCkdEgfr`, `ldlGoal`, `ldlGoalAscvd`, `albuminuriaA2`, `albuminuriaA3`, `statinAgeMin`, `statinAgeMax`, `inertiaMaxDays`.
- `htn.json`: `sbpGoalRelaxed`, `dbpGoalRelaxed`, `dbpStage1`, `dbpStage2`, `raasMonitorMinDays`, `raasMonitorMaxDays`, `resistantClasses`, `inertiaMaxDays`.

A reader of the thresholds table could believe these change the result. Either the builders should read them (this would also close 4.2 and 4.3) or the profile should drop them.

## 6. Input for the marketplace work

1. **One rule pack.** Codes, drug classes and thresholds are already the same in both apps; the next step is to hold them once and let both apps read them (the cohort app already reads its profile; the case app has them in code).
2. **Decide the differences on purpose** (4.1 to 4.4) and record the decision, rather than let each app drift.
3. **Decide whether the cohort app should read the unused thresholds** (section 5). Reading them gives the cohort app the individual target and the stage by either reading.
4. **Do not merge the output shapes.** Row-level and count-level answers are different products; share the definitions, not the code.
5. **Clinician review is still open** for every number above. The pack must carry reviewer and date (see `HOW_TO_ADD_A_DISEASE.md`).
