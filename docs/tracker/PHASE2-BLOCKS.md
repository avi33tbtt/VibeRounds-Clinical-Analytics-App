# Phase 2: data discovery, blocks, code picker

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

### Phase 2: Blocks

- [x] **P4a. Data discovery for hospital measures (insurance is now answered by Phase I)**
  - Files: read only, then update this file.
  - Do: list which of these exist in the imported FHIR tables and views and in the synthetic Encounters: class, period (length of stay), status, `reasonCode`, `hospitalization.dischargeDisposition`, `serviceType`, ICU stay, Location / Organization. Coverage and ExplanationOfBenefit are decided by Phase I and are not checked here. For each planned measure in P4b write: "available", "derivable" (reuse the SQL of `encounter_utilization` and `readmission_drivers`), or "needs data". Update the table in P4b.
  - Done when: P4b table has no "unknown" entries.
  - Test: none.
  - **Result (2026-12-13, by reading `server.js` import, `synthetic*.js`, `analytics.js`, `pathways.js` and the fixtures; no DB was queried).** Table `fhir_encounter*` keeps only `encounter_type` (= `class.code`, view `en.cls`), `start_date`, `end_date` and the whole resource in `json_content` (view `en.j`). Everything else is read from `j`.

| Encounter element | Imported? | Synthetic | EMR fixtures (17 Encounters) | Verdict |
|---|---|---|---|---|
| class (`cls`) | column | AMB, EMER, IMP; child stays use ACUTE (never IMP) | yes | available |
| period (start, end) | columns | yes (IMP: 3 to 8 days; AMB: same day) | yes | available (length of stay = end - start) |
| status | in `j->>'status'` only | always `finished` | `finished` | available but no variety, so not a block |
| `reasonCode` | in `j` | free text on all; SNOMED coding only on IMP when the inpatient option is on | none | text available, code partial |
| `hospitalization.dischargeDisposition` | in `j` | IMP only, inpatient option on | none | available only with the inpatient option |
| `hospitalization.admitSource` | in `j` | IMP only, inpatient option on | none | available only with the inpatient option (not a planned block) |
| `serviceType` | in `j` if sent | never written | none | needs data |
| Location / `serviceProvider` | Organization table exists, Location is not imported | no Location, no Organization, no `serviceProvider` | none | needs data |
| ICU stay | child Encounter, class ACUTE, `partOf` the stay, `type[0].text = 'Intensive care unit stay'` | ~12% of IMP stays, inpatient option on | none | derivable (same test as `pathways.js` and the trajectory analytic) |
| Death | `deceasedDateTime` / `deceasedBoolean` in Patient `j` (`p.pj`) | yes | n/a | available |

  - Rule for "inpatient option": synthetic data made without it has no disposition, admit source, coded reason or ICU stays, so those blocks must show "needs data" (count the rows first, as the trajectory scope section does).
  - Real EMR feeds: any of these fields may exist or not. Every `needs` value must be checked against the cohort at build time, not assumed from this table.

- [x] **P4b. Block catalog (`pattern-blocks.js`)**
  - Do: pure data and validators, no DB. Blocks (first cut; trim after P4a):

| Group | Block | FHIR element | View | Terminology | Params | Availability (P4a) |
|---|---|---|---|---|---|---|
| Disease | Condition | Condition | `dx` | SNOMED CT, ICD-10 (hierarchy per section 2A) | codes, match exact or descendants, onset window | available (own view and code columns) |
| Labs | Lab result | Observation | `ob` | LOINC | codes, value op and number, unit, pick first / last / any, abnormal flag | available (own view and code columns) |
| Drugs | Medication | MedicationRequest | `rx` | RxNorm (ATC and drug classes are not in the stack yet; see P5e) | codes, class, exact or descendants, days supply later | available (own view and code columns) |
| Procedures | Procedure | Procedure | `pr` | SNOMED CT (CPT and ICD-10-PCS are not in `SYS_LABEL`; add only if the data carries them) | codes, window | available (own view and code columns) |
| Safety | Allergy | AllergyIntolerance | `al` | RxNorm, SNOMED CT | substance codes | available (own view and code columns) |
| Prevention | Immunization | Immunization | `im` | CVX | codes | available (own view and code columns) |
| Demographic | Age, sex | Patient | `p` | none | age op, sex | available (own view and code columns) |
| Utilization | Admissions, ED visits, outpatient visits (count in a window) | Encounter | `en` | encounter class | class, count op, window days | available (cls IMP / EMER / AMB) |
| Hospital | Length of stay, ICU stay | Encounter | `en` | encounter class | days op | LOS available; ICU derivable (ACUTE child) and needs the inpatient option |
| Hospital | **Readmission within N days** (30 default) | Encounter | `en` | encounter class | days N, index admission filter | derivable (SQL of `encounter_utilization` / `readmission_drivers`) |
| Hospital | Discharge disposition | Encounter | `en` | HL7 code | codes | needs data unless the inpatient option / real feed carries it |
| Insurance | Payer type at a date or in a period, uninsured | Coverage | `cv` (Phase I) | payer type codes | codes, date or window, any or at date | available when `cv` has rows (Phase I) |
| Insurance | Coverage gap (days without coverage in a window), coverage change | Coverage | `cv` | none | days op, window | available when `cv` has rows (Phase I) |
| Insurance | Claim amount (billed, allowed, paid, patient share) summed or maximum over a window | ExplanationOfBenefit | `cl` | none | amount op, currency, window | available when `cl` has rows (Phase I) |
| Insurance | Claim count, denied claims | ExplanationOfBenefit | `cl` | claim type, outcome | count op, window | available when `cl` has rows (Phase I) |
| Insurance | High-cost patient (top N percent of paid in the cohort) | ExplanationOfBenefit | `cl` | none | percent, window | derivable from `cl` (Phase I) |
| Outcome | Death, or last-seen gap | Patient / Encounter | `p` / `en` | none | window | available (death); last-seen gap derivable from `en` |

  - Each block entry: `id`, `label`, `group`, `fhir`, `view`, `systems[]`, `hierarchy` (yes only for SNOMED), `modes[]`, `needs` (data availability), `params[]` (name, type, range). The UI and the LLM prompt both read from this one file.
  - Done when: catalog validates itself (every block has a view in the allowed list, every param has bounds).
  - Test: `node pattern-blocks.js --selftest`.

- [x] **P5a. Extract the code picker into a shared component** (STAGE 2 DONE 2026-12-13: the modal mounts `VRCodePicker` per rule; same three-rule query gives identical SQL and count (24 patients) before and after in Chromium on real Postgres; `bash code-picker-modal.check.sh`. Match type and status are now dropdowns, not radio buttons. STAGE 1 DONE 2026-12-13: `code-picker-ui.js` + route + `code-picker-ui.test.js` with jsdom. STAGE 2 OPEN: make the modal's inline script call `VRCodePicker.mount`, then compare the generated SQL of the same three-rule query before and after in a real browser; no browser was available when stage 1 was written, so the modal is untouched.)
  - Files: new `code-picker-ui.js` (served like `case-file-ui.js`), `index.html` (the modal's inline script at ~5849-6560 becomes a thin caller), `server.js` (static route).
  - Do: move the picker pieces out of the 700 line inline script: system toggles, search box with debounce, result list (concept, system badge, patients, roll-up, "in data", "online" tag, hierarchy badge), selected chips, match type, status, value filter editor, expansion preview. Export `window.VRCodePicker.mount(el, { domain, scope, onChange })`. The SNOMED modal calls it with **no change in behaviour**. Keep the inline script's other parts (dictionary prepare, hierarchy and dictionary loading, online settings) where they are until P2b needs them; P2b can call the same functions.
  - Done when: the Analytics "Build Code Query" modal works exactly as before (build a rule, generate SQL, same counts) and the picker mounts on a blank test div.
  - Test: before and after, build the same three-rule query in the modal and compare the generated SQL text; `node --test` UI hook test as in `case-file-ui.test.js`.

- [x] **P5b. Block picker on the page, backed by the shared component** (DONE 2026-12-13, see Result below)
  - Do: grouped palette (Disease, Labs, Drugs, Procedures, Safety, Prevention, Hospital and utilization, Insurance, Demographic). A coded block mounts `VRCodePicker` for its domain with that domain's default systems (dx: SNOMED, ICD-10; ob: LOINC; rx: RxNorm; pr and al: SNOMED; im: CVX) and the user's saved system choice. The picker shows, per concept, the system, code, display, patients and roll-up, and a badge "hierarchy" or "exact only". Descendants and ancestors are offered per concept only for systems that have links; otherwise the control is disabled with the reason (it never silently downgrades). Blocks whose data is missing (P4a) show "needs data". If the domain dictionary is not built or is stale, the block shows "Build dictionary first" with the P2 button.
  - Done when: a condition (SNOMED, descendants), a second condition picked by ICD-10, a lab (LOINC) with a value and unit, and an RxNorm drug can all be added and show their codes and counts.
  - Test: `pattern-builder-check.js` for the search route (counts equal the dictionary).
  - **Result (2026-12-13).** New `pattern-block-ui.js` (served at `/pattern-block-ui.js`, fills `#pbBlocks` on the Patterns tab; text nodes only) and route `GET /api/pbuilder/blocks` (catalog from `pattern-blocks.js` plus availability counted in the cohort from the scoped views `cv`, `cl`, `en`; a failed count means "none", never "yes"). Palette is grouped; a block without data or outside the chosen method (V1 to V5, read from the Method radios) is disabled with the reason. The six coded blocks mount `VRCodePicker` with `systems` and `defaultOn` taken from the catalog (new `defaultSystems` field in `pattern-blocks.js`: condition SNOMED + ICD-10, lab LOINC, medication RxNorm, procedure and allergy SNOMED, immunization CVX); the saved choice is kept per domain under `vr.pb.sys.<domain>`. Descendants / ancestors stay disabled with the reason when the system has no links (the picker already does this). Not built or stale dictionary: "Build dictionary first" with a button that runs `POST /api/snomed/dictionary/build` for that domain and refreshes the Dictionary panel. Other blocks get a parameter form generated from the catalog bounds (values are clamped). Blocks are held in memory (`window.VRBlocks.getBlocks()`); saving and running are P6 to P8.
  - Picker changes: new options `systems` and `defaultOn`; the picker now reads `status.domains[k].systems` as objects (what `/api/snomed/status` really returns) as well as plain strings (before, its own system toggles would have emptied outside the modal's host mode). Picker CSS rules in `index.html` now also apply inside `#pbBlocks`.
  - Left for later: lab `pick` / `abnormal` (P5c), the window parameter shows only in V4 / V5 as the catalog says. Tests: `npm run test:blocks` (jsdom, real picker, mock server: condition SNOMED with descendants, second condition by ICD-10 exact only, lab LOINC with value and unit, RxNorm drug, build-first, saved systems, method gating), `npm run check:pbuilder` (PGlite: search route patients equal the dictionary and the data per system; SNOMED and ICD-10 stay apart; unit counts), `node pattern-builder.js --selftest` (blocks route), `node pattern-blocks.js --selftest`. Not tested: a real browser against real Postgres (`npm run check:modal` still covers the shared picker in the modal).

- [x] **P5c. Value and unit handling for labs and vitals** (DONE 2026-12-13, see Result below)
  - Do: reuse `parseValueFilter` and `unitCounts` (export them). The lab block shows the units found for the chosen LOINC codes in the cohort (with counts), requires a unit, warns "N results in another unit are not compared", and for NOT with a value shows the existing note about patients who never had the test. Add `pick` (first, last, any, mean) and an optional window. Abnormal flag option uses the existing lab-range logic and the Reference ranges tab, not new thresholds.
  - Done when: HbA1c at least 8 % ignores a result stored in mmol/mol and says so.
  - Test: planted results in two units.
  - **Result (2026-12-13).** `knowledge.js` now exports `parseValueFilter` and `valueText` and has `POST /api/snomed/lab-check` ({ codes, op, value, value2, unit, batchId | batchGroup }): the value rule needs a unit (400 otherwise), then returns patients and results with the test, matching patients and results in that unit, results in another or no unit (not compared, never converted), the unit list, and patients who never had the test. The lab block shows this live under the picker: "N of M patients with this test match (...)", the other-unit warning, the never-tested note (the NOT case), and asks for a unit before anything is sent. Block options `pick` (any, first, last, mean; V4 / V5 only, as the catalog says) and `abnormal` are on the card; abnormal uses the Reference ranges logic (`labFlagCtes`) and is applied when the query is compiled (P7), so the card has no abnormal count yet and sets no thresholds. Check: `npm run check:pbuilder` (PGlite, HbA1c at least 8 % with a % result, a mmol/mol result, a patient with no test; between; no unit; bad number) and `npm run test:blocks`. Not tested: a real browser; `pick` and the window have no effect until P7.

- [ ] **P5d. LOINC grouping (wanted by the owner; needs clinician review of the labels)**
  - LOINC has no link file in the loaders, so LOINC blocks are exact. If the owner wants "all glucose tests", add a format `loinc-groups` that makes parents from the `COMPONENT` column of Loinc.csv (same analyte, different specimen or method) into `code_dict_isa` with `sys = 'loinc'`, labelled "grouped by component, not an official LOINC hierarchy". The owner wants it, so do it after P5b; ask a clinician to review the grouping text before it is shown without a warning. Needs the real Loinc.csv through P2d.
  - **STATUS: PENDING, blocked. Constraints (written 2026-12-13):**
    1. **Data:** needs the real `Loinc.csv`. It is licensed (LOINC licence), no file is bundled, and the owner must supply it. It goes into the terminology folder (`VR_TERMINOLOGY_DIR`) and loads through the P2d loader (upload or folder; system `unzip` or `.gz`; no `yauzl`). Record the licence and release in the load history, as P2d does.
    2. **Clinician review:** a named clinician must review the grouping text and the group labels before the warning is removed. Until then every grouped LOINC result shows "grouped by component, not an official LOINC hierarchy; not clinician reviewed". Every group is a DEMO value (tracker rule).
    3. **Scope:** a new loader format `loinc-groups` only: parents come from the `COMPONENT` column into `code_dict_isa` with `sys = 'loinc'`. Do not present it as the official LOINC hierarchy. Exact matching stays the default; grouping is opt-in per block.
    4. **Unit rule stays:** grouping must not weaken P5c. Same component with another unit or specimen is still never compared without a unit; a group never hides the "other unit, not compared" note.
    5. **Testing:** no real file in the repo, so test with a small synthetic sample in the same format (PGlite). It cannot prove the real file loads; say so in the LOG. Needs P2d and P5b (both done).
    6. **Not before:** the owner supplies the file and a reviewer is named. Do not ship the grouping on or by default without both.

- [ ] **P5e. Cross-walk and drug classes (wanted by the owner; verify each against the real servers first)**
  - Ideas, each to be verified against the real servers before building: (1) when the person picks SNOMED diabetes, offer the ICD-10 codes for it using the terminology server's ConceptMap `$translate` (so a cohort coded in ICD-10 is not missed); the builder today only warns when one code text sits under two systems; (2) ATC or RxNorm drug classes (VA class, ingredient to clinical drug is already covered by RxNorm links); (3) CPT / ICD-10-PCS if the data carries them. Not needed for P6 to P10, so it can run in parallel; it must use the same online servers and the same on/off switch as everything else, and stay off when the switch is off.
  - **STATUS: PENDING, blocked. Constraints (written 2026-12-13):**
    1. **Verify first:** each idea (ConceptMap `$translate` cross-walk, ATC / VA drug classes, CPT / ICD-10-PCS) must be checked against the real server before any code. The servers are public test services (`tx.fhir.org`, NLM Clinical Tables, NLM RxNav): slow or down at times, not for production, and every typed term leaves the server. Whether `$translate` works for SNOMED to ICD-10 there is NOT yet known.
    2. **Online switch:** same on/off switch (default off) and same server master switch (`VR_ONLINE_TERMINOLOGY=off`) as everything else. When off, no outside call is made and the feature is hidden or says it is off.
    3. **ICD-10 mismatch:** the owner decision is WHO ICD-10 (generic `code,name,parent` CSV). The NLM online server knows only ICD-10-CM. A cross-walk to ICD-10 from NLM can therefore name codes that do not exist in WHO ICD-10; say so, and offer only codes that exist in the loaded dictionary or label them "ICD-10-CM, not in your data".
    4. **Suggestions only:** cross-walked codes and drug classes are shown for the person to tick. Never add them automatically, never change a run silently, and show the source and that it is not clinician reviewed. A model never picks codes (P9 rule stays).
    5. **Licences and data:** CPT is AMA-licensed and ICD-10-PCS only helps if the data carries it. Do not bundle either; skip an idea if the cohort has no such codes. ATC and VA classes are not in the stack today (see the Drugs row).
    6. **Compatibility:** must not change P6 to P13 behaviour: query model version, compile output, saved queries (no new required fields), audit (counts only). If the model changes, bump its version and keep old saved queries opening.
    7. **Testing:** mock the servers in tests; one manual check on the real servers, recorded in the LOG with the date. Not needed for P6 to P13, so it can run in parallel with P5d.
