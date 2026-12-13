# Patterns tracker: goal, existing code, design

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md` (read that first; open this file only when the task needs it).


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
