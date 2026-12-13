# Patterns Tab Rebuild: Plan and Tracker

Repo: https://github.com/avi33tbtt/VibeRounds-Clinical-Analytics-App

Prototype. Synthetic or de-identified data only. Not for clinical use. Same rule as the other trackers: every code list and threshold shipped in a block is a DEMO value until a named clinician reviews it.

How to use this file: do one task per session, in order. At the end of each task, tick the box, add one line to the PROGRESS LOG, update the SNAPSHOT, run the test named in the task, commit with the task id in the message (`P3: ...`).

---

## PROGRESS SNAPSHOT (update at the end of every task)

- Last task delivered: P0a (2026-12-13), read only
- Next task: P0b
- Base commit when planning started: f3b7104
- Open questions for the owner: see section 9

## PROGRESS LOG (newest first, one line per delivered task)

- 2026-12-13 P0a DONE (read only, no code changed). Inventory of the old Patterns code, see section 10 below. New findings that change P0b: (1) `emr-readonly.test.js` line 99 calls `GET /api/patterns` and expects 200 so the pattern tables get created, then checks `pattern_runs` is closed to the read-only role: this test breaks when the routes go and must be edited in P0b; (2) `readonly-lock.js` (SENSITIVE_TABLES) and `db-readonly.sql` (REVOKE loop, guarded by `to_regclass`) list `pattern_runs`: harmless if the table is gone, keep them; (3) the minimum cell size is NOT in `patterns.js`: it is `MIN_CELL_FLOOR` (env `PATHWAY_MIN_CELL`, default 5) in `pathways.js` line 41, so nothing to rescue, P3/P8 import it from there; (4) the read-only run wrapper already exists in `analytics.js` ~472-473 (`BEGIN READ ONLY` plus `SET LOCAL statement_timeout`), reuse it; (5) patient explorer link is `window.peOpen(id)` (index.html), use the same call in P8; (6) nothing outside `security.js`, `analytics.js` ~3498 and `server.js` ~1500 imports `patterns.js` or `pattern-ai.js`, so deleting them is safe once those three lines go.

---

## 1. Goal

Replace the current Patterns tab (`#tab11`, a pattern encyclopedia with a spec editor, review flow and AI draft) with a **Pattern Builder** that works like this:

1. Shows the **selected cohort** (same one the Analytics tab uses).
2. **Build / refresh dictionary** for the codes in that cohort.
3. Choose **mode V1 to V5**. Enrichment works exactly as on the Analytics tab (same `enrich` domains, same approved `code_enrichment` rows). No new enrichment feature.
4. Pick **analytics blocks**: FHIR elements (diseases, labs, drugs, procedures, encounters) and hospital or insurance measures (utilization, readmission, length of stay and so on). Each block carries **terminology codes** (SNOMED CT, ICD-10, LOINC, RxNorm / ATC, CVX).
5. Combine blocks with **logic blocks**: AND, OR, NOT, comparisons (`>`, `<`, `>=`, `<=`, `=`, between), counts (at least N), and time relations (within N days, before, after).
6. **Create query** (compiled SQL, shown to the person) and **Run** it on the selected cohort in the selected mode.
7. **English to SQL** using the LLM, which fills the same builder, so the person can see and edit blocks before running.

---

## 2. What already exists (reuse, do not rebuild)

| Need | Already in the repo | Where |
|---|---|---|
| Selected (active) cohort | `cohorts` table, `is_active`, `population_scope`; bar `#activeCohortBar`; resolved by `resolveScope` (cohort wins over batch dropdown) | `index.html` ~2259, ~7050; `analytics.js` ~3102 |
| Modes V1 to V5, enrichment | `MODES`, `ENRICHED = {v3,v5}`, `DEFAULT_ENRICH`, `normalizeEnrich`, `ENRICH_READY = dx rx ob pr al im`; `resolveScope` joins approved `code_enrichment` rows. UI: `#anEnrichBox`, `.anEnrichDom` checkboxes | `analytics.js` ~14-25, ~2418-2440, ~3139-3191; `index.html` ~2935-2962 |
| Dictionary build | `POST /api/snomed/dictionary/build { domains, ...scope }`, `GET /api/snomed/status`, `GET /api/snomed/search`, `POST /api/snomed/expand` (descendants via `snomed_isa`), `POST /api/snomed/query/build`; tables `snomed_dictionary`, `snomed_dictionary_meta` (has `scope_key`, `built_at`, `hier_version`), `snomed_isa`, `snomed_concept`. Needs a hierarchy loaded first (`/api/snomed/hierarchy/load`). Domains: `dx pr ob rx al im` | `knowledge.js` ~383, ~743-902, ~1084-1090; UI in the SNOMED CT query builder, `index.html` ~5849-6300 |
| English to SQL | `POST /api/analytics/custom/generate`, `/custom/run`, `/custom/chat`, `checkQuery` (mode rules), `askModel`, `getConfig` (OpenRouter key and model saved in AI settings; key stays on the server) | `analytics.js` ~376-510; `evidence.js` ~40-160 |
| Safe SQL | `NOT_ALLOWED_TABLES`, `sqlGuard.checkCriteria`, read-only `readPool` transaction | `analytics.js` ~63, `security.js` ~17 |
| Query views | `p, dx, ob, rx, pr, en, al, im`, each with `patient_id`; date columns: dx `onset_date`, rx `prescribed_date`, ob `effective_date`, pr `performed_date`, en `start_date`, im `occurrence_date`, al none | `analytics.js` scoped views; old `patterns.js` `DOMAINS` |
| Result view, drilldown | `runOne`, `drilldownSql`, `DD_CAP`, `renderPaginatedResults`, patient explorer link | `analytics.js`; `index.html` ~4775 |

### Gaps found while reading the code (each has a task)

1. **Custom queries refuse V3 and V5.** `CUSTOM_MODES = ['v1','v2','v4']`; `customBadMode` says "not available yet" for V3 and V5. The builder must support all five modes, so the custom run path has to learn the enrichment join (task P3).
2. **Dictionary is per-domain, per-scope, and goes stale.** It needs a loaded SNOMED hierarchy and is keyed to a scope. The tab must show built time, scope and "stale" when the cohort or population changed (task P2).
3. **LOINC, RxNorm, ICD-10, CVX have no hierarchy.** `snomed_dictionary` rolls each non-SNOMED code up to itself only. Blocks for those systems use exact match (or an explicit code list), not "descendants" (task P5 notes this in each block).
4. **Insurance and cost data may not exist in the schema.** The views list no Coverage, Claim or Encounter-cost table. Task P4a checks this first. If absent, insurance blocks are marked "needs data" and a separate import task is added instead of faking numbers.

---

## 3. Design

### 3.1 New files (names are suggestions)

| File | Role |
|---|---|
| `pattern-blocks.js` | Block catalog (pure data, no DB). Each block: id, label, FHIR element, domain view, terminology system, default codes, parameters, modes it supports, "needs data" flag |
| `pattern-query.js` | Query model validator and **compiler** (blocks + logic to one parameterized SQL). Pure functions plus `--selftest` |
| `pattern-builder.js` | Express routes under `/api/pbuilder/*` (cohort info, dictionary status, catalog, compile, run, English to query) |
| `pattern-builder-ui.js` | The tab UI that fills `#tab11` |
| `pattern-builder-check.js` | DB-backed check (PGlite) like `disease-sql-check.js` |

Route prefix `/api/pbuilder` avoids clashing with any leftover `/api/patterns` code during the migration.

### 3.2 Query model (JSON, the single source of truth)

The UI edits it, the LLM produces it, the compiler reads it. The LLM never writes SQL for this tab (see 3.4).

```json
{
  "version": 1,
  "mode": "v3",
  "enrich": ["dx", "ob"],
  "cohortId": 12,
  "root": {
    "op": "and",
    "children": [
      { "block": "condition", "system": "snomed", "codes": ["44054006"], "match": "descendants" },
      { "op": "not", "children": [
        { "block": "drug", "system": "rxnorm", "codes": ["6809"], "match": "exact" }
      ]},
      { "block": "lab", "system": "loinc", "codes": ["4548-4"], "value": { "op": "gte", "v": 8.0, "unit": "%" }, "pick": "last" },
      { "block": "utilization", "metric": "admissions", "count": { "op": "gte", "v": 2 }, "window_days": 365 }
    ]
  },
  "output": "patients"
}
```

- **Logic nodes**: `and`, `or`, `not` (children are logic nodes or blocks). Depth limit and node limit (for example 6 and 40) enforced by the validator.
- **Comparisons**: `lt lte gt gte eq ne between` on lab values, counts, days, age. `between` takes `[lo, hi]`.
- **Time relations**: `within_days`, `before`, `after`, `same_encounter`, with an anchor (another block's date, or index date). Domains without a date (allergies) cannot be used in time relations (validator rejects).
- **Output**: `patients` (count and list of patient ids, drill-down to the patient explorer), later `by_year` or `by_group` if wanted.

### 3.3 Compiler rules

- Every block compiles to a `patient_id` set: `SELECT DISTINCT patient_id FROM <view> WHERE ...`. `and` is `INTERSECT`, `or` is `UNION`, `not` is `EXCEPT` against the cohort patient set (`p`).
- All values are bound parameters. Codes go through a parameter array, never string concatenation.
- `match: "descendants"` expands through `snomed_isa` (reuse `POST /api/snomed/expand` logic) before compiling; the expansion list is shown to the person.
- Mode V1 compiles to text matching on display strings (the same approach as the existing V1 analytics); V2/V3 ignore dates; V4/V5 allow time relations. The validator rejects a time relation in V1/V2/V3 with a plain message, and the UI greys those controls out by mode.
- V3/V5 use the same enrichment CTEs as `resolveScope` (not a second implementation).
- Output goes through the read-only pool with a statement timeout and row cap, like `custom/run`.
- Small counts are hidden below the app's minimum cell size: import `MIN_CELL_FLOOR` from `pathways.js` (env `PATHWAY_MIN_CELL`, default 5). Do not add a second constant.

### 3.4 English to query (LLM)

- The model gets: the block catalog (ids, parameters, allowed systems), the query-model JSON schema, the selected mode, and **dictionary search results for the terms in the question** (code, display only). It never gets patient rows.
- The model returns **query-model JSON**, not SQL. The server validates it with the same validator, then compiles it. A bad answer gets one automatic repair attempt (same pattern as `custom/generate`), then a plain error.
- Codes the model suggests are checked against `snomed_dictionary` (or the terminology files). Unknown codes are dropped and reported ("these terms had no match: ...").
- The result fills the builder so the person can edit before **Run**. Nothing runs automatically.
- A second, optional button "Generate SQL directly" can reuse the existing `custom/generate` for power users, but it is not the main path.
- Audit: add an audit-log action for the model call (question length only, no text) and for each run.

### 3.5 Safety and review

- Read-only pool only. `NOT_ALLOWED_TABLES` still applies. No raw model text reaches SQL.
- Descriptive and unadjusted, same footer as other tabs: "patterns in the tables, not causes or treatment advice".
- Saved queries (task P11) store the model JSON, mode, enrich list and cohort id, plus the cohort's `criteria_sql` hash so a run notes if the cohort changed.

---

## 4. Tasks

Legend: `[ ]` open, `[x]` done. Each task lists **Files**, **Do**, **Done when**, **Test**.

### Phase 0: Clear the old Patterns tab

**Important:** the old Patterns code is wired into more than the tab. Do this in two steps so nothing breaks, and do **not** drop the database tables without the owner's OK (see section 9).

- [x] **P0a. Inventory and rescue (no deletions)**
  - Files: read only.
  - Do:
    1. `grep -rn -i "patterns\b\|pattern-ai\|patterns-ui\|patterns:review\|wordCase\|pattern_runs\|pattern_history" --include=*.js --include=*.html --include=*.md --include=*.json .` and save the list in the PROGRESS LOG.
    2. Known footprint: `patterns.js`, `patterns-ui.js`, `pattern-ai.js`, `patterns-sql-check.js`, `e2e-patterns.js`, `vibe-rounds-project-patterns-approach.html`; wiring in `analytics.js` ~3498 (`require('./patterns')(...)` with `wordCase`), `server.js` ~1499-1500 and ~1523 (`pattern-ai`, `/patterns-ui.js`), `index.html` (tab button ~1491, panel `#tab11` ~3863, `<script src="/patterns-ui.js">` ~11733); `security.js` (role `reviewer` and permission `patterns:review` ~195-207, audit rows ~702-715, selftest lines ~493-496 and ~998-1002); `package.json` scripts (`test` chain has `node patterns.js --selftest && node pattern-ai.js --selftest`; `e2e:patterns`); docs: `README.md`, `ARCHITECTURE.md`, `about.html`.
    3. Rescue before deleting: checked, nothing to copy (min cell is in `pathways.js`, the read-only runner is in `analytics.js`).
    4. Check that nothing else imports the old files (Research tab, cohort specs, spec-check, market files). The first search suggests only `security.js` references them.
  - Done when: a written list of every file and line to change is in the log, plus the rescued constants.
  - Test: none (read only).

- [ ] **P0b. Remove the old Patterns code**
  - Do:
    1. Delete `patterns.js`, `patterns-ui.js`, `pattern-ai.js`, `patterns-sql-check.js`, `e2e-patterns.js`. Decide on `vibe-rounds-project-patterns-approach.html` (keep as history or delete, see section 9).
    2. Remove the `require('./patterns')` wiring from `analytics.js` and the `pattern-ai` and `/patterns-ui.js` lines from `server.js`.
    3. `security.js`: remove the `/api/patterns` permission and audit rows and the matching selftest asserts. Keep the `reviewer` role unless the owner wants it removed (it is also fine to keep `patterns:review` for later use; decide and log).
    4. `package.json`: remove `node patterns.js --selftest && node pattern-ai.js --selftest` from `test` and delete the `e2e:patterns` script.
    5. `index.html`: keep the tab button and an empty `#tab11` panel; remove the `patterns-ui.js` script tag. Put a one-line placeholder "Pattern Builder (coming)" in the panel.
    6. Docs: remove or reword mentions in `README.md`, `ARCHITECTURE.md`, `about.html`.
    6b. Tests and readonly files: edit `emr-readonly.test.js` (remove the `/api/patterns` fetch at line 99 and the `closed(['pattern_runs'])` line 100, or create the table in the test setup if you want to keep checking the lock); leave `readonly-lock.js` and `db-readonly.sql` unchanged (they only mention `pattern_runs` as a sensitive table). Also update the line in `DISEASE_MODULE_PLAN_AND_TRACKER.md` ~61 and ~161 only if you want it to stop pointing at the deleted `patterns-sql-check.js` (`disease-sql-check.js` already contains the harness copy).
    7. Add `drop-pattern-tables.sql` (`DROP TABLE IF EXISTS pattern_runs, pattern_history, patterns;`) as a **separate file, not run automatically**, the same way `drop-disease-tables.sql` exists.
  - Done when: `npm test` passes, the app starts, every tab opens with no console errors, `#tab11` shows only the placeholder, and a repo-wide grep for the old names returns nothing (except `drop-pattern-tables.sql` and the log).
  - Test: `npm test`; start the app and click every tab.

### Phase 1: Shell, cohort, mode, dictionary

- [ ] **P1. Tab shell and "Selected cohort"**
  - Files: new `pattern-builder-ui.js`, `pattern-builder.js`; `server.js` (serve the script and register routes); `index.html` (script tag).
  - Do: `GET /api/pbuilder/context` returns the active cohort (id, name, population scope, patient count, last updated) using the same lookup as `resolveScope`. The tab shows a bar like `#activeCohortBar`: cohort name, patient count, population, and a **Refresh** button (re-reads the active cohort, like `peReload`). If there is no active cohort, say so and link to the Cohorts section of the Analytics tab. Re-check on tab focus so it never shows a stale cohort.
  - Done when: switching the active cohort on the Analytics tab and coming back shows the new cohort here.
  - Test: `node pattern-builder.js --selftest` (context shape, no cohort case).

- [ ] **P2. Build / refresh dictionary**
  - Files: `pattern-builder.js`, `pattern-builder-ui.js`.
  - Do: panel "Dictionary" with: status (calls the existing `GET /api/snomed/status`), a domain checklist (Conditions, Medications, Labs, Procedures, Allergies, Immunizations), **Build / Refresh** (calls the existing `POST /api/snomed/dictionary/build` with the active cohort's scope), and per-domain "built at", concept count, "in data" count, and a **stale** flag when `snomed_dictionary_meta.scope_key` differs from the current scope or `built_at` is older than the cohort's `updated_at`. If no hierarchy is loaded, show the "Load demo hierarchy" shortcut (existing `format: 'demo'` call) or a link to the SNOMED builder. Build in the background with a progress message.
  - Done when: refreshing after changing the cohort clears the stale flag; building with no hierarchy gives a clear message, not a 500.
  - Test: add dictionary-status cases to `pattern-builder-check.js`.

- [ ] **P3. Mode V1 to V5 with the Analytics enrichment (and fix custom V3/V5)**
  - Files: `analytics.js` (custom run path), `pattern-builder.js`, `pattern-builder-ui.js`.
  - Do:
    1. UI: five radio buttons (same labels and tooltips as the Analytics tab) and, for V3/V5, the same "Enrich" domain checkboxes (`dx rx ob pr al im`, default `dx`). Read the saved choice from the same place the Analytics tab does, so the two tabs agree; do not add a new enrichment setting.
    2. Backend: let the pattern run call `resolveScope({ cohortId, enrich })` for V3/V5 and use its enriched CTEs. Extend `CUSTOM_MODES` (or give the builder its own run function) so V3/V5 are accepted; keep `/custom/*` behaviour identical for existing callers and add `analytics.js --selftest` cases.
    3. Show "N of M uncoded records recovered by enrichment" as a hint when V3/V5 is selected (reuse the coverage endpoint; no new enrichment logic).
  - Done when: the same simple query (one condition) returns the V3 count >= V2 count on a population with approved enrichment rows, and V3 equals V2 when none are approved.
  - Test: `node analytics.js --selftest`; a check in `pattern-builder-check.js` with planted text-only records.

### Phase 2: Blocks

- [ ] **P4a. Data discovery for hospital and insurance measures**
  - Files: read only, then update this file.
  - Do: list which of these exist in the imported FHIR tables and views: Encounter (class, period, status, `reasonCode`, `hospitalization.dischargeDisposition`, `serviceType`), Coverage, Claim / ExplanationOfBenefit, Location / Organization, Procedure dates. For each planned measure in P4b write: "available", "derivable", or "needs data". Update the table in P4b.
  - Done when: P4b table has no "unknown" entries.
  - Test: none.

- [ ] **P4b. Block catalog (`pattern-blocks.js`)**
  - Do: pure data and validators, no DB. Blocks (first cut; trim after P4a):

| Group | Block | FHIR element | View | Terminology | Params |
|---|---|---|---|---|---|
| Disease | Condition | Condition | `dx` | SNOMED CT, ICD-10 | codes, match exact or descendants, onset window |
| Labs | Lab result | Observation | `ob` | LOINC | codes, value op and number, unit, pick first / last / any, abnormal flag |
| Drugs | Medication | MedicationRequest | `rx` | RxNorm, ATC | codes, class, exact or descendants, days supply later |
| Procedures | Procedure | Procedure | `pr` | SNOMED CT (CPT/ICD-10-PCS if present) | codes, window |
| Safety | Allergy | AllergyIntolerance | `al` | RxNorm, SNOMED CT | substance codes |
| Prevention | Immunization | Immunization | `im` | CVX | codes |
| Demographic | Age, sex | Patient | `p` | none | age op, sex |
| Utilization | Admissions, ED visits, outpatient visits (count in a window) | Encounter | `en` | encounter class | class, count op, window days |
| Hospital | Length of stay, ICU stay | Encounter | `en` | encounter class | days op |
| Hospital | **Readmission within N days** (30 default) | Encounter | `en` | encounter class | days N, index admission filter |
| Hospital | Discharge disposition | Encounter | `en` | HL7 code | codes |
| Insurance | Payer or coverage type | Coverage | needs P4a | HL7 payer codes | codes |
| Insurance | Claim amount, cost band | Claim / EOB | needs P4a | none | amount op |
| Outcome | Death, or last-seen gap | Patient / Encounter | `p` / `en` | none | window |

  - Each block entry: `id`, `label`, `group`, `fhir`, `view`, `systems[]`, `hierarchy` (yes only for SNOMED), `modes[]`, `needs` (data availability), `params[]` (name, type, range). The UI and the LLM prompt both read from this one file.
  - Done when: catalog validates itself (every block has a view in the allowed list, every param has bounds).
  - Test: `node pattern-blocks.js --selftest`.

- [ ] **P5. Block picker UI with terminology codes**
  - Do: grouped palette on the left (Disease, Labs, Drugs, Procedures, Hospital and utilization, Insurance, Demographic). Clicking a block adds it to the canvas. A block's code field is a **typeahead over the built dictionary** (`GET /api/snomed/search` or a new `/api/pbuilder/codes?domain=&q=`) showing code, display and patient count in the cohort. Chips show `system|code|display`. SNOMED blocks get an exact / descendants toggle with "expands to N codes" and a link to see them. Non-SNOMED systems show "exact only". Blocks whose data is missing show "needs data" and cannot be added. If the dictionary for that domain is not built, show "Build dictionary first" with a button.
  - Done when: a condition, a lab with a value, a drug and a utilization block can all be added and show their codes.
  - Test: `pattern-builder-check.js` for the code search route (counts match the dictionary).

### Phase 3: Logic and query

- [ ] **P6. Logic blocks and the query model**
  - Files: `pattern-query.js` (validator, normalizer), UI canvas.
  - Do: implement the model in 3.2: AND, OR, NOT groups (drag blocks into groups, or a nested indented list on small screens), comparison editors per block, count (at least N), time relation block (within N days of, before, after) with anchor picker. Enforce depth and node limits and the mode rules (no time relation in V1/V2/V3; no date-less domain in a time relation). Undo / clear.
  - Done when: invalid trees are rejected with a message that names the node; the validator selftest covers each rule.
  - Test: `node pattern-query.js --selftest`.

- [ ] **P7. Create query (compile and show SQL)**
  - Do: `POST /api/pbuilder/compile { model }` returns `{ sql, params (display only), explain }`. `explain` is a plain English paragraph generated from the model by fixed templates (no LLM), for example "Patients with type 2 diabetes (SNOMED 44054006 and its 38 descendants) who have no metformin fill and whose last HbA1c is at least 8.0%". The tab has a **Create query** button; the SQL is shown read-only in a collapsible box with a copy button. Add a **Plan check** (reuse the Readiness idea): warn when a chosen domain has few coded records in this mode.
  - Done when: the compiled SQL for each block type runs on PGlite and returns the planted patients.
  - Test: `pattern-query.js --selftest` (golden SQL strings) and `pattern-builder-check.js` (planted patients: A has dx and drug, B has dx only, C has neither).

- [ ] **P8. Run**
  - Do: `POST /api/pbuilder/run { model }` compiles, runs on the read-only pool restricted to the active cohort (`resolveScope`), with timeout and row cap, small-cell hiding, and returns: total patients, percent of cohort, a table of patient ids (paged), per-block counts (how many patients each block alone matched, so the person sees where patients drop out, a simple funnel), and the SQL used. Link each patient id to the patient explorer (existing). Show elapsed time and which mode and enrich domains were used. Re-check the active cohort at run time and refuse with a clear message if it changed since the query was created.
  - Done when: AND, OR and NOT results match hand-computed sets on the planted data; V3/V5 results change as expected when an enrichment row is approved.
  - Test: `pattern-builder-check.js`; add `npm run check:pbuilder`.

### Phase 4: English to query

- [ ] **P9. English to query model (LLM)**
  - Files: `pattern-builder.js`, `pattern-query.js` (schema), maybe a small `pattern-llm.js`.
  - Do: `POST /api/pbuilder/ask { question, mode, enrich }`:
    1. Clean the question (length and character limits, same helper as `cleanQuestion`).
    2. Look up candidate codes for terms in the question in the built dictionary (server side), and pass **only** code and display to the model.
    3. Call `askModel` with `getConfig` (key never leaves the server) with a prompt containing the block catalog, the query-model schema, the mode rules, and the candidate codes. Ask for JSON only.
    4. Parse, validate with the P6 validator, drop unknown codes and report them, one repair attempt on failure.
    5. Return `{ model, notes: ["Used SNOMED 44054006 for 'type 2 diabetes'", ...], unmatched: [...], explain }`. The UI loads it into the builder and does **not** run it.
  - Done when: with a mocked model reply, the route returns a valid model, and rejects replies with unknown block ids, unsafe fields, or too many nodes; with no key saved it gives the same "save a key in AI settings" message as the other tabs.
  - Test: `node pattern-builder.js --selftest` (mock `fetchImpl`, as `analytics.js` does).

- [ ] **P10. English box in the tab**
  - Do: text box "Describe the patients you want" with example chips (for example "Diabetic patients with HbA1c over 8 who were readmitted within 30 days", "Heart failure on an ACE inhibitor but no beta blocker"), button **Build from English**, a notes panel showing which codes were chosen and which terms were not matched, and an editable result on the canvas. Optional secondary button "Show SQL the model would write" is out of scope unless asked.
  - Done when: an English sentence produces blocks the person can change, then Run works.
  - Test: UI smoke through `pattern-builder-check.js` HTML hooks, plus manual.

### Phase 5: Polish

- [ ] **P11. Save, load and export queries**
  - Do: new table `pattern_queries` (id, name, model JSON, mode, enrich, cohort id, created by, created at) created lazily (`CREATE TABLE IF NOT EXISTS`), routes to list, save, load, delete; export and import as JSON (re-validated on import). Show "cohort changed since saved" on load.
  - Test: `pattern-builder-check.js`.

- [ ] **P12. Compare modes**
  - Do: "Run in V2 and V3" or "V4 and V5" buttons that show the two counts side by side and the difference ("enrichment added N patients"), like the compare buttons on the Analytics tab.
  - Test: planted enrichment rows.

- [ ] **P13. Security, audit, limits**
  - Do: audit actions `pbuilder.compile`, `pbuilder.run`, `pbuilder.ask` in `security.js` (details: counts and ids only, never the question text or patient rows); permissions as `app:access`; body size limits in `http-limits.js` for `/api/pbuilder/ask`; confirm the read-only lock still applies. Add selftest rows to `security.js`.
  - Test: `node security.js --selftest`.

- [ ] **P14. Docs and cleanup**
  - Do: README section "Pattern Builder", ARCHITECTURE and about page text, CHANGES entry, add `npm run check:pbuilder` and the new selftests to the `test` script, update this tracker's snapshot.
  - Test: `npm test`.

---

## 5. Order and dependencies

```
P0a -> P0b -> P1 -> P2 -> P3 -> P4a -> P4b -> P5 -> P6 -> P7 -> P8 -> P9 -> P10 -> P11 .. P14
```

P3 (V3/V5 in custom runs) must land before P8. P4a must land before the insurance blocks in P4b are marked buildable. P9 needs P4b and P6 (it produces their model).

## 6. Test plan summary

| Layer | How |
|---|---|
| Pure logic | `node pattern-blocks.js --selftest`, `node pattern-query.js --selftest` (no DB) |
| Routes with mocks | `node pattern-builder.js --selftest` (mock pool, mock model) |
| SQL on real engine | `pattern-builder-check.js` on PGlite with planted patients (same approach as `disease-sql-check.js`; may need `npm install --no-save @electric-sql/pglite`) |
| Whole app | `npm test`, then click through every tab |

## 7. Out of scope for this rebuild

Statistical models, survival curves, review and certainty workflow from the old tab, importing old patterns, free-form SQL authoring in this tab.

## 8. Risks

- Hierarchies exist only for SNOMED CT; LOINC, RxNorm, ICD-10 and CVX are exact-match unless a hierarchy loader is added later.
- Insurance and cost may not be in the data at all (P4a decides).
- LLM output quality depends on the model saved in AI settings; that is why the model returns checked JSON, not SQL.
- Old Patterns tables hold data; dropping them is a separate, confirmed step.

## 9. Open questions for the owner

1. Drop the old `patterns`, `pattern_history`, `pattern_runs` tables, or keep the data and only remove the code? (P0b creates the drop script but does not run it.)
2. Keep `vibe-rounds-project-patterns-approach.html` as a design history document, or delete it?
3. Keep the `reviewer` role / `patterns:review` permission for the new tab's saved queries, or remove it?
4. Should the English box be able to query on **all** modes, or default to the mode selected in the tab? (Plan: the tab's mode wins.)
5. Is there Coverage / Claim data in your FHIR feed? If yes, share a sample resource shape so P4a can map it.

---

## 10. P0a inventory (old Patterns footprint, 2026-12-13)

**Delete in P0b (whole files):** `patterns.js` (2777 lines), `patterns-ui.js` (705), `pattern-ai.js` (763), `patterns-sql-check.js` (165), `e2e-patterns.js` (118). Optional: `vibe-rounds-project-patterns-approach.html` (owner decides).

**Edit in P0b:**

| File | Lines | What |
|---|---|---|
| `analytics.js` | 3498 | remove `require('./patterns')(app, pool, { ... wordCase: require('./pattern-ai').makeWordCase(pool) })` |
| `server.js` | 1499-1500, 1519, 1523 | remove the `pattern-ai` require with its comment, and the `/patterns-ui.js` route with its comment |
| `index.html` | 11733 | remove `<script src="/patterns-ui.js">`; keep tab button (1491) and `#tab11` (3863), put a placeholder in the panel |
| `security.js` | 195-197, 207, 493-496, 702-715, 998-1005, 1046-1047, 1069-1070, 1114, 1126 | role `reviewer` text, the `patterns:review` rule, the audit rows for `/api/patterns/*`, and the selftest asserts and mock routes that use them (decision on keeping the `reviewer` role: section 9 question 3) |
| `package.json` | 8 (`test`), 10 | remove `node patterns.js --selftest && node pattern-ai.js --selftest` from `test`; delete `e2e:patterns` |
| `emr-readonly.test.js` | 99-100 | remove the `/api/patterns` fetch and the `pattern_runs` check, or create the table in setup |
| `README.md` | 19-23, 37, 351-352, 370 and the Patterns section around them | remove rows and section text |
| `ARCHITECTURE.md` | 18, 63, 88-91 | remove rows |
| `DISEASE_MODULE_PLAN_AND_TRACKER.md` | ~61, ~161 | optional: mention only |

**Leave unchanged:** `readonly-lock.js` and `db-readonly.sql` (`pattern_runs` stays in the sensitive-table lists), `about.html` (no live reference found by this grep; re-check wording "pattern" in P14).

**Database objects:** tables `patterns`, `pattern_history`, `pattern_runs` (created lazily by `patterns.js`, lines ~386-417). Not dropped by P0b; `drop-pattern-tables.sql` is added for the owner to run.
