# Patterns Tab Rebuild: Plan and Tracker

Repo: https://github.com/avi33tbtt/VibeRounds-Clinical-Analytics-App

Prototype. Synthetic or de-identified data only. Not for clinical use. Same rule as the other trackers: every code list and threshold shipped in a block is a DEMO value until a named clinician reviews it.

How to use this file: do one task per session, in order. At the end of each task, tick the box, add one line to the PROGRESS LOG, update the SNAPSHOT, run the test named in the task, commit with the task id in the message (`P3: ...`).

---

## PROGRESS SNAPSHOT (update at the end of every task)

- Last task delivered: P0a (2026-12-13), read only
- Next task: P0b
- Base commit when planning started: f3b7104
- Plan revised 2026-12-13 (2nd revision, owner answers): real terminology files loader (P2d), same online test servers with on/off (P2b), optional extras P5d and P5e are now wanted, insurance and claims data end to end (tasks I0 to I6: schema and import, synthetic generator, views, analytics, tests), insurance blocks in Patterns, Pattern to Cohort (P7b, P8b)
- Open questions for the owner: see section 9

## PROGRESS LOG (newest first, one line per delivered task)

- 2026-12-13 PLAN REVISED 2 (no code), owner answers: (1) real files wanted, (2) LOINC grouping and cross-walk wanted, (3) use the same online test servers as the query builder, keep the on/off switch. Findings that shaped the plan: there is NO insurance or cost support anywhere (no Coverage or claim table, the synthetic generator makes none, `index.html` ~1994 says "Cost / Financial is not supported ... the schema holds no charge, claim or payment fields"); utilization and readmission analytics exist (`high_utilizers`, `readmission_drivers`, `encounter_utilization`) but nothing by payer or cost; a cohort is a WHERE expression on the `fhir_*` tables only (`TABLE_REF` in `analytics.js`, `knowledge.js`, `cohort-specs-routes.js`; max 20000 characters; `POST /api/cohorts` makes the new cohort active); `/api/codedict/load` is not in `IMPORT_ROUTES` (`http-limits.js`) so a browser upload is capped at 6mb, and `path` accepts any server path (no folder restriction).
- 2026-12-13 PLAN REVISED (no code): the owner asked that the Patterns page be as good as the SNOMED query builder (Analytics tab) for SNOMED, RxNorm, LOINC, ICD-10, with hierarchy and the online test servers. Reading `knowledge.js` and `index.html` ~5849-6560 showed the builder is already multi-system (hierarchy per system, online servers, loadable real dictionaries, status and value filters). Earlier plan text that said "LOINC, RxNorm, ICD-10 and CVX have no hierarchy, exact only" was wrong and is corrected. The builder's picker is inline in `index.html`, so a shared component is extracted first (P5a) and both the old modal and the new page use it.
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
8. **Create a cohort from the result**: one button turns the query into a cohort (criteria on the `fhir_*` tables, bound to the same population) that the Analytics tab, Dashboard and every other tab can use.
9. Insurance and cost are part of the app: synthetic data for them, import of real Coverage and ExplanationOfBenefit resources, analytics on the Analytics tab, and blocks in the builder (Phase I).

---

## 2. What already exists (reuse, do not rebuild)

| Need | Already in the repo | Where |
|---|---|---|
| Selected (active) cohort | `cohorts` table, `is_active`, `population_scope`; bar `#activeCohortBar`; resolved by `resolveScope` (cohort wins over batch dropdown) | `index.html` ~2259, ~7050; `analytics.js` ~3102 |
| Modes V1 to V5, enrichment | `MODES`, `ENRICHED = {v3,v5}`, `DEFAULT_ENRICH`, `normalizeEnrich`, `ENRICH_READY = dx rx ob pr al im`; `resolveScope` joins approved `code_enrichment` rows. UI: `#anEnrichBox`, `.anEnrichDom` checkboxes | `analytics.js` ~14-25, ~2418-2440, ~3139-3191; `index.html` ~2935-2962 |
| Dictionary build (see also section 2A) | `POST /api/snomed/dictionary/build { domains, ...scope }`, `GET /api/snomed/status`, `GET /api/snomed/search`, `POST /api/snomed/expand` (descendants via `snomed_isa`), `POST /api/snomed/query/build`; tables `snomed_dictionary`, `snomed_dictionary_meta` (has `scope_key`, `built_at`, `hier_version`), `snomed_isa`, `snomed_concept`. Needs a hierarchy loaded first (`/api/snomed/hierarchy/load`). Domains: `dx pr ob rx al im` | `knowledge.js` ~383, ~743-902, ~1084-1090; UI in the SNOMED CT query builder, `index.html` ~5849-6300 |
| English to SQL | `POST /api/analytics/custom/generate`, `/custom/run`, `/custom/chat`, `checkQuery` (mode rules), `askModel`, `getConfig` (OpenRouter key and model saved in AI settings; key stays on the server) | `analytics.js` ~376-510; `evidence.js` ~40-160 |
| Safe SQL | `NOT_ALLOWED_TABLES`, `sqlGuard.checkCriteria`, read-only `readPool` transaction | `analytics.js` ~63, `security.js` ~17 |
| Query views | `p, dx, ob, rx, pr, en, al, im`, each with `patient_id`; date columns: dx `onset_date`, rx `prescribed_date`, ob `effective_date`, pr `performed_date`, en `start_date`, im `occurrence_date`, al none | `analytics.js` scoped views; old `patterns.js` `DOMAINS` |
| Result view, drilldown | `runOne`, `drilldownSql`, `DD_CAP`, `renderPaginatedResults`, patient explorer link | `analytics.js`; `index.html` ~4775 |

### Gaps found while reading the code (each has a task)

1. **Custom queries refuse V3 and V5.** `CUSTOM_MODES = ['v1','v2','v4']`; `customBadMode` says "not available yet" for V3 and V5. The builder must support all five modes, so the custom run path has to learn the enrichment join (task P3).
2. **Dictionary is per-domain, per-scope, and goes stale.** It needs a loaded SNOMED hierarchy for descendants and is keyed to a scope. The tab must show built time, scope and "stale" when the cohort or population changed (task P2).
3. **Hierarchy depends on what has been loaded, per system** (corrected after reading the code; see 2A). SNOMED CT: demo, CSV or RF2. ICD-10: derived from the code shape when the ICD-10-CM order file is loaded. RxNorm: from RXNREL (RN and RB links). LOINC and CVX: names only, no links, so exact match. The tab must show, per system, whether a hierarchy is loaded, and degrade to exact with a visible warning (the SNOMED builder already does this per rule). Task P2b.
3b. **The dictionary only lists codes found in source records.** `expand()` filters on `in_data`, and approved enrichment codes (V3 / V5) are not source records, so descendants could miss enriched codes. Task P2c decides and fixes this before V3 / V5 results can be trusted.
4. **Insurance and cost data do not exist anywhere in the app (confirmed).** No Coverage or claim table, no import mapping, no synthetic data, no analytic. The capabilities text says so. Phase I (I0 to I6) adds all of it; insurance blocks in the builder come after Phase I.
5. **Cohorts accept only a WHERE on the `fhir_*` tables.** The builder's views (`dx`, `ob`, ...) and the enrichment join cannot be used inside a cohort. Tasks P7b and P8b add a second compile target for this.
6. **Large real terminology files cannot be loaded from the browser and the server path is unrestricted.** Task P2d.

### 2A. The terminology stack the Patterns page must match (what the SNOMED builder does today)

| Capability | How it works today | Where |
|---|---|---|
| Systems | `SNOMED CT, ICD-10, LOINC, RxNorm, CVX, Other`; domain to system hints: dx (SNOMED, ICD-10), pr (SNOMED), rx (RxNorm), al (SNOMED), ob (LOINC), im (CVX); user ticks which systems to search, saved in the browser (`vr.sq.codeSystems`, default SNOMED, LOINC, RxNorm on) | `index.html` `SYS_UI`, `HINT`; `knowledge.js` `SYS_LABEL`, `DICT_DOMAINS` |
| Match types | exact, descendants, ancestors | `index.html` `MODES`; `knowledge.js` `expand()` using the view `code_edges` (SNOMED `snomed_isa` union `code_dict_isa`) |
| Hierarchy per system | SNOMED: load demo / CSV / RF2 relationships (is-a `116680003`) and RF2 descriptions. Others: `code_dict_isa`. `hierSystems()` lists the systems that have links; a rule on a system without links is matched exactly and a warning says so | `knowledge.js` `loadHierarchy`, `loadCodeDict`, `hierSystems` |
| Real code dictionaries | `POST /api/codedict/load` formats: `csv` (code,name[,parent]), `icd10cm-order` (ICD-10-CM order file; parents derived from code shape), `loinc-csv` (Loinc.csv, long common name), `rxnorm-rrf` (RXNCONSO names), `rxnorm-rel` (RXNREL links, after names). Replace or add. Names feed the picker only for the code types they belong to (drug names never suggest into diagnoses) | `knowledge.js` `DICT_FORMATS`, `parseDictRow` |
| Online test servers (optional, off by default, setting `vr.sq.online`) | Called by the **server**, not the browser, 4 second timeout, 10 minute cache (300 entries): SNOMED CT via HL7 terminology server `tx.fhir.org/r4` (ValueSet `$expand`), ICD-10-CM and LOINC via NLM Clinical Tables, RxNorm via NLM RxNav. URLs can be changed with env `VR_FHIR_TX_URL`, `VR_NLM_CLINICAL_TABLES_URL`, `VR_RXNAV_URL` (private mirror or air-gapped network). `GET /api/snomed/online/test` probes all four and shows ok, count, ms or the error. Online hits are marked `fromOnline`, appear after local hits, and have 0 patients | `knowledge.js` `ONLINE`, `fetchOnline`, `search(online=1)` |
| Picker results | search by name or code, local first (codes in the data ranked by patients with roll-up for SNOMED), then dictionary names, then online; each concept carries `patients`, `patientsRollup`, `inData`, `sys`, `hierarchy` | `knowledge.js` `search()` |
| Rules | include or exclude, AND / OR between rules, up to three levels of parentheses and NOT around a group, status "active only" for dx, rx, al, value filter for labs (operator, number, **unit required**, warns about results in other units and that NOT with a value also keeps patients who never had the test) | `buildQuery`, `parseValueFilter`, `STATUS` |
| Safety | warns when a rule matches no code in the data, when a code text also appears under another system, when a dictionary is missing or stale (`assertDictScope`) | `buildQuery`, `assertDictScope` |
| Output | per-rule counts, patient count, criteria SQL for "Create Custom Cohort", full SQL | `buildQuery` |

**Rule for this project:** the Patterns page reuses these routes and this code. It does not get its own terminology tables, its own search, or its own hierarchy loader. Where something must change (see P2b, P2c, P5a), change it in `knowledge.js` so the Analytics modal benefits too.

**Parity checklist** (P5 is not done until every line is true on the Patterns page): systems toggles with the same defaults; exact, descendants and ancestors; hierarchy status per system with a plain "exact only, no hierarchy loaded" note; expansion preview with "adds N codes found in your data"; active-only status for dx, rx, al; lab value filter with unit and the other-unit warning; code dictionary names in the picker; online suggestions toggle with Test connection and the privacy note; the same warnings (no match in data, code under another system, missing or stale dictionary); per-rule patient counts.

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
      { "block": "condition", "codes": [{ "sys": "snomed", "code": "44054006" }], "match": "descendants", "status": "active" },
      { "op": "not", "children": [
        { "block": "drug", "codes": [{ "sys": "rxnorm", "code": "6809" }], "match": "descendants" }
      ]},
      { "block": "lab", "codes": [{ "sys": "loinc", "code": "4548-4" }], "value": { "op": "gte", "value": 8.0, "unit": "%" }, "pick": "last" },
      { "block": "utilization", "metric": "admissions", "count": { "op": "gte", "v": 2 }, "window_days": 365 }
    ]
  },
  "output": "patients"
}
```

- **Codes are always `{sys, code}` pairs** (the same shape the SNOMED builder sends), never bare strings, so a code text that exists under two systems cannot be confused. `match` is `exact`, `descendants` or `ancestors`. `status` is `any` or `active` (dx, rx, al only). A lab `value` always has a unit.
- **Logic nodes**: `and`, `or`, `not` (children are logic nodes or blocks). Depth limit and node limit (for example 6 and 40) enforced by the validator.
- **Comparisons**: `lt lte gt gte eq ne between` on lab values, counts, days, age. `between` takes `[lo, hi]`.
- **Time relations**: `within_days`, `before`, `after`, `same_encounter`, with an anchor (another block's date, or index date). Domains without a date (allergies) cannot be used in time relations (validator rejects).
- **Output**: `patients` (count and list of patient ids, drill-down to the patient explorer), later `by_year` or `by_group` if wanted.

### 3.3 Compiler rules

- Every block compiles to a `patient_id` set: `SELECT DISTINCT patient_id FROM <view> WHERE ...`. `and` is `INTERSECT`, `or` is `UNION`, `not` is `EXCEPT` against the cohort patient set (`p`).
- All values are bound parameters. Codes go through a parameter array, never string concatenation.
- `match: descendants` or `ancestors` expands through `code_edges` for **every system that has links loaded** (reuse `expand()` from `knowledge.js`, exported for this; do not copy it). A system without links is matched exactly and the result carries the same warning text the builder uses. The expansion list is shown to the person. Whether the expansion is limited to codes in source records is decided in P2c (V3 / V5 need enrichment codes).
- Mode V1 compiles to text matching on display strings (the same approach as the existing V1 analytics); V2/V3 ignore dates; V4/V5 allow time relations. The validator rejects a time relation in V1/V2/V3 with a plain message, and the UI greys those controls out by mode.
- V3/V5 use the same enrichment CTEs as `resolveScope` (not a second implementation).
- Output goes through the read-only pool with a statement timeout and row cap, like `custom/run`.
- Small counts are hidden below the app's minimum cell size: import `MIN_CELL_FLOOR` from `pathways.js` (env `PATHWAY_MIN_CELL`, default 5). Do not add a second constant.

### 3.4 English to query (LLM)

- Terms are resolved **server side** before the model call, with the same `search()` the picker uses: local dictionary and loaded code dictionaries first; if "online suggestions" is switched on in the tab, unmatched terms also go to the online test servers (only the typed words leave the server, never patient data; shown as "from online server, not checked against your data"). Online-only codes are allowed in a query but flagged "0 patients in this cohort".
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

- [ ] **P2b. Terminology setup panel (hierarchies, real dictionaries, online servers)**
  - Files: `pattern-builder.js` (one summary route), `pattern-builder-ui.js`; no new terminology code (reuse `knowledge.js` routes).
  - Do: a collapsible "Terminology" panel, the same three groups as the SNOMED modal but as a status table first:
    1. **Hierarchy status per system** (SNOMED CT, ICD-10, RxNorm, LOINC, CVX): names loaded, links loaded, source (demo, csv, rf2, icd10cm-order, rxnorm-rel), "hierarchy: yes / no (exact only)". New route `GET /api/pbuilder/terminology` that counts `snomed_concept`, `snomed_isa`, `code_dict`, `code_dict_isa` per system and returns `hierSystems()`.
    2. **Load** buttons that call the existing routes: demo hierarchy, SNOMED CSV or RF2 file, and code dictionaries (ICD-10-CM order, LOINC table, RxNorm names then links, generic CSV), each with replace-or-add. Order hint shown for RxNorm (names, then links). Loading stays gated like the existing import routes (`IMPORT_GATED`, the import token).
    3. **Online servers**: the on/off switch (same stored setting the modal uses, default off), a **Test connection** button calling `GET /api/snomed/online/test`, the four results (label, ok, count, ms, error), the privacy note ("only the words you type are sent, from the server, to tx.fhir.org and the NLM servers; no patient data"), and the env variable names for a private mirror.
    3b. The server has its own master switch, env `VR_ONLINE_TERMINOLOGY=off` (default: allowed), so a hospital network can forbid outside calls whatever the browser setting says; when off, the panel says "disabled by the administrator" and `search(online=1)` returns no online rows and no error. The servers and URLs are exactly the ones the query builder uses (`tx.fhir.org` for SNOMED CT, NLM Clinical Tables for ICD-10-CM and LOINC, NLM RxNav for RxNorm); do not add other servers. The on/off setting is the same stored setting as the modal (`vr.sq.online`, default off), so switching it in one place switches it in the other.
    4. A **Quick start** line: "No files yet? Load the demo hierarchy, switch on online suggestions, build the dictionary."
  - Done when: after loading the ICD-10-CM order file the status table shows ICD-10 "hierarchy: yes"; after loading RxNorm names and links RxNorm shows "yes"; LOINC shows "no (exact only)" until a future grouping task exists; a failing online server shows its error and the page keeps working.
  - Test: `pattern-builder.js --selftest` (route shapes with a mock pool); online probe with a mocked `fetch` (the builder already takes `opts.fetch`; the sandbox this plan was written in cannot reach the servers, so tests never depend on the network).

- [ ] **P2c. Dictionary and enrichment codes (V3 / V5 correctness)**
  - Files: `knowledge.js` (`buildDictionary`, `expand`), tests.
  - Do: check on a population with approved `code_enrichment` rows whether `expand({ mode: 'descendants' })` returns enrichment codes. It filters on `snomed_dictionary.in_data`, and the dictionary is built from source records only, so approved enrichment codes are probably missing. Pick one fix and log why: (a) `buildDictionary` also inserts approved enrichment codes (domain, system, code) as `in_data` rows flagged `from_enrichment`, so counts show "N patients (M via enrichment)"; or (b) the Patterns compiler expands through the hierarchy without the `in_data` filter. Prefer (a) because the picker's patient counts also become right in V3 / V5, and mark the dictionary stale when enrichment is approved or changed (compare `max(reviewed_at)` as `resolveScope` already does for `enrichVersion`).
  - Done when: a planted text-only diabetes record with an approved enrichment code is found in V3 under a parent code in descendants mode, and not in V2.
  - Test: `node knowledge.js --selftest` plus a case in `pattern-builder-check.js`. Check that the Analytics modal behaves the same for V1 / V2 / V4 (no change) .

- [ ] **P2d. Real terminology files: a safe way to load them (owner answer: wanted)**
  - Files: `knowledge.js` (loaders), new `terminology-files.js` (routes, folder listing, upload, jobs), `http-limits.js`, `security.js` (audit and gate rows), `server.js`, `.gitignore`, `pattern-builder-ui.js` (panel from P2b).
  - Today: the loaders read a pasted file as JSON text (capped at 6mb because `/api/codedict/load` is not in `IMPORT_ROUTES`) or any file path on the server (`linesOf`, no folder check). Real releases are large (SNOMED relationships and RxNorm RXNCONSO are hundreds of MB), so this needs a proper path.
  - Do:
    1. **Terminology folder on the server**: env `VR_TERMINOLOGY_DIR` (default `./terminology-files`, added to `.gitignore`). `GET /api/terminology/files` lists the files in it: name, size, modified, and a **detected type** from the file name and first line: `sct2_Relationship_Snapshot*.txt` is SNOMED relationships, `sct2_Description_Snapshot-en*.txt` is SNOMED names, `Loinc.csv` is LOINC, `RXNCONSO.RRF` and `RXNREL.RRF` are RxNorm names and links, `icd10cm_order_*.txt` is ICD-10-CM, any other `.csv` is generic (code,name[,parent]). The person confirms the type before loading.
    2. **Restrict every server path** (the old `path` field too) to that folder: resolve the real path, refuse anything outside it, refuse links that point outside, and answer with one fixed message (never say whether another path exists). Fix `linesOf` in `knowledge.js` so the Analytics modal gets the same protection.
    3. **Upload of big files** without JSON: `POST /api/terminology/upload?name=...` takes the raw file as a stream into the folder (limit env `TERMINOLOGY_MAX_BYTES`, default 2gb, file name allow-list, no overwrite unless asked), with a progress bar in the browser. Also add `/api/codedict/load` to `IMPORT_ROUTES` so pasted text up to the import limit works.
    4. **Compressed files**: read `.gz` directly (zlib stream) and unpack a release `.zip` by picking only the needed members (decide the unzip method in the log: system `unzip` command, or one small dependency such as `yauzl`; ask the owner before adding a dependency).
    5. **Load as a background job**: `POST /api/terminology/load { file, type, sys, replace }` returns a job id; `GET /api/terminology/jobs/:id` shows lines read, names, links, skipped, elapsed, status; one load at a time; cancel button. The existing `loadHierarchy` and `loadCodeDict` do the work (streamed, 5000 rows per insert); change them to report progress and to take a stream, not to be rewritten.
    6. **Stamp and sanity check**: a table `terminology_loads` (system, type, file name, size, sha256, row counts, loaded at, loaded by, release label typed by the person, licence note typed by the person). After a load show quick checks with plain results, for example "SNOMED: 44054006 has 3 parents", "ICD-10: E11.9 sits under E11", "RxNorm: metformin has N clinical drugs below it", and counts of names and links per system. A load that adds names but no links says "no hierarchy loaded".
    7. **"Where do I get the files" help box** in the panel: the file to download for each system and the page to get it from (SNOMED CT through your national release centre or UMLS, ICD-10-CM from CDC / CMS, LOINC from loinc.org with free registration, RxNorm from the NLM / UMLS). Licences differ by country and file, so the text says "check the licence on the source site" and links only; no file is bundled in the repo. If your country uses WHO ICD-10 and not ICD-10-CM, load it with the generic CSV format (code,name,parent); see question 9.
    8. Gating and audit: new routes are listed in `IMPORT_GATED` (import token), get audit rows in `security.js` (file name, size, counts; never file content), and appear in the `http-limits` selftest.
  - Done when: a 200 MB file in the terminology folder loads in the background with progress, a path outside the folder is refused with the fixed message, a 50 MB upload through the browser works, and `GET /api/terminology/files` shows the detected types.
  - Test: `node knowledge.js --selftest` (loaders from a stream), `node --test http-limits.test.js`, `node security.js --selftest`, new `terminology-files.js --selftest` (path restriction, type detection, job state), and a PGlite check that loads a 3-line sample of each format.

- [ ] **P3. Mode V1 to V5 with the Analytics enrichment (and fix custom V3/V5)**
  - Files: `analytics.js` (custom run path), `pattern-builder.js`, `pattern-builder-ui.js`.
  - Do:
    1. UI: five radio buttons (same labels and tooltips as the Analytics tab) and, for V3/V5, the same "Enrich" domain checkboxes (`dx rx ob pr al im`, default `dx`). Read the saved choice from the same place the Analytics tab does, so the two tabs agree; do not add a new enrichment setting.
    2. Backend: let the pattern run call `resolveScope({ cohortId, enrich })` for V3/V5 and use its enriched CTEs. Extend `CUSTOM_MODES` (or give the builder its own run function) so V3/V5 are accepted; keep `/custom/*` behaviour identical for existing callers and add `analytics.js --selftest` cases.
    3. Show "N of M uncoded records recovered by enrichment" as a hint when V3/V5 is selected (reuse the coverage endpoint; no new enrichment logic).
  - Done when: the same simple query (one condition) returns the V3 count >= V2 count on a population with approved enrichment rows, and V3 equals V2 when none are approved.
  - Test: `node analytics.js --selftest`; a check in `pattern-builder-check.js` with planted text-only records.

### Phase 2: Blocks

### Phase I: Insurance and cost data (new for the whole app, not only Patterns)

Why here: the Analytics tab has utilization and readmission analytics but nothing on who pays or what care costs, and the schema, import and synthetic generator have no insurance data at all. The Patterns blocks (P4b) and the new analytics need it. Everything below is **synthetic and descriptive**: "not for billing, pricing or reimbursement decisions".

Data shape (FHIR resources, decided here so every task agrees): **Coverage** (who is insured by whom, when) and **ExplanationOfBenefit** (an adjudicated claim: billed, allowed, paid, patient share; the plain `Claim` resource has no payment, so ExplanationOfBenefit is the main one and a bare `Claim` is imported as billed only).

| Table (per batch `_<suffix>`) | Columns |
|---|---|
| `fhir_coverage` | `fhir_resource_id`, `fhir_resource_type`, `patient_id`, `status`, `payer_type_code`, `payer_type_system`, `payer_name`, `plan_name`, `period_start`, `period_end`, `json_content`, `ingestion_batch_id`, `imported_at` |
| `fhir_eob` | `fhir_resource_id`, `fhir_resource_type`, `patient_id`, `encounter_id` (nullable), `claim_type` (institutional, professional, pharmacy, other), `status`, `outcome` (complete, denied, partial), `service_start`, `service_end`, `payer_type_code`, `billed_amount`, `allowed_amount`, `paid_amount`, `patient_amount`, `currency`, `json_content`, `ingestion_batch_id`, `imported_at` |

Payer categories: a small coded list in `knowledge.js` terminology (demo values, flagged for owner review): `medicare`, `medicaid`, `commercial`, `self_pay` (uninsured), `other_public`, with display names. The coding uses the US Core "source of payment" style (`payer_type_system` says which list), and the generic names above let a non-US owner choose a different scheme; see question 7.

- [ ] **I0. Inventory of every place that lists the eight table families (read only)**
  - Do: `grep -rn "fhir_immunization\|fhir_allergy\|'immunization'" --include=*.js --include=*.sql .` and list each place that must learn two new tables. Known so far: `server.js` (14 hits: master table creation ~223-400, batch tables ~566-680, `DEFS` ~733-745, resource `switch` ~795-870, db overview ~1211 and ~1239, batch delete), `analytics.js` (`refRegex` ~3127 and the view builder ~3150-3190), `knowledge.js` (`TABLE_REF` 551), `cohort-specs-routes.js` (`TABLE_REF` 12), `spec-cohort.js`, tests (`batch-reserved.test.js`, `cohort-specs-routes.test.js`, `emr-rows.test.js`, `spec-cohort.test.js`, `disease-e2e-check.js`), `population.js` if it lists tables.
  - Done when: the list is in the PROGRESS LOG with line numbers. Test: none.

- [ ] **I1. Schema, import and cohort table references**
  - Files: `server.js`, `knowledge.js`, `analytics.js`, `cohort-specs-routes.js` and the files from I0.
  - Do: create the two table families (master and per batch) with indexes on `patient_id` and batch; add `coverage` and `eob` to `DEFS`; add `case 'Coverage'` and `case 'ExplanationOfBenefit'` (and `Claim`, billed only) to the import switch, extracting payer, period, claim type, amounts (`total[]` categories submitted, benefit, copay, deductible, coinsurance; `payment.amount`) and the linked encounter (`item[].encounter`) from the JSON, and safely ignoring a resource with no patient; show them in the database overview and delete them with the batch; extend every `TABLE_REF` regex so a cohort criteria may use `fhir_coverage` and `fhir_eob` (the per-batch suffix swap must keep working, and `fhir_coverage_...` names must not be matched twice). Keep `readonly` grants (`db-readonly.sql`) in step: the read-only role must be able to select the new tables.
  - Done when: a small bundle with 2 Coverage and 3 ExplanationOfBenefit resources imports, appears in the overview with counts, and a cohort with criteria `EXISTS (SELECT 1 FROM fhir_coverage c WHERE c.patient_id = fhir_patient.patient_id AND c.payer_type_code = 'medicare')` resolves per batch.
  - Test: `fixtures/` sample bundle plus a PGlite check; `node --test batch-reserved.test.js cohort-specs-routes.test.js`.

- [ ] **I2. Synthetic data generator: insurance option (owner request)**
  - Files: `synthetic.js`, `index.html` (generator form near `synDisease` ~2030-2040, and `synGenerate`), `server.js` (pass the option through), `synthetic-disease.js` (no change expected).
  - Do: new option `insurance` (checkbox "Insurance and claims" under the generator, off by default, with a payer mix select: "US-like", "Mostly public", "Mostly private", and an "Uninsured %" number). When on, add, per patient, **Coverage** resources with periods that follow age and life events (65 and over mostly Medicare, children mostly Medicaid or commercial, working-age mix, a share uninsured, some coverage gaps and switches, e.g. commercial to Medicare at 65), and, per generated Encounter, one **ExplanationOfBenefit** with amounts by class (ambulatory, emergency, inpatient with length of stay), payer allowed ratio, patient share (copay and deductible), a small denial rate that differs by payer, and self-pay claims with no payer payment. Also one pharmacy claim per dispensed medication when the existing generator makes medication fills (optional flag inside the same option). Amounts are in one currency (option, default USD).
    - **Do not change old output**: draw all insurance randomness from the separate stream `rng2(id + ':ins')` (the generator already does this for death and others), so with the option off the bundle is byte for byte what it is today, and an existing seed gives the same patients, conditions, labs and encounters when it is on. The `uncoded` modes ignore insurance (payer categories are coded by construction).
    - The summary returned by the generator gets `insurance: { coverages, claims, uninsured_pct }` and the form shows it.
  - Done when: generating 500 patients with the option on and loading them shows Coverage and ExplanationOfBenefit counts in the overview; payer mix roughly follows the chosen mix; with the option off, `generateBundle({ seed: 7, count: 50 })` equals the saved pre-change output.
  - Test: `node synthetic.js --selftest` (add: determinism both ways, age rules, every claim links to an existing encounter and patient, amounts non-negative with `paid + patient_amount <= allowed`, denied claims have paid 0).

- [ ] **I3. Scoped views `cv` (coverage) and `cl` (claims)**
  - Files: `analytics.js` (`resolveScope` view builder, readiness profile).
  - Do: add `cv` (`patient_id, payer_type_code, payer_name, plan_name, status, period_start, period_end`) and `cl` (`patient_id, encounter_id, claim_type, status, outcome, service_start, billed_amount, allowed_amount, paid_amount, patient_amount`) next to `dx ob rx pr al im en`, both restricted to the cohort exactly like the others, and an empty-view fallback when a batch has no such table (same `un()` helper). Add them to `NOT_ALLOWED_TABLES`-style allow lists for the custom analytic so a plain-English query can use them; add `needs` entries so Analytics readiness can say "no coverage data" or "no claims". V1, V3 and V5 do not apply (no text, nothing to enrich): `hasMode` returns na with the reason "insurance data is coded by construction; use V2 or V4".
  - Done when: a custom V2 query `SELECT payer_type_code, count(DISTINCT patient_id) FROM cv GROUP BY 1` runs, and the readiness report lists coverage and claims.
  - Test: `node analytics.js --selftest` plus the I5 check.

- [ ] **I4. Insurance and cost analytics on the Analytics tab (owner question: "is it covered?" Answer: no, it is missing)**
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

- [ ] **I5. Insurance check on a real SQL engine**
  - Do: `insurance-sql-check.js` (PGlite, same harness style as `disease-sql-check.js`) with about 8 planted patients whose payers, gaps and claims are known; assert each analytic's numbers by hand. Add `npm run check:insurance`.
  - Done when: all assertions pass.

- [ ] **I6. Docs, and (optional) patient explorer**
  - Do: README section "Insurance and cost data", CHANGES entry, `docs/` page on the data shape and on how to import real Coverage and ExplanationOfBenefit; optional: show coverage periods and claims in the patient explorer.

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

- [ ] **P7b. Second compile target: cohort criteria**
  - Why: a cohort is only a WHERE expression on the `fhir_*` tables (see gap 5), so a query meant to become a cohort must compile to that form and not to the `dx` / `ob` views.
  - Files: `pattern-query.js` (`compile(model, { target: 'criteria' })`), tests.
  - Do: compile the same model into one boolean expression for the cohort's patient table: each block becomes `EXISTS (SELECT 1 FROM fhir_diagnosis d WHERE d.patient_id = fhir_patient.patient_id AND d.code IN (...))` with the same code lists the run uses (hierarchy expansion done **now** and written as literal lists, so the cohort does not depend on the hierarchy tables); AND, OR, NOT map to AND, OR, NOT; counts use `(SELECT count(*) ...) >= N`; time relations and windows use the date columns; coverage and claims use `fhir_coverage` and `fhir_eob`. Rules the criteria guard enforces and the compiler must respect: at most 20000 characters (when a code list is too long, shorten it: ICD-10 code families as `code LIKE 'E11%'`, collapse a SNOMED list to its top concepts only if the result is identical on the data, otherwise stop with a message that names the block), no comments, no `;`, none of the forbidden words (`security.js` `FORBIDDEN`), only plain tables named `fhir_<type>` so the per-batch suffix swap works (`TABLE_REF` after I1).
  - Modes: V1 (text match), V2 and V4 compile fully. **V3 and V5**: the enrichment join is not available to a cohort expression by default; decide in this task, with a test, whether the approved `code_enrichment` text keys can be expressed in plain SQL inside `EXISTS` (the criteria guard does not forbid the table). If yes, V3 and V5 compile; if no, V3 and V5 cohorts are created as a **snapshot** (patient id list, small cohorts only, because of the 20000 character limit) and are labelled "snapshot, does not update", or the button is disabled with the reason. Log the decision.
  - Done when: for planted data, `count(run on views)` equals `count(patients matched by the criteria on the tables)` for V1, V2 and V4, for every block type including the insurance blocks and NOT groups.
  - Test: `pattern-query.js --selftest` (golden criteria strings, guard accepts them via `sqlGuard.prepareCriteria`) and `pattern-builder-check.js` (counts equal).

- [ ] **P8. Run**
  - Do: `POST /api/pbuilder/run { model }` compiles, runs on the read-only pool restricted to the active cohort (`resolveScope`), with timeout and row cap, small-cell hiding, and returns: total patients, percent of cohort, a table of patient ids (paged), per-block counts (how many patients each block alone matched, so the person sees where patients drop out, a simple funnel), and the SQL used. Link each patient id to the patient explorer (existing). Show elapsed time and which mode and enrich domains were used. Re-check the active cohort at run time and refuse with a clear message if it changed since the query was created.
  - Done when: AND, OR and NOT results match hand-computed sets on the planted data; V3/V5 results change as expected when an enrichment row is approved.
  - Test: `pattern-builder-check.js`; add `npm run check:pbuilder`.

### Phase 4: English to query

- [ ] **P8b. Create cohort from the result (owner request)**
  - Files: `pattern-builder.js`, `pattern-builder-ui.js`, `server.js` (one column), tests.
  - Do: after a run, a **Create cohort** button with: name, description (pre-filled with the plain English explanation from P7), scope choice **Narrow the selected cohort** (default: new criteria = selected cohort criteria AND pattern criteria, same population) or **Whole population** (pattern criteria only, same population), and a preview line "N patients (same as the run)". The route `POST /api/pbuilder/cohort { model, name, description, scope }` recompiles with `target: 'criteria'` (never trusts SQL from the browser), checks it with `sqlGuard.prepareCriteria`, refuses when the count differs from a fresh run, then calls the same code path as `POST /api/cohorts` (so the cohort binds to the population, takes the cohort lock and passes `assertCriteria`). Warn before saving that the new cohort **becomes the active cohort** (that is what `POST /api/cohorts` does today) and offer "keep the current one active" as an option if the route is extended. Store where it came from: `ALTER TABLE cohorts ADD COLUMN IF NOT EXISTS source_query JSONB` (added at startup the way `population_scope` is) holding the model JSON, mode and enrich list, so the Cohorts list can show "Created from Pattern Builder" and a button **Open in Pattern Builder** that loads the model back.
  - Behaviours to state in the UI: a cohort is live (patients are matched again whenever it is used) except a V3 / V5 snapshot; the mode used when creating does not follow the Analytics tab mode (the cohort is just a patient set); deleting the source population orphans it like any other cohort.
  - Done when: the new cohort shows in Cohorts, activating it gives the same patient count in the Analytics tab and in the patient explorer, `GET /api/cohorts/:id/specs` works, and Open in Pattern Builder restores the same blocks.
  - Test: `pattern-builder-check.js` end to end (run, create, resolve through `resolveScope`, counts equal), `node --test cohort-specs-routes.test.js`.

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
  - Done when: an English sentence produces blocks the person can change, Run works, and **Create cohort** (P8b) works on that result.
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
P0a -> P0b -> P1 -> P2 -> P2b -> P2c -> P2d -> P3
   -> I0 -> I1 -> I2 -> I3 -> I4 -> I5 -> I6        (insurance, can also be done earlier; needed before the insurance blocks)
   -> P4a -> P4b -> P5a -> P5b -> P5c -> P6 -> P7 -> P7b -> P8 -> P8b -> P9 -> P10 -> P11 .. P14
```
(P5d and P5e come after P5b; P5d needs P2d and a real Loinc.csv.)

P3 (V3/V5 in custom runs) and P2c (enrichment codes in the dictionary) must land before P8. P5a must land before P5b because the page reuses the extracted picker. P4a must land before the insurance blocks in P4b are marked buildable. P9 needs P4b and P6 (it produces their model).

## 6. Test plan summary

| Layer | How |
|---|---|
| Pure logic | `node pattern-blocks.js --selftest`, `node pattern-query.js --selftest` (no DB) |
| Routes with mocks | `node pattern-builder.js --selftest` (mock pool, mock model) |
| SQL on real engine | `pattern-builder-check.js` on PGlite with planted patients (same approach as `disease-sql-check.js`; may need `npm install --no-save @electric-sql/pglite`) |
| Insurance | `node synthetic.js --selftest` (determinism with the option off), `insurance-sql-check.js` (planted payers and claims) |
| Terminology files | `terminology-files.js --selftest`, `node --test http-limits.test.js`, sample file of each format through PGlite |
| Whole app | `npm test`, then click through every tab |

## 7. Out of scope for this rebuild

Statistical models, survival curves, review and certainty workflow from the old tab, importing old patterns, free-form SQL authoring in this tab.

## 8. Risks

- Hierarchy exists only for systems whose links were loaded. SNOMED CT RF2, ICD-10-CM and RxNorm files are licensed or large downloads the owner must supply; without them the page works with the demo hierarchy and exact matching and says so. LOINC and CVX have no link loader (P5d is optional).
- The online servers (`tx.fhir.org`, NLM Clinical Tables, NLM RxNav) are public test services: slow or down at times, not for production, and every typed search term leaves the server. They stay off by default.
- Extracting the picker (P5a) touches a 700 line inline script in an 11,000 line `index.html`; the check is a before and after comparison of generated SQL in the old modal.
- Insurance and cost may not be in the data at all (P4a decides).
- LLM output quality depends on the model saved in AI settings; that is why the model returns checked JSON, not SQL.
- Old Patterns tables hold data; dropping them is a separate, confirmed step.

- **Cohort size limit**: criteria are capped at 20000 characters, so a very broad descendants list may not fit (P7b shortens ICD-10 families and refuses the rest with a clear message).
- **Cohort becomes active at once** (`POST /api/cohorts`); the button says so.
- **Insurance data is synthetic**: payer rules, amounts and denial rates are demo values, not any real payer's rules.
- **Big terminology files** need disk space and time (SNOMED and RxNorm loads run as background jobs); keep files out of git.

## 9. Open questions for the owner

Answered 2026-12-13: (real files) wanted, a safe loader is task P2d; (LOINC grouping and cross-walk) wanted (P5d, P5e); (online servers) use the same online test servers as the query builder with the on/off switch kept (default off), plus a server-side master switch.

1. Drop the old `patterns`, `pattern_history`, `pattern_runs` tables, or keep the data and only remove the code? (P0b creates the drop script but does not run it.)
2. Keep `vibe-rounds-project-patterns-approach.html` as a design history document, or delete it?
3. Keep the `reviewer` role / `patterns:review` permission for the new tab's saved queries, or remove it?
4. Should the English box be able to query on **all** modes, or default to the mode selected in the tab? (Plan: the tab's mode wins.)
5. Is there Coverage / Claim data in your FHIR feed? If yes, share a sample resource shape so I1 can map the import to it (real Coverage and ExplanationOfBenefit differ between systems).
6. Is your ICD-10 the US **ICD-10-CM** (the loader has a file format for it) or **WHO ICD-10**? WHO ICD-10 loads through the generic CSV format (code,name,parent) and the NLM online server only knows ICD-10-CM.
7. Which **payer scheme** should the synthetic insurance data use: US-like (Medicare, Medicaid, commercial, self-pay), a generic public / private / social insurance / self-pay scheme, or a list you give? And which currency? (Default in the plan: US-like and USD, changeable.)
8. For zipped SNOMED or RxNorm release packages: is it fine to add one small dependency (`yauzl`) to unpack them, or should the person unzip on the server first?
9. When **Create cohort** runs, should the new cohort become active at once (what the app does today) or stay inactive until chosen?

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
