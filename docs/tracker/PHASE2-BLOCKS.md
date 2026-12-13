# Phase 2: data discovery, blocks, code picker

### Phase 2: Blocks

- [ ] **P4a. Data discovery for hospital measures (insurance is now answered by Phase I)**
  - Files: read only, then update this file.
  - Do: list which of these exist in the imported FHIR tables and views and in the synthetic Encounters: class, period (length of stay), status, `reasonCode`, `hospitalization.dischargeDisposition`, `serviceType`, ICU stay, Location / Organization. Coverage and ExplanationOfBenefit are decided by Phase I and are not checked here. For each planned measure in P4b write: "available", "derivable" (reuse the SQL of `encounter_utilization` and `readmission_drivers`), or "needs data". Update the table in P4b.
  - Done when: P4b table has no "unknown" entries.
  - Test: none.

- [ ] **P4b. Block catalog (`pattern-blocks.js`)**
  - Do: pure data and validators, no DB. Blocks (first cut; trim after P4a):

| Group | Block | FHIR element | View | Terminology | Params |
|---|---|---|---|---|---|
| Disease | Condition | Condition | `dx` | SNOMED CT, ICD-10 (hierarchy per section 2A) | codes, match exact or descendants, onset window |
| Labs | Lab result | Observation | `ob` | LOINC | codes, value op and number, unit, pick first / last / any, abnormal flag |
| Drugs | Medication | MedicationRequest | `rx` | RxNorm (ATC and drug classes are not in the stack yet; see P5e) | codes, class, exact or descendants, days supply later |
| Procedures | Procedure | Procedure | `pr` | SNOMED CT (CPT and ICD-10-PCS are not in `SYS_LABEL`; add only if the data carries them) | codes, window |
| Safety | Allergy | AllergyIntolerance | `al` | RxNorm, SNOMED CT | substance codes |
| Prevention | Immunization | Immunization | `im` | CVX | codes |
| Demographic | Age, sex | Patient | `p` | none | age op, sex |
| Utilization | Admissions, ED visits, outpatient visits (count in a window) | Encounter | `en` | encounter class | class, count op, window days |
| Hospital | Length of stay, ICU stay | Encounter | `en` | encounter class | days op |
| Hospital | **Readmission within N days** (30 default) | Encounter | `en` | encounter class | days N, index admission filter |
| Hospital | Discharge disposition | Encounter | `en` | HL7 code | codes |
| Insurance | Payer type at a date or in a period, uninsured | Coverage | `cv` (Phase I) | payer type codes | codes, date or window, any or at date |
| Insurance | Coverage gap (days without coverage in a window), coverage change | Coverage | `cv` | none | days op, window |
| Insurance | Claim amount (billed, allowed, paid, patient share) summed or maximum over a window | ExplanationOfBenefit | `cl` | none | amount op, currency, window |
| Insurance | Claim count, denied claims | ExplanationOfBenefit | `cl` | claim type, outcome | count op, window |
| Insurance | High-cost patient (top N percent of paid in the cohort) | ExplanationOfBenefit | `cl` | none | percent, window |
| Outcome | Death, or last-seen gap | Patient / Encounter | `p` / `en` | none | window |

  - Each block entry: `id`, `label`, `group`, `fhir`, `view`, `systems[]`, `hierarchy` (yes only for SNOMED), `modes[]`, `needs` (data availability), `params[]` (name, type, range). The UI and the LLM prompt both read from this one file.
  - Done when: catalog validates itself (every block has a view in the allowed list, every param has bounds).
  - Test: `node pattern-blocks.js --selftest`.

- [ ] **P5a. Extract the code picker into a shared component**
  - Files: new `code-picker-ui.js` (served like `case-file-ui.js`), `index.html` (the modal's inline script at ~5849-6560 becomes a thin caller), `server.js` (static route).
  - Do: move the picker pieces out of the 700 line inline script: system toggles, search box with debounce, result list (concept, system badge, patients, roll-up, "in data", "online" tag, hierarchy badge), selected chips, match type, status, value filter editor, expansion preview. Export `window.VRCodePicker.mount(el, { domain, scope, onChange })`. The SNOMED modal calls it with **no change in behaviour**. Keep the inline script's other parts (dictionary prepare, hierarchy and dictionary loading, online settings) where they are until P2b needs them; P2b can call the same functions.
  - Done when: the Analytics "Build Code Query" modal works exactly as before (build a rule, generate SQL, same counts) and the picker mounts on a blank test div.
  - Test: before and after, build the same three-rule query in the modal and compare the generated SQL text; `node --test` UI hook test as in `case-file-ui.test.js`.

- [ ] **P5b. Block picker on the page, backed by the shared component**
  - Do: grouped palette (Disease, Labs, Drugs, Procedures, Safety, Prevention, Hospital and utilization, Insurance, Demographic). A coded block mounts `VRCodePicker` for its domain with that domain's default systems (dx: SNOMED, ICD-10; ob: LOINC; rx: RxNorm; pr and al: SNOMED; im: CVX) and the user's saved system choice. The picker shows, per concept, the system, code, display, patients and roll-up, and a badge "hierarchy" or "exact only". Descendants and ancestors are offered per concept only for systems that have links; otherwise the control is disabled with the reason (it never silently downgrades). Blocks whose data is missing (P4a) show "needs data". If the domain dictionary is not built or is stale, the block shows "Build dictionary first" with the P2 button.
  - Done when: a condition (SNOMED, descendants), a second condition picked by ICD-10, a lab (LOINC) with a value and unit, and an RxNorm drug can all be added and show their codes and counts.
  - Test: `pattern-builder-check.js` for the search route (counts equal the dictionary).

- [ ] **P5c. Value and unit handling for labs and vitals**
  - Do: reuse `parseValueFilter` and `unitCounts` (export them). The lab block shows the units found for the chosen LOINC codes in the cohort (with counts), requires a unit, warns "N results in another unit are not compared", and for NOT with a value shows the existing note about patients who never had the test. Add `pick` (first, last, any, mean) and an optional window. Abnormal flag option uses the existing lab-range logic and the Reference ranges tab, not new thresholds.
  - Done when: HbA1c at least 8 % ignores a result stored in mmol/mol and says so.
  - Test: planted results in two units.

- [ ] **P5d. LOINC grouping (wanted by the owner; needs clinician review of the labels)**
  - LOINC has no link file in the loaders, so LOINC blocks are exact. If the owner wants "all glucose tests", add a format `loinc-groups` that makes parents from the `COMPONENT` column of Loinc.csv (same analyte, different specimen or method) into `code_dict_isa` with `sys = 'loinc'`, labelled "grouped by component, not an official LOINC hierarchy". The owner wants it, so do it after P5b; ask a clinician to review the grouping text before it is shown without a warning. Needs the real Loinc.csv through P2d.

- [ ] **P5e. Cross-walk and drug classes (wanted by the owner; verify each against the real servers first)**
  - Ideas, each to be verified against the real servers before building: (1) when the person picks SNOMED diabetes, offer the ICD-10 codes for it using the terminology server's ConceptMap `$translate` (so a cohort coded in ICD-10 is not missed); the builder today only warns when one code text sits under two systems; (2) ATC or RxNorm drug classes (VA class, ingredient to clinical drug is already covered by RxNorm links); (3) CPT / ICD-10-PCS if the data carries them. Not needed for P6 to P10, so it can run in parallel; it must use the same online servers and the same on/off switch as everything else, and stay off when the switch is off.
