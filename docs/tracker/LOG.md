- 2026-12-13 P5d, P5e: marked PENDING with written constraints (data and licence, clinician review, online switch, ICD-10 vs ICD-10-CM, suggestions only, compatibility, testing) in PHASE2-BLOCKS.md.

- 2026-12-13 P14 DONE. README "Pattern Builder", about page rewritten (old library text removed), ARCHITECTURE modules, CHANGES; npm test adds http-limits, pattern-builder-check. Found: market-rules-pack-parity fails (htn.json changed after pack build), untouched.

- 2026-12-13 P13 DONE. Audit pbuilder.ask/compile/run/compare (counts only, no question/SQL/codes/ids); 16 KB limit on ask, 1 MB on other builder routes; pattern_queries closed to the read-only role (lock list, db-readonly.sql, lock after lazy create, SQL guard). All app:access.

- 2026-12-13 P12 DONE. compareModes + POST /api/pbuilder/compare (v2v3, v4v5; no enrichment vs ticked domains, all six if none ticked, small cells hide the difference); Compare button and side-by-side table on the tab. Planted enrichment row (PGlite), jsdom.

- 2026-12-13 P11 DONE. pattern-saved.js: table pattern_queries (lazy), routes list/save/load/delete/export/import (per person, model re-validated, no cohort id stored), "cohort changed since saved" on load; Saved queries panel on the tab. PGlite + jsdom; no real browser.

- 2026-12-13 P10 DONE. English box on the tab (examples, AI notes, unmatched terms, blocks editable, Undo). jsdom only; no real LLM call.

- 2026-12-13 P9 DONE. pattern-ask.js, POST /api/pbuilder/ask (validated model, unknown codes dropped, one repair, audit ai.request). Selftest and PGlite with a mocked model; no real LLM call. No UI (P10).

- 2026-12-13 P8b DONE. Create cohort from a run (narrow or whole population, ⓘ explains), count checked before save, source_query + Open in Pattern Builder. PGlite, jsdom; Chromium on Postgres 16 (150 synthetic: 16 = 16).

# Patterns tracker: progress log (newest first)

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md` (read that first; open this file only when the task needs it).


- 2026-12-13 P8-UI DONE. Run button on the Patterns tab: total and percent, funnel, paged ids that open the patient explorer, 409 message shown, results cleared when the query changes. jsdom tests; explorer link to check in a browser.

- 2026-12-13 P8 (server) DONE. POST /api/pbuilder/run: read-only, timeout, page of ids, funnel counts, small-cell hiding, 409 when the cohort changed. Tab part is P8-UI.

- 2026-12-13 P7b-b2 DONE. Long ICD-10 lists shrink to LIKE per category when the data has no other code there; abnormal lab and high cost are tested refusals (they need whole-cohort figures). P7b finished; next P8.

- 2026-12-13 P7b-b1 DONE. Criteria for V3/V5: approved code_enrichment as plain SQL in EXISTS; parity with the run on planted data (record D). Left: abnormal lab, long code lists (P7b-b2).

- 2026-12-13 P7b-a DONE. compileCriteria (V1/V2/V4): one WHERE expression on fhir_* tables, literal code lists, asOf literal; same patients as the run for every block on planted data; guard accepts. Refused: abnormal lab, high cost, V3/V5, long lists (P7b-b).

- 2026-12-13 P7 DONE. POST /api/pbuilder/compile, Create query button (SQL, values, explanation, plan check). Every block type run on PGlite with planted patients. Fixed: picker list stayed open after a pick. Browser checked. No run yet (P8).

- 2026-12-13 P6 DONE. pattern-query.js (model validator, both sides); nested AND/OR/NOT canvas, move/drag, undo, clear, between, at least N, time relation (V4/V5). Selftest, jsdom, Chromium on Postgres 16. No compile or run yet (P7).

- 2026-12-13 P5c DONE. Lab block: POST /api/snomed/lab-check (reuses parseValueFilter, unit counts), unit required, "N results in another unit not compared", never-tested note, pick and abnormal options. HbA1c >= 8 % ignores mmol/mol (PGlite). Abnormal count itself is compiled in P7. Not: browser.

- 2026-12-13 P5b DONE. Patterns tab block palette (pattern-block-ui.js, GET /api/pbuilder/blocks): grouped blocks, "needs data" counted in the cohort, coded blocks mount VRCodePicker with their systems/defaults, "Build dictionary first". Fixed picker for real status shape. Not: real browser run.

- 2026-12-13 P5a STAGE 2 DONE. Build Code Query modal now mounts VRCodePicker per rule (host system, initial state, dict/online/ready hooks). Same 3-rule query: identical SQL and count before/after in Chromium on Postgres 16 (code-picker-modal.check.sh). Match/status are dropdowns now.

- 2026-12-13 U7 DONE. polypharmacy: one own pair (drug A, drug B; from the data or typed RxNorm), V2-V5, pair_check and pair sections; custom pair from the seed risky pair matches the built-in row on PGlite (ever and within 90 days); small counts hidden. Phase U complete. Not: browser form, real Postgres.

- 2026-12-13 U6 DONE. Own event/outcome (diagnosis or procedure code) in kaplan_meier, equity_check, pico_study and peco_study; check section, unknown code says so, no silent default in PICO. Hand-computed cases pass on PGlite; PICO dx = PECO dx. Not: browser form, real Postgres.

- 2026-12-13 U5 DONE. allergy_profile: own allergen (code from the data or typed) against own RxNorm drug code(s), V2-V5, extra check and custom sections; built-in penicillin/amoxicillin unchanged and matched by custom on PGlite (6 planted). V1 refuses. Not: browser form, real Postgres.

- 2026-12-13 U4 DONE. vaccination_coverage: custom vaccine (CVX code from the data or typed, sex, whole-year age range, condition), V2-V5, check section, small groups hidden. Matches built-in influenza on PGlite (9 planted; min age 1 = built-in 6 months); unknown code says so. Not: browser form, real Postgres.

- 2026-12-13 U3 DONE. guideline_adherence: optional own LOINC measure (test or codes, unit, goal, poor, condition) as an extra section under the unchanged built-in rows. Matches the built-in diabetes row on PGlite (12 planted); other-unit results excluded and counted; V1 not offered. Not: browser form, real Postgres.

- 2026-12-13 U2 DONE. Custom RxNorm drugs: treatment_patterns and medication_adherence (rxdrug from data, drugcodes typed), medication_sequence (earlier, later). Built-ins unchanged; custom matches them on PGlite (12 planted patients); small groups hidden; V1 refuses. Not: browser form, real Postgres.

- 2026-12-13 P5a STAGE 1. code-picker-ui.js: VRCodePicker.mount (systems, debounced search, hits with roll-up and hierarchy badges, chips, match type off with reason when no hierarchy, status, lab value and unit, expansion). 6 jsdom tests (npm run test:picker; skipped without jsdom). Modal NOT switched yet (no browser). npm test: market pack checksum test already failed before.

- 2026-12-13 P4b DONE. pattern-blocks.js: 19 blocks (all P4b rows) with view, systems, hierarchy (SNOMED only), modes, needs, bounded params; validateCatalog, describeCatalog(facts) resolves availability from counted rows. Discharge uses plain HL7 text codes. Selftest in npm test. Not: UI, DB.

- 2026-12-13 P4a DONE. Read-only discovery of Encounter data (importer, synthetic, fixtures). Available: class, period, death. Derivable: readmission, ICU (ACUTE child). Needs inpatient option or real feed: disposition, coded reason. Needs data: serviceType, Location. P4b table has a verdict per block. Not: DB queried.

- 2026-12-13 U1 DONE. pickCondition(): data-driven conditions + typed `dxcodes` in 8 analytics; no silent diabetes fallback. treatment_patterns / medication_sequence keep the map dropdown for drugs, codes only replace diagnoses (U2). comorbidity condition now V4/V5 only (V2 ignored it). 32 built-in results unchanged on Postgres. Not: browser.

- 2026-12-13 S1 DONE. preventive_screening "Custom screening": procedure / lab / vaccine codes, sex, age, condition, interval, due in 90 days. Matches both built-ins on Postgres 16 (400 synthetic); custom hides groups under 5. Immunization path only run with an unknown code.

- 2026-12-13 C1 DONE. chronic_control "Custom (LOINC test)": test from data or typed codes, unit, goal, condition. Matches built-in diabetes and BP on Postgres 16 (400 synthetic); custom hides groups under 5, so small years drop. Form checked in headless browser.

- 2026-12-13 TASKS ADDED: U1-U7, choose by code in other analytics (PHASE-U-CODES.md). No code changed.

- 2026-12-13 I6 DONE. docs/INSURANCE_DATA.md (tables, payer codes, real import rules, limits), README section, CHANGES entry. Docs only. Skipped the optional patient explorer view. Note: real payer codes are not mapped to the five demo types.

- 2026-12-13 TASK ADDED: S1, custom screening program for Preventive screening (PHASE-S-SCREENING.md). No code changed.

- 2026-12-13 I5 DONE. insurance-sql-check.js (PGlite, 8 planted patients, 9 claims, `npm run check:insurance`): every number of the 8 analytics worked out by hand and matched, V2 and V4, plus the no-data note. analytics.js now exports CATALOG for the check. No SQL changes were needed. Not: browser.

- 2026-12-13 TASK ADDED: C1, custom LOINC measure for Chronic disease control (PHASE-C-CONTROL.md). No code changed.

- 2026-12-13 I4 DONE. Eight analytics (category Insurance & cost, insurance: true, V2/V4; continuity and readmission V4 only) after readmission_drivers, each with a first 'data' section that says no coverage / claims data; groups under MIN_CELL_FLOOR (now exported by pathways.js) are cut; cl view gained payer_type_code; ended periods stored as 'cancelled' still count. Dashboard group + playbook, Capabilities text, README, about. Real Postgres 16, 400 synthetic patients: totals match raw SQL. Not: browser, LLM.
- 2026-12-13 I3 DONE. Views cv / cl (V2, V4 only; `insurance: true` flags I4 analytics), readiness lists them. cl skips a Claim already covered by an EOB. I4: V2 refuses period_start / service_start, so date-free SQL there. test:insurance passes. Not: browser, LLM.
- 2026-12-13 I2 DONE. synthetic-insurance.js + form. Off = same output as before. Every MedicationStatement is a fill; ICU child stays not billed; the Patient `payer` extension follows Coverage. 500 patients imported via the form on Postgres 16: 13,334 claims.
- 2026-12-13 I1 DONE. fhir_coverage / fhir_eob (insurance-rows.js, import, overview, delete, TABLE_REF, start-up backfill). Denied = adjudication `denialreason` + nothing paid (I2 must emit it). test:insurance passes on Postgres 16. Not: browser.
- 2026-12-13 I0 DONE (read only). Inventory of places listing the table families is in PHASE-I-INSURANCE.md under I0: server.js (many), analytics.js 3153/3174, knowledge.js 554, cohort-specs-routes.js 12, 5 tests. No code changed.
- 2026-12-13 P3 DONE. Custom run accepts V3/V5 (resolveScope enrich, code_source column, prompt note); Pattern Builder: V1-V5 radios + Enrich boxes synced both ways with Analytics, GET /api/pbuilder/mode hint. Verified: selftests, PGlite V3>=V2 (=V2 if none approved), jsdom. Not: real browser/Postgres.
- 2026-12-13 P2d DONE. terminology-files.js: VR_TERMINOLOGY_DIR, loader paths confined, upload, .gz/zip (system unzip, no yauzl), background job, stamp, checks. Fixed: two `build` functions hid the tab. Not run: 200 MB file, browser, Postgres.
- 2026-12-13 P2c DONE, fix (a) chosen: buildDictionary now adds approved enrichment codes as in_data rows flagged from_enrichment (enrich_patients = patients whose uncoded record maps to the code; a code also present in source data just gets enrich_patients). Why (a): one place feeds the picker counts and the expand list, and V1/V2/V4 stay unchanged because expand/search skip from_enrichment rows unless `enrich` is passed (body.enrich for /expand, enrich=1 for /search). Meta stamps enrich_version; the P2 status route flags 'enrichment decisions changed'. Meta in_data count stays source-only. Verified on PGlite (npm run check:pbuilder): text-only diabetes record found under the parent in descendants mode with enrich, not without. Limits: enrichment patients are not rolled up to parent codes (parent counts show source patients only); proposed/rejected/negated decisions add nothing. P3 must pass enrich to expand/search. Not verified: Analytics modal in a browser (code path unchanged when enrich is absent).
- 2026-12-13 P2b DONE. GET /api/pbuilder/terminology (names, links, sources, hierarchy yes / no per system, formats, online switch state, privacy note); collapsible Terminology panel: status table, load (demo hierarchy, SNOMED CSV/RF2, ICD-10-CM order, WHO ICD-10 or generic CSV, LOINC, RxNorm names then links, CVX; replace option; files up to 6 MB, bigger ones wait for P2d), online on/off (same localStorage key vr.sq.online as the modal), Test connection. knowledge.js: server master switch VR_ONLINE_TERMINOLOGY=off (search(online=1) returns no online rows, test route says disabled, status reports onlineAllowed). Tests: pattern-builder.js and knowledge.js selftests (no network). NOT verified in a browser or against the real servers (sandbox has no DB or access).
- 2026-12-13 P2 DONE. GET /api/pbuilder/dictionary (per-domain built at, concepts, in data, stale with reason: other population, hierarchy changed, cohort changed; blocked reason when the cohort has no single population, because knowledge.js builds one population only); panel with domain checklist, Build / Refresh (existing POST /api/snomed/dictionary/build), demo hierarchy button when no links. Tests: pattern-builder.js --selftest, `npm run check:pbuilder` (PGlite, needs npm install --no-save @electric-sql/pglite). NOT verified in a browser. Note: stale 'hierarchy changed' is simpler than the SNOMED builder's (it ignores whether the domain uses links), so it may show stale slightly more often.
- 2026-12-13 P1 DONE. New pattern-builder.js (GET /api/pbuilder/context via engine.resolveScope; 404/409 pass through as messages) and pattern-builder-ui.js (#tab11 cohort bar, Refresh, re-read on tab click and window focus, no-cohort link to Analytics tab); wired in analytics.js, server.js, index.html; selftest added to npm test. Verified: selftest + syntax. NOT verified: in a browser against Postgres (no DB in sandbox); please switch the active cohort on Analytics and check the bar here.
- 2026-12-13 P0b DONE. Deleted patterns.js, patterns-ui.js, pattern-ai.js, patterns-sql-check.js, e2e-patterns.js; unwired analytics.js, server.js, index.html (tab11 placeholder), package.json, emr-readonly.test.js; added drop-pattern-tables.sql (not run); README and ARCHITECTURE reworded; security.js: old audit rows removed, status/certainty rows and reviewer role KEPT (reserved for P11). Selftests pass. PRE-EXISTING failure, not from P0b: market-rules-pack-parity.test.js checksum of disease-modules files. Not checked here: starting the app and clicking tabs (no Postgres in sandbox); emr-readonly test skipped (no DB). Do these on your machine.
- 2026-12-13 TRACKER SPLIT + owner answers: PATTERNS_TRACKER.md cut from 69 KB to ~3.5 KB; detail moved to docs/tracker/. Decisions recorded in the index.
- 2026-12-13 PLAN REVISED 2 (no code), owner answers: (1) real files wanted, (2) LOINC grouping and cross-walk wanted, (3) use the same online test servers as the query builder, keep the on/off switch. Findings that shaped the plan: there is NO insurance or cost support anywhere (no Coverage or claim table, the synthetic generator makes none, `index.html` ~1994 says "Cost / Financial is not supported ... the schema holds no charge, claim or payment fields"); utilization and readmission analytics exist (`high_utilizers`, `readmission_drivers`, `encounter_utilization`) but nothing by payer or cost; a cohort is a WHERE expression on the `fhir_*` tables only (`TABLE_REF` in `analytics.js`, `knowledge.js`, `cohort-specs-routes.js`; max 20000 characters; `POST /api/cohorts` makes the new cohort active); `/api/codedict/load` is not in `IMPORT_ROUTES` (`http-limits.js`) so a browser upload is capped at 6mb, and `path` accepts any server path (no folder restriction).
- 2026-12-13 PLAN REVISED (no code): the owner asked that the Patterns page be as good as the SNOMED query builder (Analytics tab) for SNOMED, RxNorm, LOINC, ICD-10, with hierarchy and the online test servers. Reading `knowledge.js` and `index.html` ~5849-6560 showed the builder is already multi-system (hierarchy per system, online servers, loadable real dictionaries, status and value filters). Earlier plan text that said "LOINC, RxNorm, ICD-10 and CVX have no hierarchy, exact only" was wrong and is corrected. The builder's picker is inline in `index.html`, so a shared component is extracted first (P5a) and both the old modal and the new page use it.
- 2026-12-13 P0a DONE (read only, no code changed). Inventory of the old Patterns code, see section 10 below. New findings that change P0b: (1) `emr-readonly.test.js` line 99 calls `GET /api/patterns` and expects 200 so the pattern tables get created, then checks `pattern_runs` is closed to the read-only role: this test breaks when the routes go and must be edited in P0b; (2) `readonly-lock.js` (SENSITIVE_TABLES) and `db-readonly.sql` (REVOKE loop, guarded by `to_regclass`) list `pattern_runs`: harmless if the table is gone, keep them; (3) the minimum cell size is NOT in `patterns.js`: it is `MIN_CELL_FLOOR` (env `PATHWAY_MIN_CELL`, default 5) in `pathways.js` line 41, so nothing to rescue, P3/P8 import it from there; (4) the read-only run wrapper already exists in `analytics.js` ~472-473 (`BEGIN READ ONLY` plus `SET LOCAL statement_timeout`), reuse it; (5) patient explorer link is `window.peOpen(id)` (index.html), use the same call in P8; (6) nothing outside `security.js`, `analytics.js` ~3498 and `server.js` ~1500 imports `patterns.js` or `pattern-ai.js`, so deleting them is safe once those three lines go.

---
