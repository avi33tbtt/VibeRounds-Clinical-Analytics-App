# Phases 0 and 1: clear old tab, shell, dictionary, terminology

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md` (read that first; open this file only when the task needs it).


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

- [x] **P2d. Real terminology files: a safe way to load them (owner answer: wanted)**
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

- [x] **P3. Mode V1 to V5 with the Analytics enrichment (and fix custom V3/V5)**
  - Files: `analytics.js` (custom run path), `pattern-builder.js`, `pattern-builder-ui.js`.
  - Do:
    1. UI: five radio buttons (same labels and tooltips as the Analytics tab) and, for V3/V5, the same "Enrich" domain checkboxes (`dx rx ob pr al im`, default `dx`). Read the saved choice from the same place the Analytics tab does, so the two tabs agree; do not add a new enrichment setting.
    2. Backend: let the pattern run call `resolveScope({ cohortId, enrich })` for V3/V5 and use its enriched CTEs. Extend `CUSTOM_MODES` (or give the builder its own run function) so V3/V5 are accepted; keep `/custom/*` behaviour identical for existing callers and add `analytics.js --selftest` cases.
    3. Show "N of M uncoded records recovered by enrichment" as a hint when V3/V5 is selected (reuse the coverage endpoint; no new enrichment logic).
  - Done when: the same simple query (one condition) returns the V3 count >= V2 count on a population with approved enrichment rows, and V3 equals V2 when none are approved.
  - Test: `node analytics.js --selftest`; a check in `pattern-builder-check.js` with planted text-only records.
