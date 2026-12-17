# Cohort analytics app architecture
> **PROTOTYPE. Synthetic data only. Not for clinical use.** Stack overview: `program/STACK_ARCHITECTURE.md` in the EMR repo (https://github.com/avi33tbtt/Vibe-Rounds---EMR).
> Rule for sessions: read this file first, then open **only** the files the task needs (use "Where to look" and the file map). Do not read the whole repo, `test/` as a whole, or a big plan file beyond the cited section (`grep -n`, then read those lines).

## What it is
Node, Express, PostgreSQL, single `index.html` + `about.html`. Cohort analytics, disease modules, patterns, pathways and PICO/PECO tools on FHIR rows (the EMR feed uses batch suffix `emr`). Consolidated modules: each `.js` holds several sections (see README "Files"). Tests: `npm test` chains each module's `--selftest`.

## Modules (root)
| File | Job |
|---|---|
| `server.js` | Express app, FHIR import, schema, cohorts; registers the modules below |
| `population.js` | population keys `batch:<suffix>` / `group:<base>` |
| `security.js` | sign-in, audit log, read-only SQL guard |
| `analytics.js` | analytics engine and extensions (`register(app, pool)`) |
| `knowledge.js`, `terminology.js` | terminology, SNOMED query, KG cohort, FHIR connect |
| `evidence.js` | OpenRouter settings, question parser, PICO/PECO, patient data explorer |
| `pathways.js` | care pathways and cohort trajectory |
| `diseases.js`, `disease-module.js`, `disease-rules.js` (version 2 body plus rule pack, S34.08a), `disease-modules/` | disease modules (add one: `docs/HOW_TO_ADD_A_DISEASE.md`) |
| `lab-ranges.js`, `research.js`, `synthetic*.js` | ranges, research, synthetic data |
| `pattern-builder.js`, `pattern-blocks.js`, `pattern-query.js` | Pattern Builder: routes (`/api/pbuilder/*`), block catalog, query model, validator and SQL / cohort-criteria compiler |
| `pattern-ask.js`, `pattern-saved.js` | English to blocks (model output validated, never SQL); saved queries (`pattern_queries`) |
| `pattern-block-ui.js`, `pattern-builder-ui.js`, `code-picker-ui.js` | Patterns tab in the browser: palette, canvas, Run, Compare, English box, shared code picker |
| `terminology-files.js` | real terminology files: upload, safe load, job progress (`/api/terminology/*`) |
| `emr-feed.fixture.json`, `emr-*.test.js` | EMR feed fixture and read-only tests |

## Where to look
| Task | Open |
|---|---|
| plan / tracker | `PLAN.md`, `DISEASE_MODULE_PLAN_AND_TRACKER.md` (grep) |
| Pattern Builder (Patterns tab) | `PATTERNS_TRACKER.md` first, then only the file it names in `docs/tracker/`; README "Pattern Builder"; `npm run check:pbuilder` |
| one canonical patient read from a FHIR source (S27.03c2) | `ehr-source-read.js` (uses the connector's auth), `interop/` (pinned copies from the EMR repo, never edit), `ehr-source-read.test.js` |
| EMR feed contract | `FHIR_EMR_INTEGRATION.md`, `emr-rows.test.js`, `emr-readonly.test.js` |
| design | `docs/DISEASE_MODULE_DESIGN.md`, `docs/CASE_COHORT_PARITY.md` |
| which disease modules suit a patient (S3.09a) | `slice-check.js`, `case-file-routes.js` (POST /api/case-file/check), `case-file-ui.js` (Import data tab card), `connectome/PROVENANCE.json` (copies from VCC, never edit), `slice-check.test.js`, `case-file-routes.test.js`, `case-file-ui.test.js`; the same route and card also answer which analytics specs the files can feed (S7.09c3): `spec-check.js`, `case-file-spec.check.py` (browser check) |
| Data Quality: raw FHIR JSON of a scope, paged, read-only (S34.33a) | `cohort-quality.js` (rules registry, small-cell rule, `quality` on each catalog run), `cohort-quality-rules.js` (rules per analytic), `cohort-quality-read.js`, `dq-copy/`, their tests |
| what the Marketplace offers and what an admin installed (S3.11) | `market-install.js` (verified offer list of disease modules, install record with who and when, pinned copies, tampered file refused), `market-routes.js` (admin routes `/api/market/*`, permission `market:admin`, audit `market.*` in `security.js`), `market-active.js` (where the installs live, which modules are on), `disease-module.js` `startup` (installed modules read once at server start, S3.11c2b), `market-use.test.js`, `market-use.check.py` (browser check across restarts), `hf-dashboard.check.py` (browser check with PostgreSQL: heart failure playbook absent on a clean app, present after install, gone after remove, S13.07c), `market-ui.js` (Import data tab card, S3.11c1), `market-ui.test.js`, `market-ui.check.py` (browser check), `connectome/marketplace/` (VCC reader and sync copies, never edit), `market-install.test.js`, `market-routes.test.js` (`npm run test:market`) |
| the Marketplace analytics-spec reader copy (S7.09c1) | `market-copy/` (byte copies from Marketplace, never edit; `PROVENANCE.json`), `market-copy-sync.js` (`node market-copy-sync.js <clone>`, `--check <clone>`), `market-copy.test.js` (`npm run test:market-copy`) |
| which analytics specs a case file can feed (S7.09c2) | `spec-check.js` (pure: ready, partial, missing, refused per spec for the Cohort app; `countSpecs` counts them over many patients, S7.09c4a), `spec-check.test.js`, `spec-count.test.js` (`npm run test:specs`); `spec-cohort.js` reads a population's tables read-only and counts (S7.09c4b), `spec-cohort.test.js` (`npm run test:spec-cohort`, needs `TEST_DATABASE_URL`); `cohort-specs-routes.js` (route `GET /api/cohorts/:id/specs`, read-only, S7.09c4c), `cohort-specs-ui.js` (card under Existing Cohorts), `cohort-specs-routes.test.js`, `cohort-specs-ui.test.js` (`npm run test:cohort-specs`), `cohort-specs.check.py` (browser check, needs `TEST_DATABASE_URL`) |

## File map (generated)

<!-- FILEMAP:START (generated by program/tools/gen_filemap.py; do not hand-edit) -->

### Root
- `.gitignore` (4 lines)
- `about.html` (278 lines): About · Vibe Rounds
- `index.html` (11935 lines): Vibe Rounds · Clinical analytics on FHIR data
- `login.html` (68 lines): Sign in · Vibe Rounds
- `vibe-rounds-project-patterns-approach.html` (608 lines): Vibe Rounds: pattern encyclopedia, article, plan and build chunks (11 of 13 done)
- `abdm-import.test.js` (80 lines): S34.15e: the importer takes the synthetic ABDM document bundles (synthetic-abdm.js, one per hiType per patient) through POST /api/import-fhir.
- `allergy-custom-sql-check.js` (52 lines)
- `analytics.js` (4607 lines): analytics.js: the analytics engine and everything it registers, in one file
- `batch-reserved.test.js` (53 lines): FHIR_EMR_INTEGRATION.md EMR-1: the batch names `emr` and `emr_<number>` are refused for import and delete. Starts the real server on a REAL database.
- `case-explorer-link.test.js` (44 lines): Row L3b: explorer "Open in Case app". Written, not run.
- `case-file-routes.js` (47 lines): Check a case file, route (S3.09b). POST /api/case-file/check: one FHIR Bundle in, { success, result, specs } out, result as slice-check.js `checkModules`,
- `case-file-routes.test.js` (78 lines): S3.09b: POST /api/case-file/check on the REAL server (spawned; no database needed: it starts anyway and this route never uses one).
- `case-file-ui.js` (110 lines): Check case files, screen (S3.09c). Card in the Import data tab: choose one or more EMR case files (each a FHIR Bundle of ONE patient), see which disease modules
- `case-file-ui.test.js` (22 lines): S3.09c: the "Check case files" card in the Import data tab and its script. The browser check (headless Chromium) is in the tracker row.
- `case-handoff-link.js` (50 lines): Row L3a: build the "Open in Case app" link. Pure; no network, no database.
- `case-handoff-link.test.js` (21 lines): Row L3a: the link must be exactly what the Case app's handoff page (row L1) reads.
- `case-pattern-link.test.js` (23 lines): Row L3c: Pattern Builder result, "Open in Case app". Written, not run.
- `code-picker-modal.seed.js` (11 lines)
- `code-picker-ui.js` (233 lines): Shared code picker (task P5a, stage 1). window.VRCodePicker.mount(el, { domain, scope, onChange, status, storageKey, fetchFn })
- `code-picker-ui.test.js` (114 lines): P5a stage 1: the shared code picker (code-picker-ui.js). Mounted on a blank div in jsdom with a mock server.
- `cohort-quality-read.js` (83 lines): Data Quality, Cohort: the one place that reads the raw FHIR JSON of a scope for the quality object (tracker row S34.33a). PROTOTYPE. Synthetic data only. Not for clinical
- `cohort-quality-read.test.js` (5 lines): S34.33a: the Cohort raw-record reader for Data Quality. PROTOTYPE. Synthetic data only. Not for clinical use.
- `cohort-quality-rules.js` (263 lines): Data Quality, Cohort: rules per catalog analytic (docs/DATA_QUALITY.md section 7). PROTOTYPE. Synthetic data only. Not for clinical use.
- `cohort-quality-rules.test.js` (106 lines): S34.33c1: Data Quality rules for the patient-level Cohort analytics. PROTOTYPE. Synthetic data only. Not for clinical use.
- `cohort-quality.js` (75 lines): Data Quality, Cohort: builds the `quality` object of one catalog run (tracker row S34.33b). PROTOTYPE. Synthetic data only. Not for clinical use.
- `cohort-quality.test.js` (40 lines): S34.33b: the quality object of a Cohort catalog run. PROTOTYPE. Synthetic data only. Not for clinical use.
- `cohort-specs-routes.js` (48 lines): Which analytics specs can a cohort feed? Route (S7.09c4c). GET /api/cohorts/:id/specs -> { success, result }, result as spec-cohort.js `countPopulationSpecs`
- `cohort-specs-routes.test.js` (77 lines): S7.09c4c: GET /api/cohorts/:id/specs on the REAL server and a REAL database. PROTOTYPE. Synthetic data only.
- `cohort-specs-ui.js` (61 lines): Measures a cohort can feed, screen (S7.09c4c). Card under "Existing Cohorts": choose a cohort, see per analytics spec how many of its patients are ready,
- `cohort-specs-ui.test.js` (21 lines): S7.09c4c: the "Measures a cohort can feed" card and its script. The browser check (headless Chromium) is cohort-specs.check.py.
- `cohort-store.js` (30 lines): The one way a cohort is saved (used by POST /api/cohorts and by the Pattern Builder's Create cohort, P8b). The new cohort becomes the active one.
- `db-ssl.js` (17 lines): Database TLS options (S8.15g6a, security finding 15). PROTOTYPE. Synthetic data only. Not for clinical use.
- `disease-ckd-check.js` (25 lines)
- `disease-e2e-check.js` (138 lines): resourceType -> [table, [[column, type, value(resource)]]]
- `disease-module.js` (1063 lines): Disease module, part 1 (task A2): profile validation and loading. No database, no analytics.js (rule R4).
- `disease-parity-check.js` (135 lines)
- `disease-rules.js` (75 lines): Version 2 disease profile: a body (codes, classes, items; no thresholds) plus one rule pack (all the numbers). S34.08a, shape in
- `disease-rules.test.js` (75 lines): S34.08a: a version 2 body plus its rule pack loads to the same profile as the version 1 file. PROTOTYPE. Synthetic data only.
- `disease-sql-check.js` (438 lines)
- `disease-v1-check.js` (36 lines)
- `diseases.js` (1815 lines): Vibe Rounds: disease profiles (plan chunk 0.1). Pure functions, no database, no network.
- `dq-copy-sync.js` (78 lines): S34.30b: byte-identical copy of the Case app's data-quality.js into dq-copy/ with dq-copy/PROVENANCE.json (Case commit, sha256).
- `dq-copy.test.js` (46 lines): S34.30b: the Data Quality copy and its provenance. PROTOTYPE. Synthetic data only. Not for clinical use.
- `drug-codes-sql-check.js` (70 lines): p1..p12 have diabetes (onset 2024-01-01). p1..p10 get drug 1 every 30 days from 2024-02-01 (p9, p10 stop after two fills); p1..p4 start drug 2 later; p5 starts it first.
- `e2e-cohort-binding.js` (76 lines): End-to-end check of cohort <-> population binding against a RUNNING server (default http://localhost:3055) with
- `ehr-private-address.test.js` (58 lines): S8.15g5b (finding 18): the FHIR fetch refuses names that lead to a private network. No database; DNS is faked.
- `ehr-source-read.js` (16 lines): ehr-source-read.js: S27.03c2: one canonical patient read from a registry source, through the shared adapter, with the FHIR connector's own sign-in and URL guards (knowled
- `ehr-source-read.test.js` (57 lines): S27.03c2: the shared source adapter read through the FHIR connector's own auth, against a mock source on loopback. PROTOTYPE. Synthetic data only.
- `emr-readonly.test.js` (101 lines): FHIR_EMR_INTEGRATION.md EMR-3 on a REAL database with REAL roles: `vibe_readonly`, made by this repo's db-readonly.sql, reads the EMR feed
- `emr-rows.test.js` (104 lines): FHIR_EMR_INTEGRATION.md EMR-2: cohorts and disease modules on EMR-shaped rows. Starts the real server on a REAL database. PROTOTYPE. Synthetic data only.
- `event-custom-sql-check.js` (82 lines)
- `evidence.js` (2638 lines): evidence.js: everything added for the Phase 4 evidence tools, in one file (replaces llm.js, pico-parse.js, pico-templates.js, compare.js, patient-explorer.js).
- `explorer-resolved-check.js` (17 lines): Patient explorer: resolved date for conditions and end date for medications, on a real SQL engine (PGlite).
- `guideline-custom-sql-check.js` (56 lines): p1-p3 at goal (latest in 2024), p4-p5 not at goal, p6 poor, p7 tested only in 2023 (gap), p8-p9 never tested, p10 old at goal then recent poor,
- `http-headers.js` (31 lines): Response headers and Host check (S8.15g6a, security finding 16). PROTOTYPE. Synthetic data only. Not for clinical use.
- `http-headers.test.js` (36 lines): S8.15g6a: security findings 15 and 16. The last test starts the real server.js without a database.
- `http-limits.js` (29 lines): Request size limits and listen address (S8.15g5, security findings 12 and 13). PROTOTYPE. Synthetic data only. Not for clinical use.
- `http-limits.test.js` (84 lines): S8.15g5 (findings 12, 13, 17): body limits, listen address, no CORS. Needs no database.
- `insurance-import.test.js` (86 lines): Patterns tracker I1: Coverage and ExplanationOfBenefit import, database overview, cohort criteria per batch and batch delete.
- `insurance-rows.js` (121 lines): Patterns tracker I1: turns FHIR Coverage, ExplanationOfBenefit and Claim resources into the columns of fhir_coverage_<batch> and fhir_eob_<batch>.
- `insurance-sql-check.js` (156 lines)
- `insurance-views.test.js` (58 lines): Patterns tracker I3: the cv / cl views on a REAL database, through the real server. PROTOTYPE. Synthetic data only.
- `knowledge.js` (2307 lines): knowledge.js: terminology, SNOMED query builder, cohort knowledge graph and the FHIR server connector, in one file
- `lab-ranges-d.test.js` (37 lines): Reference ranges, MAIN app, tasks D1 and D2: node --test lab-ranges-d.test.js
- `lab-ranges.js` (411 lines): Reference ranges, shared by both VibeRounds apps (same file in MAIN and CASE). Pure functions, no database, no network.
- `lab-ranges.test.js` (65 lines): Reference ranges, MAIN app: node --test lab-ranges.test.js
- `market-active.js` (36 lines): Where the Marketplace installs live (S3.11b). PROTOTYPE. Synthetic data only.
- `market-copy-sync.js` (85 lines): S7.09b2: byte-identical copy of what the analytics-spec reader needs, from a Marketplace clone, into market-copy/ with market-copy/PROVENANCE.json.
- `market-copy.test.js` (70 lines): S7.09c1: the Marketplace copy and its provenance. PROTOTYPE. Synthetic data only. Not for clinical use.
- `market-install-rules.test.js` (166 lines): S34.08c: a version 2 module is installed with its rule pack, both or neither; the loader reads the installed pack. PROTOTYPE. Synthetic data only.
- `market-install.js` (191 lines): S3.11a: what the Marketplace offers the Cohort app (disease modules), and the record of what an admin installed. PROTOTYPE. Synthetic data only.
- `market-install.test.js` (124 lines): S3.11a: verified read, install record, tampered file refused. A small Marketplace is built in a temp folder; no network, no database.
- `market-routes.js` (96 lines): S3.11b: Marketplace install routes for the Cohort app (disease modules). PROTOTYPE. Synthetic data only. Admin only (security.js ROUTE_PERMISSIONS: market:admin).
- `market-routes.test.js` (168 lines): S3.11b: /api/market/* with the real sign-in and audit code of this app (in-memory stores, a small Marketplace in a temp folder; no network, no database).
- `market-rules-pack-parity.test.js` (39 lines): Parity: the Cohort disease modules (dm2.json, htn.json) must agree with the shared rule pack (market-copy/shared/dm2-htn.rules.json).
- `market-ui.js` (95 lines): Marketplace install, screen (S3.11c1; S13.06b3: the built-in modules show as installed, "built in", and a removed one is offered again after a Sync). Card in the Import d
- `market-ui.test.js` (25 lines): S3.11c1: the Marketplace card in the Import data tab and its script. The browser check is market-ui.check.py.
- `market-use.test.js` (131 lines): S3.11c2b: installed Marketplace modules that are ON are used from the next server start. Off, removed and altered copies are not.
- `package-export.js` (181 lines): S34.09 (Z2): export one built-in disease profile as a package in format v2. PROTOTYPE. Synthetic data only. Not for clinical use.
- `package-export.test.js` (113 lines): S34.09: a disease profile exports as a package in format v2; planted faults are refused in words; the Marketplace accepts the files. PROTOTYPE. Synthetic data only.
- `package-import.js` (97 lines): S34.10 (Z3): import one disease-profile package (the folder layout of package-export.js, format v2) into disease-modules/. PROTOTYPE. Synthetic data only. Not for clinica
- `package-import.test.js` (131 lines): S34.10: a disease-profile package is imported into disease-modules/ after the same checks as the loader; an unreviewed non-demo package is refused. PROTOTYPE. Synthetic d
- `pathways.js` (586 lines): Care pathways: what the patients of the current scope actually went through after a chosen diagnosis.
- `pattern-ask.js` (185 lines): Pattern Builder, English to query (task P9). POST /api/pbuilder/ask { question, mode, enrich } -> { model, notes, unmatched, explain, warnings }.
- `pattern-block-ui.js` (701 lines): Pattern block palette (task P5b). Fills #pbBlocks on the Patterns tab. Text nodes only, never HTML strings.
- `pattern-block-ui.test.js` (477 lines): P5b: the block palette on the Patterns tab (pattern-block-ui.js) with the real shared picker, in jsdom, against a mock server.
- `pattern-blocks.js` (169 lines): Pattern block catalog (task P4b). Pure data and validators, no database.
- `pattern-builder-check.js` (285 lines): Pattern Builder checks on a real SQL engine (PGlite = Postgres in memory; nothing to set up):
- `pattern-builder-ui.js` (369 lines): Pattern Builder tab (task P1): shell and the "Selected cohort" bar. Fills #tab11. No dependencies. Text only (textContent).
- `pattern-builder.js` (642 lines): Pattern Builder, server side (task P1: the "Selected cohort" context route).
- `pattern-compile-check.js` (237 lines): P7 check (run by pattern-builder-check.js): every block type is compiled and run on PGlite against planted patients, through the real
- `pattern-query.js` (616 lines): Pattern query model (task P6): validator and normalizer. Pure, no database. The compiler is P7 and goes in this file.
- `pattern-saved.js` (215 lines): Pattern Builder, save / load / export / import of queries (task P11). PROTOTYPE. Synthetic data only. Not for clinical use.
- `polypharmacy-pair-sql-check.js` (48 lines)
- `population.js` (75 lines): Population keys: the one place that decides what a cohort's "population" is and which batch suffixes it covers.
- `readonly-lock.js` (16 lines): db-readonly.sql sets default privileges, so every table the app makes later is readable by vibe_readonly. These hold secrets or one
- `research.js` (207 lines): Research tab: AI-proposed study plans, checked by the server, run one step at a time.
- `security.js` (1163 lines): security.js: sign-in, audit log and the read-only SQL guard, in one file (replaces sql-guard.js, auth.js, audit.js).
- `server.js` (1664 lines): Sanitize batch ID for use as table name suffix
- `slice-check.js` (43 lines): Which disease modules suit a patient (S3.09a, program/CONNECTOME_SLICES.md in the EMR repo). Pure: no database, no network, no clock, nothing stored or logged.
- `slice-check.test.js` (46 lines): S3.09a: which Cohort disease modules a patient suits, on the four S1.05 Bundles; copies are byte-identical to VCC. Run: node --test slice-check.test.js
- `snomed-scope.test.js` (67 lines): The code query builder works on ONE population: no scope = refused, group "a" never covers "ab_1",
- `spec-check.js` (77 lines): Which analytics specs can this case file (one patient) feed in the Cohort app? (S7.09c2; Marketplace encyclopedia chunk 7.3). Pure: no database, no network, no clock, not
- `spec-check.test.js` (68 lines): S7.09c2: which analytics specs a case file can feed in the Cohort app. PROTOTYPE. Synthetic data only. Not for clinical use.
- `spec-cohort.js` (55 lines): Which analytics specs can a population (or the chosen patients of it) feed? (S7.09c4b; Marketplace encyclopedia chunk 7.3). READ-ONLY: SELECT only.
- `spec-cohort.test.js` (77 lines): S7.09c4b: which analytics specs a population can feed, read from fhir_*_<suffix> tables. Real server import on a REAL database. PROTOTYPE. Synthetic data only.
- `spec-count.test.js` (56 lines): S7.09c4a: how many patients of a group each analytics spec can feed (ready, partial, missing). PROTOTYPE. Synthetic data only. Not for clinical use.
- `synthetic-abdm-from.js` (436 lines): S34.16b (CIO row 0b.1a): ABDM people made from the generated patients of the default generator, not invented ones.
- `synthetic-abdm.js` (266 lines): S34.15a to c: synthetic ABDM (Ayushman Bharat Digital Mission) FHIR R4 document bundles, hiTypes OPConsultation, Prescription, DiagnosticReport, DischargeSummary, Immuniz
- `synthetic-disease.js` (366 lines): Synthetic data for the disease modules (disease-modules/*.json), added on top of what synthetic.js already generates.
- `synthetic-insurance.js` (162 lines): Patterns tracker I2: synthetic Coverage and ExplanationOfBenefit resources (generator option `insurance`). DEMO DATA: payer rules,
- `synthetic.js` (861 lines): Synthetic FHIR R4 data generator for Vibe Rounds.
- `terminology-files-check.js` (82 lines): P2d check on a real SQL engine (PGlite = Postgres in memory): npm install --no-save @electric-sql/pglite && node terminology-files-check.js
- `terminology-files.js` (334 lines): P2d: real terminology files, loaded safely. PROTOTYPE. Not for clinical use. No terminology file is bundled in the repo.
- `terminology.js` (330 lines): Shared clinical terminology used by the synthetic generator (synthetic.js)
- `vaccine-custom-sql-check.js` (61 lines): id, sex, birth, diabetes?, [dose dates]
- `emr-feed.fixture.json` (78 lines)
- `package.json` (54 lines)
- `ARCHITECTURE.md` (371 lines): Cohort analytics app architecture
- `CHANGES.md` (317 lines): Changes
- `DISEASE_MODULE_PLAN_AND_TRACKER.md` (233 lines): Disease Module for the Cohort Analytics App: Plan and Tracker
- `FHIR_EMR_INTEGRATION.md` (18 lines): FHIR EMR integration: what it means for this repo
- `NOTICE-ABDM.md` (25 lines): Notice: ABDM bundle shapes
- `PATTERNS_TRACKER.md` (71 lines): Patterns Tab Rebuild: Tracker (index)
- `PLAN.md` (222 lines): VibeRounds Clinical Analytics App: Implementation Plan (small chunks)
- `README.md` (446 lines): Vibe Rounds
- `case-file-spec.check.py` (60 lines)
- `code-picker-modal.check.py` (61 lines)
- `cohort-specs.check.py` (75 lines)
- `copd-dashboard.check.py` (96 lines)
- `hf-dashboard.check.py` (96 lines)
- `market-ui.check.py` (83 lines)
- `market-use.check.py` (96 lines)
- `code-picker-modal.check.sh` (15 lines)
- `db-readonly.sql` (52 lines): Vibe Rounds: SELECT-only database role for every query that runs user-written SQL (cohort criteria) and all analytics.
- `drop-disease-tables.sql` (4 lines): Optional, run once as the database owner: removes the two tables the disease / department plan created.
- `drop-pattern-tables.sql` (2 lines): NOT run automatically. Run by hand only after the owner confirms the old Patterns data is not needed.

### `connectome/`
- `PROVENANCE.json` (60 lines)

### `connectome/connectome/`
- `matcher.js` (218 lines): Shared matcher, S6.14 (program/CONNECTOME_SLICES.md in the EMR repo, docs/SLICES.md). Pure, no dependencies, no clock, no network. By code, no LLM.
- `schema.js` (427 lines): VCC-FHIR contracts: concept, package node, edge, connectome (T-010). Pure, no dependencies.
- `slice.js` (272 lines): Connectome slice contract, S6.13 (program/CONNECTOME_SLICES.md in the EMR repo, docs/SLICES.md here). Pure, no dependencies.

### `connectome/fhir/`
- `extract.js` (133 lines): FHIR R4 extraction (T-030). Pure, read-only, no dependencies. docs/FHIR-VERSIONS.md says what differs in R4B and R5.

### `connectome/marketplace/`
- `reader.js` (275 lines): VCC-FHIR Marketplace reader (T-040). Read-only. No dependencies (Node >= 18).
- `sync.js` (232 lines): VCC-FHIR Marketplace sync, the "Update" engine (T-044). No dependencies (Node >= 18).

### `connectome/slices/`
- `cohort-module-dm2-htn.slice.json` (153 lines)
- `cohort-module-dm2.slice.json` (89 lines)
- `cohort-module-htn.slice.json` (89 lines)
- `dm2-htn-signals.slice.json` (218 lines)

### `disease-modules/`
- `_template.json` (41 lines)
- `ckd.json` (62 lines)
- `dm2-htn.json` (16 lines)
- `dm2.json` (74 lines)
- `htn.json` (58 lines)

### `disease-modules/rules/`
- `ckd.rules.json` (23 lines)
- `dm2.rules.json` (36 lines)
- `htn.rules.json` (32 lines)

### `docs/`
- `CASE_COHORT_PARITY.md` (104 lines): Case app and cohort app: parity of the DM2 and HTN analytics
- `DATA_QUALITY.md` (108 lines): Data Quality Engine: design (S34.26 / DQ1)
- `DISEASE_MODULE_DESIGN.md` (35 lines): Disease Module: Design (1 page)
- `HOW_TO_ADD_A_DISEASE.md` (36 lines): How to add a disease
- `IMPORT_TRAPS.md` (19 lines): Import traps (CIO row 0b.4)
- `INSURANCE_DATA.md` (70 lines): Insurance and cost data
- `KNOWN-LIMITS.md` (28 lines): Known limits (Cohort app, v0.1.0-demo candidate)
- `PACKAGE_MAPPING.md` (79 lines): Disease profile to package format v2 (Z0 / S34.07)

### `docs/tracker/`
- `DESIGN.md` (135 lines): Patterns tracker: goal, existing code, design
- `LOG.md` (93 lines)
- `PHASE-C-CONTROL.md` (13 lines): Phase C: Chronic disease control with any LOINC test
- `PHASE-I-INSURANCE.md` (70 lines): Phase I: insurance and cost data
- `PHASE-S-SCREENING.md` (17 lines): Phase S: Preventive screening with any code, age, sex and interval
- `PHASE-U-CODES.md` (32 lines): Phase U: choose by code in the other analytics
- `PHASE0-1.md` (86 lines): Phases 0 and 1: clear old tab, shell, dictionary, terminology
- `PHASE2-BLOCKS.md` (94 lines): Phase 2: data discovery, blocks, code picker
- `PHASE3-5.md` (103 lines): Phases 3 to 5: logic, run, English to query, polish
- `REFERENCE.md` (66 lines): Order, tests, risks, P0a inventory

### `dq-copy/`
- `data-quality.js` (641 lines): Data Quality Engine, part 1: structural validation of FHIR resources (tracker row S34.27 / DQ2; design: docs/DATA_QUALITY.md section 3).
- `PROVENANCE.json` (13 lines)

### `fixtures/`
- `insurance-bundle.json` (400 lines)

### `fixtures/emr-bundles/`
- `pt-dm2-a.json` (228 lines)
- `pt-dm2htn-c.json` (388 lines)
- `pt-fever-d.json` (228 lines)
- `pt-htn-b.json` (288 lines)

### `interop/`
- `adapter.js` (89 lines): S27.03a (W158): the source adapter: capability discovery and one canonical read of one patient from any source described in registry/. PROTOTYPE. Synthetic data only. Not
- `PROVENANCE.json` (19 lines)
- `hapi.json` (49 lines)
- `vibe-emr.json` (50 lines)

### `market-copy/`
- `PROVENANCE.json` (203 lines)

### `market-copy/encyclopedia/analytics-spec/dm.hba1c-recency/`
- `0.1.0.json` (24 lines)

### `market-copy/encyclopedia/encyclopedia-element/ckd.core/`
- `0.1.0.json` (25 lines)

### `market-copy/encyclopedia/encyclopedia-element/ckd.creatinine/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/ckd.egfr/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/ckd.kidney-function/`
- `0.1.0.json` (37 lines)

### `market-copy/encyclopedia/encyclopedia-element/ckd.urine-albumin-creatinine-ratio/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.assessment-plan/`
- `0.1.0.json` (17 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.blood-pressure/`
- `0.1.0.json` (25 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.body-height/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.body-mass-index/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.body-temperature/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.body-weight/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.event-times/`
- `0.1.0.json` (17 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.examination/`
- `0.1.0.json` (17 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.fever/`
- `0.1.0.json` (34 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.fluid-balance/`
- `0.1.0.json` (31 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.presentation/`
- `0.1.0.json` (17 lines)

### `market-copy/encyclopedia/encyclopedia-element/core.vitals/`
- `0.1.0.json` (55 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.core/`
- `0.1.0.json` (25 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.fasting-glucose/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.glycaemic-monitoring/`
- `0.1.0.json` (31 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.hba1c/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.ldl-cholesterol/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.metformin/`
- `0.1.0.json` (25 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.plasma-glucose/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.total-cholesterol/`
- `0.1.0.json` (33 lines)

### `market-copy/encyclopedia/encyclopedia-element/dm.type-2-diabetes/`
- `0.1.0.json` (34 lines)

### `market-copy/encyclopedia/encyclopedia-element/htn.amlodipine/`
- `0.1.0.json` (25 lines)

### `market-copy/encyclopedia/encyclopedia-element/htn.core/`
- `0.1.0.json` (37 lines)

### `market-copy/encyclopedia/encyclopedia-element/htn.hypertension/`
- `0.1.0.json` (62 lines)

### `market-copy/encyclopedia/encyclopedia-element/htn.lisinopril/`
- `0.1.0.json` (25 lines)

### `market-copy/encyclopedia/encyclopedia-element/snake.bite/`
- `0.1.0.json` (34 lines)

### `market-copy/encyclopedia/encyclopedia-element/snake.whole-blood-clotting-time/`
- `0.1.0.json` (33 lines)

### `market-copy/scripts/`
- `analytics-spec-reader.js` (69 lines): Encyclopedia chunk 7.3 (S7.09d): the one reader the Case and Cohort apps can reuse for an analytics spec. No LLM, no network, no patient data.
- `analytics-spec-schema.js` (136 lines): Encyclopedia chunk 4.4: analytics specs, what the case and cohort apps may compute on elements. Pure, no dependencies.
- `graph-queries.js` (110 lines): Encyclopedia chunk 3.4: graph queries over the relation sets. By code and id only, no LLM, no patient data kept. Prototype, synthetic data only.
- `package-v2-schema.js` (231 lines): S25.02 (W73): package format v2, ONE schema. PROTOTYPE. Synthetic data only. Not for clinical use.
- `resolve-inbound.js` (69 lines): Encyclopedia chunk 2.3: inbound resolver, a code from any system -> element. By code only, no LLM, no network, no patient data.

### `market-copy/shared/`
- `dm2-htn.rules.json` (734 lines)

<!-- FILEMAP:END -->
Refresh after adding or moving files: `python3 <EMR>/program/tools/gen_filemap.py . ARCHITECTURE.md`.

