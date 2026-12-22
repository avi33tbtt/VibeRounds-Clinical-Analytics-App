# Phases 3 to 5: logic, run, English to query, polish

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md` (read that first; open this file only when the task needs it).


### Phase 3: Logic and query

- [x] **P6. Logic blocks and the query model** (DONE 2026-12-13, see Result below)
  - Files: `pattern-query.js` (validator, normalizer), UI canvas.
  - Do: implement the model in 3.2: AND, OR, NOT groups (drag blocks into groups, or a nested indented list on small screens), comparison editors per block, count (at least N), time relation block (within N days of, before, after) with anchor picker. Enforce depth and node limits and the mode rules (no time relation in V1/V2/V3; no date-less domain in a time relation). Undo / clear.
  - Done when: invalid trees are rejected with a message that names the node; the validator selftest covers each rule.
  - Test: `node pattern-query.js --selftest`.
  - **Result (2026-12-13).** `pattern-query.js` (`validate(model, { blocks })` returns `{ ok, errors: [{ id, message }], model }`) runs in Node and, served at `/pattern-query.js`, in the page (`window.VRQuery`). Limits: depth 6 (NOT counts as a level), 40 nodes, 200 codes per block. `window.VRBlocks.getModel()` / `validate()` give P7 its input.
  - Decisions for P7: a time relation is a field on a dated block, `time: { rel, days?, anchor }`, not a separate node. The anchor is another dated block, not under NOT, with no time relation of its own. "Index date" anchors and `same_encounter` are not built (no index date is defined). "At least N" is `at_least` on coded event blocks. Comparisons are `{ op, value }` with `value: [lo, hi]` for between (catalog ops are now lt lte gt gte eq ne between). The test picker still has no "not equal"; the model accepts `ne`.
  - Not done here: compiling and running (P7, P8); the hierarchy check stays at run time.

- [x] **P7. Create query (compile and show SQL)** (DONE 2026-12-13, see Result below)
  - Do: `POST /api/pbuilder/compile { model }` returns `{ sql, params (display only), explain }`. `explain` is a plain English paragraph generated from the model by fixed templates (no LLM), for example "Patients with type 2 diabetes (SNOMED 44054006 and its 38 descendants) who have no metformin fill and whose last HbA1c is at least 8.0%". The tab has a **Create query** button; the SQL is shown read-only in a collapsible box with a copy button. Add a **Plan check** (reuse the Readiness idea): warn when a chosen domain has few coded records in this mode.
  - Done when: the compiled SQL for each block type runs on PGlite and returns the planted patients.
  - Test: `pattern-query.js --selftest` (golden SQL strings) and `pattern-builder-check.js` (planted patients: A has dx and drug, B has dx only, C has neither).
  - **Result (2026-12-13).** `compile(model, { codes })` in `pattern-query.js`; `compileModel` and `POST /api/pbuilder/compile` in `pattern-builder.js`; checks in `pattern-compile-check.js` (part of `npm run check:pbuilder`). For P8: `compileModel(...).full` is the runnable statement (scope WITH + query), `out.params` its values.
  - Definitions chosen (review): a lab value compares only results in the chosen unit, and first / last / mean are taken among those; before / after are strictly earlier / later by date; visit, claim and gap counts include patients with none; "uninsured" means now in V4 / V5 (or on the given date) and never covered in V2 / V3; coverage gap and high-cost windows default to 365 days; readmission follows Readmission drivers, high cost follows High-cost claimants.

- [x] **P7b-a. Second compile target: cohort criteria (V1, V2, V4)** (DONE 2026-12-13, see Result below; the rest is P7b-b)
  - Why: a cohort is only a WHERE expression on the `fhir_*` tables (see gap 5), so a query meant to become a cohort must compile to that form and not to the `dx` / `ob` views.
  - Files: `pattern-query.js` (`compile(model, { target: 'criteria' })`), tests.
  - Do: compile the same model into one boolean expression for the cohort's patient table: each block becomes `EXISTS (SELECT 1 FROM fhir_diagnosis d WHERE d.patient_id = fhir_patient.patient_id AND d.code IN (...))` with the same code lists the run uses (hierarchy expansion done **now** and written as literal lists, so the cohort does not depend on the hierarchy tables); AND, OR, NOT map to AND, OR, NOT; counts use `(SELECT count(*) ...) >= N`; time relations and windows use the date columns; coverage and claims use `fhir_coverage` and `fhir_eob`. Rules the criteria guard enforces and the compiler must respect: at most 20000 characters (when a code list is too long, shorten it: ICD-10 code families as `code LIKE 'E11%'`, collapse a SNOMED list to its top concepts only if the result is identical on the data, otherwise stop with a message that names the block), no comments, no `;`, none of the forbidden words (`security.js` `FORBIDDEN`), only plain tables named `fhir_<type>` so the per-batch suffix swap works (`TABLE_REF` after I1).
  - Modes: V1 (text match), V2 and V4 compile fully. **V3 and V5**: the enrichment join is not available to a cohort expression by default; decide in this task, with a test, whether the approved `code_enrichment` text keys can be expressed in plain SQL inside `EXISTS` (the criteria guard does not forbid the table). If yes, V3 and V5 compile; if no, V3 and V5 cohorts are created as a **snapshot** (patient id list, small cohorts only, because of the 20000 character limit) and are labelled "snapshot, does not update", or the button is disabled with the reason. Log the decision.
  - Done when: for planted data, `count(run on views)` equals `count(patients matched by the criteria on the tables)` for V1, V2 and V4, for every block type including the insurance blocks and NOT groups.
  - Test: `pattern-query.js --selftest` (golden criteria strings, guard accepts them via `sqlGuard.prepareCriteria`) and `pattern-builder-check.js` (counts equal).

  - **Result P7b-a (2026-12-13).** `compileCriteria(model, { codes, asOf })` in `pattern-query.js`; `PB.compileModel(deps, body, { target: 'criteria' })` in `pattern-builder.js` returns `{ criteria, out: { criteria, explain, warnings, asOf, ... } }` and runs `sqlGuard.prepareCriteria` on it. `pattern-compile-check.js` now runs every case on the views and on the plain tables and requires the same patients (V1, V2, V4; coded blocks, lab value / first / last / mean, time relations, NOT, claims, coverage, coverage gap, utilization, death).
  - Decisions: windows, ages and "now" use the scope's data date (`asOf`) written in as a literal, so a cohort's windows do not move; descendants are written as literal code lists; a patient's records are read from the same batch table as the patient (a record in another batch for the same id is not seen, unlike the views). Scalar tests are wrapped in `COALESCE(..., FALSE)` so NOT groups behave like the run. A list that is too long is refused with a message (no automatic shortening yet).
  - Refused with a message naming the block: high-cost percent (it ranks the whole cohort), time relation with first / last / mean or with death, V3 / V5.

- [x] **P7b-b1. Criteria for V3 / V5** (DONE 2026-12-13). Decision: YES, approved `code_enrichment` text keys are plain SQL inside EXISTS (`normSql` of the record name = `text_key`, `ENRICH_OK` rule, source code wins). Tested: V3 and V5 cases in `pattern-compile-check.js` return the same patients as the run (planted record D). The cohort stays live, so it changes when decisions are approved later; if `code_enrichment` does not exist the criteria are written without it.

- [x] **P7b-b2. Criteria target, remaining parts** (DONE 2026-12-13)
  - **Result.** Abnormal lab and high-cost stay refused on purpose, with a message naming the block: both depend on figures worked out from the whole cohort (most common range, flags, percentiles, ranking), so they cannot be a test on one patient. Long lists: when the criteria exceed 20000 characters, `compileModel` rewrites ICD-10 codes as `code LIKE 'E11%'` per 3-character category, only for categories where every code of that category in the data is already in the list (checked against the scoped view); SNOMED lists are not shortened and give the "too long" message. A live cohort with `LIKE` would also match a new code of that category added later. Also fixed: the earlier too-long test passed for the wrong reason (a validator error).
  - (original plan, kept for history)
  - Do: lab "outside the reference range" (needs the Reference ranges logic as plain SQL), shorten long code lists (ICD-10 families as `LIKE`, only when the result is identical on the data), `high_cost` only if a per-patient form is found (otherwise keep the refusal and say so in the UI).
  - Done when: the same parity check passes for these cases or each one has a logged, tested refusal.
  - Test: `node pattern-builder-check.js`.

- [x] **P8. Run** (server part DONE 2026-12-13; the tab part is P8-UI below)
  - **Result.** `runModel(deps, body)` and `POST /api/pbuilder/run { model, page?, pageSize?, cohortStamp? }` in `pattern-builder.js`. One read-only transaction (`BEGIN READ ONLY`, 60 s timeout) returns total, percent of cohort, cohort size, one page of ids (page size up to 100, offset up to 10000), per-block counts (each block alone, in tree order: the funnel), the SQL, explanation, warnings, mode, enrich, asOf, elapsed ms. Groups under `MIN_CELL_FLOOR` (pathways.js, default 5) are hidden: total and ids (`hidden` message) and block counts (`hidden: true`); zero is shown. Refused with 409 when `model.cohortId` is not the active cohort or `cohortStamp` differs from its `updated_at`. `analytics.js` now passes `readPool` to the builder.
  - Tested in `pattern-compile-check.js` (planted: NOT, paging, small cells, 409s, V2 vs V3 after an approved enrichment row). AND/OR/NOT sets are covered by the compile cases.
  - (original plan, kept for history)
  - Do: `POST /api/pbuilder/run { model }` compiles, runs on the read-only pool restricted to the active cohort (`resolveScope`), with timeout and row cap, small-cell hiding, and returns: total patients, percent of cohort, a table of patient ids (paged), per-block counts (how many patients each block alone matched, so the person sees where patients drop out, a simple funnel), and the SQL used. Link each patient id to the patient explorer (existing). Show elapsed time and which mode and enrich domains were used. Re-check the active cohort at run time and refuse with a clear message if it changed since the query was created.
  - Done when: AND, OR and NOT results match hand-computed sets on the planted data; V3/V5 results change as expected when an enrichment row is approved.
  - Test: `pattern-builder-check.js`; add `npm run check:pbuilder`.

### Phase 4: English to query

- [x] **P8-UI. Run on the tab** (DONE 2026-12-13; `pattern-block-ui.js`, tests in `pattern-block-ui.test.js`. Ids open the explorer through `window.peOpen` after switching to the Analytics tab and opening `#anExplorer`: not checked in a real browser, check by hand.)
  - Do: **Run** button after Create query; results panel with total, percent, hidden message, paged patient ids linking to the patient explorer (`/api/explorer/patient`), funnel of block counts, elapsed time, mode and enrich domains used; send `model.cohortId` and `cohortStamp` (from `/api/pbuilder/context`) and show the 409 message.
  - Test: jsdom check like `pattern-block-ui.test.js`; manual in the browser.

- [x] **P8b. Create cohort from the result (owner request)** (DONE 2026-12-13)
  - **Result.** `previewCohort` / `saveCohort` in `pattern-builder.js`, `POST /api/pbuilder/cohort/preview` and `/api/pbuilder/cohort`; `cohort-store.js` is shared with `POST /api/cohorts`. Scope `narrow` = selected cohort criteria AND pattern; `whole` = pattern only, same population (explained under the ⓘ on the form). The save is refused if the criteria do not select the same patients as a fresh run. `cohorts.source_query` holds the model (cleared if the criteria are edited); Cohorts list has Open in Pattern Builder. No "keep current active" option (owner decision: the new one becomes active). Needs an active cohort bound to a population.
  - Files: `pattern-builder.js`, `pattern-builder-ui.js`, `server.js` (one column), tests.
  - Do: after a run, a **Create cohort** button with: name, description (pre-filled with the plain English explanation from P7), scope choice **Narrow the selected cohort** (default: new criteria = selected cohort criteria AND pattern criteria, same population) or **Whole population** (pattern criteria only, same population), and a preview line "N patients (same as the run)". The route `POST /api/pbuilder/cohort { model, name, description, scope }` recompiles with `target: 'criteria'` (never trusts SQL from the browser), checks it with `sqlGuard.prepareCriteria`, refuses when the count differs from a fresh run, then calls the same code path as `POST /api/cohorts` (so the cohort binds to the population, takes the cohort lock and passes `assertCriteria`). Warn before saving that the new cohort **becomes the active cohort** (that is what `POST /api/cohorts` does today) and offer "keep the current one active" as an option if the route is extended. Store where it came from: `ALTER TABLE cohorts ADD COLUMN IF NOT EXISTS source_query JSONB` (added at startup the way `population_scope` is) holding the model JSON, mode and enrich list, so the Cohorts list can show "Created from Pattern Builder" and a button **Open in Pattern Builder** that loads the model back.
  - Behaviours to state in the UI: a cohort is live (patients are matched again whenever it is used) except a V3 / V5 snapshot; the mode used when creating does not follow the Analytics tab mode (the cohort is just a patient set); deleting the source population orphans it like any other cohort.
  - Done when: the new cohort shows in Cohorts, activating it gives the same patient count in the Analytics tab and in the patient explorer, `GET /api/cohorts/:id/specs` works, and Open in Pattern Builder restores the same blocks.
  - Test: `pattern-builder-check.js` end to end (run, create, resolve through `resolveScope`, counts equal), `node --test cohort-specs-routes.test.js`.

- [x] **P9. English to query model (LLM)** (DONE 2026-12-13; UI is P10)
  - **Result.** `pattern-ask.js` (route in `pattern-builder.js`). Candidates: names matching the question first, then the most common codes per domain (capped), so drug classes can be resolved; only domain, system, code, name are sent. Unknown codes are dropped and reported; one repair try; 422 if still unusable. Needs a dictionary built for the population. Tested with a mocked model only.
  - Files: `pattern-builder.js`, `pattern-query.js` (schema), maybe a small `pattern-llm.js`.
  - Do: `POST /api/pbuilder/ask { question, mode, enrich }`:
    1. Clean the question (length and character limits, same helper as `cleanQuestion`).
    2. Look up candidate codes for terms in the question in the built dictionary (server side), and pass **only** code and display to the model.
    3. Call `askModel` with `getConfig` (key never leaves the server) with a prompt containing the block catalog, the query-model schema, the mode rules, and the candidate codes. Ask for JSON only.
    4. Parse, validate with the P6 validator, drop unknown codes and report them, one repair attempt on failure.
    5. Return `{ model, notes: ["Used SNOMED 44054006 for 'type 2 diabetes'", ...], unmatched: [...], explain }`. The UI loads it into the builder and does **not** run it.
  - Done when: with a mocked model reply, the route returns a valid model, and rejects replies with unknown block ids, unsafe fields, or too many nodes; with no key saved it gives the same "save a key in AI settings" message as the other tabs.
  - Test: `node pattern-builder.js --selftest` (mock `fetchImpl`, as `analytics.js` does).

- [x] **P10. English box in the tab** (DONE 2026-12-13)
  - **Result.** In `pattern-block-ui.js`: text box, two examples, Build from English, AI notes (codes used, unmatched terms, warnings), blocks on the canvas (Undo restores). Nothing runs by itself. Tested in jsdom; no real model call.
  - Do: text box "Describe the patients you want" with example chips (for example "Diabetic patients with HbA1c over 8 who were readmitted within 30 days", "Heart failure on an ACE inhibitor but no beta blocker"), button **Build from English**, a notes panel showing which codes were chosen and which terms were not matched, and an editable result on the canvas. Optional secondary button "Show SQL the model would write" is out of scope unless asked.
  - Done when: an English sentence produces blocks the person can change, Run works, and **Create cohort** (P8b) works on that result.
  - Test: UI smoke through `pattern-builder-check.js` HTML hooks, plus manual.

### Phase 5: Polish

- [x] **P11. Save, load and export queries**
  - Do: new table `pattern_queries` (id, name, model JSON, mode, enrich, cohort id, created by, created at) created lazily (`CREATE TABLE IF NOT EXISTS`), routes to list, save, load, delete; export and import as JSON (re-validated on import). Show "cohort changed since saved" on load.
  - Test: `pattern-builder-check.js`.

- [x] **P12. Compare modes**
  - Do: "Run in V2 and V3" or "V4 and V5" buttons that show the two counts side by side and the difference ("enrichment added N patients"), like the compare buttons on the Analytics tab.
  - Test: planted enrichment rows.

- [x] **P13. Security, audit, limits**
  - Do: audit actions `pbuilder.compile`, `pbuilder.run`, `pbuilder.ask` in `security.js` (details: counts and ids only, never the question text or patient rows); permissions as `app:access`; body size limits in `http-limits.js` for `/api/pbuilder/ask`; confirm the read-only lock still applies. Add selftest rows to `security.js`.
  - Test: `node security.js --selftest`.

- [x] **P14. Docs and cleanup**
  - Do: README section "Pattern Builder", ARCHITECTURE and about page text, CHANGES entry, add `npm run check:pbuilder` and the new selftests to the `test` script, update this tracker's snapshot.
  - Test: `npm test`.

---
