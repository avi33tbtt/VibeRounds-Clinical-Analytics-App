# Changes

## 2026-12-13: resolved date and end date in the patient data explorer

- **Conditions** now show a **Resolved** column: the FHIR abatement date (`abatementDateTime`, `abatementDate`, or the end of `abatementPeriod`). The Timeline and All records views add "(resolved YYYY-MM-DD)" to a condition that has one. A partial date such as `2021-06` is shown as it is; free text (`abatementString`) is never shown as a date. A dash means no resolved date in the record.
- **Medications** show an **Ends / ended** column from the dosage bounds end (`timing.repeat.boundsPeriod.end`) or the dispense validity end. Medications have no real "resolved" date in FHIR, so this is the planned or recorded end, not a confirmed stop; the Status column still says whether it was stopped.
- Read from the same row as before (`evidence.js` `detailSql`); no schema change and no new route. Check: `node evidence.js --selftest`, `npm run check:explorer` (PGlite; planted date shapes). Not looked at in a real browser. The synthetic data has no resolved conditions, so the new column shows a dash there; load FHIR with abatement dates to see it filled.

## 2026-12-13: docs and cleanup for the Pattern Builder (P14)

- **Docs:** README section "Pattern Builder" replaces the "Patterns tab" placeholder (steps, routes, safety, checks, known gaps). `about.html` no longer describes the removed pattern library (draft, reviewed, active, retired); it now explains the block builder, Run, Compare, Create cohort, saved queries and the English box. ARCHITECTURE lists the `pattern-*.js` and `terminology-files.js` modules and where to look.
- **Tests:** `npm test` now also runs `http-limits.test.js` and `check:pbuilder` (planted data in PGlite; it prints a skip message and passes if `@electric-sql/pglite` is not installed). They run before `market-rules-pack-parity.test.js`.
- **Found, not fixed (outside this task):** `market-rules-pack-parity.test.js` fails: `disease-modules/htn.json` changed (S12.11a) after the Marketplace rules pack was built. The pack has to be rebuilt in the Marketplace repo; the module file was not touched.
- Open: P5d (LOINC groups) and P5e (cross-walk, drug classes) need the real `Loinc.csv` and a clinician review.

## 2026-12-13: security, audit and limits for the Pattern Builder (P13)

- **Audit:** Ask, Compile, Run and Compare are recorded as `pbuilder.ask` (category external; it used to be `ai.request`), `pbuilder.compile`, `pbuilder.run` and `pbuilder.compare`, with counts only: mode, number of blocks, cohort id, totals, how many ids were returned. Never the question text, SQL, code lists, block settings or patient ids. A count under the minimum cell size is not logged (only "hidden"). A refused request records no details. A run without sign-in is recorded as denied.
- **Permissions:** all Pattern Builder routes, including saved queries, need only `app:access` (the reviewer role keeps it); added to the self-test.
- **Limits:** `POST /api/pbuilder/ask` takes at most 16 KB (`PBUILDER_ASK_MAX_BYTES`); the other Pattern Builder routes at most 1 MB (`PBUILDER_MAX_BYTES`, enough for a 256 KB query file); everything else keeps the old limits.
- **Read-only lock:** runs, compiles and compares still read through `readPool` in a READ ONLY transaction. Found and fixed: the new `pattern_queries` table (saved queries, P11) would have been readable by the read-only database role, which runs cohort SQL. It is now in the start-up lock list and `db-readonly.sql`, locked again right after it is made on first use, and its name is refused in cohort SQL. If your database already has the table, run `REVOKE ALL ON public.pattern_queries FROM vibe_readonly;` once, or restart the app after its first use.
- Check: `node security.js --selftest`, `node --test http-limits.test.js`, `npm run check:pbuilder`. Not tested on a real Postgres with the real `vibe_readonly` role (PGlite stands in for the role).

## 2026-12-13: compare modes (P12)

- Next to Run, a **Compare V2 and V3** button (or **Compare V4 and V5**, matching the chosen method) runs the same blocks twice, without and with enrichment, and shows both counts side by side with the difference, for example "Enrichment added 1 patient." V1 has no compare.
- The second run uses the approved enrichment codes of the ticked domains; if none is ticked, all six are used and the result says so. Counts only (no patient ids). A count under the minimum cell size is hidden, and then the difference is not shown either. The result is cleared when the query changes.
- New: `POST /api/pbuilder/compare { model, pair: "v2v3" | "v4v5" }`, `compareModes` in `pattern-builder.js`. Check: `npm run check:pbuilder` (planted enrichment row; needs `npm install --no-save @electric-sql/pglite`), `npm run test:blocks` (needs jsdom). Not tested in a real browser or on a real Postgres. Audit entry for the route comes in P13.

## 2026-12-13: save, open, export and import queries (P11)

- The Patterns tab has a "Saved queries" panel: name the query on the canvas and Save as new, or Update the one you opened; Open puts its blocks back on the canvas (Undo brings back what was there); Export downloads a `.pattern-query.json` file; Import reads one back; Delete asks twice. Each person sees only their own queries.
- A saved query holds blocks and settings only, never patient data and never a cohort id: it runs in the cohort selected when you open it. If the cohort it was saved with was changed, replaced, deleted or is not selected now, opening it shows "Cohort changed since saved" with the reason. Opening never runs the query.
- Everything is checked again on the server on save, open and import (unknown fields, wrong version or kind, invalid blocks and files over 256 KB are refused with the reason). Limit 200 saved queries per person.
- New: `pattern-saved.js` (table `pattern_queries`, made on first use; `GET/POST /api/pbuilder/queries`, `GET/DELETE /api/pbuilder/queries/:id`, `GET .../:id/export`, `POST .../import`). Check: `npm run check:pbuilder` (needs `npm install --no-save @electric-sql/pglite`), `npm run test:blocks` (needs jsdom), `node pattern-saved.js --selftest` (part of `npm test`). Not tested in a real browser or on a real Postgres. Audit entries for these routes come in P13.

## 2026-12-13: lab values and units in the Lab block (P5c)

- A lab block with a value rule needs a unit. Under the picker it shows how many patients match, how many results are in another unit (named, and not compared or converted), and how many patients never had the test (they would be kept by NOT). Nothing is sent to the server until a unit and a number are chosen.
- New option "Which result" (any, first, last, mean; V4 / V5) and "Abnormal flag only" (uses the Reference ranges tab; no new thresholds). Both take effect when queries are compiled (P7).
- New: `POST /api/snomed/lab-check`; `parseValueFilter` is exported. Check: `npm run check:pbuilder`, `npm run test:blocks`. Not tested in a real browser.

## 2026-12-13: block palette on the Patterns tab (P5b)

- The Patterns tab has a Blocks section: a palette grouped as Disease, Labs, Drugs, Procedures, Safety, Prevention, Demographic, Utilization, Hospital, Insurance and Outcome. Click a block to add it. Blocks the cohort has no data for (for example Insurance without coverage records) are greyed out with "needs data"; blocks that need dates are off in V1 and V2 / V3 as the catalog says.
- Condition, lab, medication, procedure, allergy and immunization blocks use the same code picker as the Build Code Query window: system toggles (each block opens with its own systems; your choice is remembered per domain), search with patient counts and roll-ups, hierarchy badge, and "exact only" with the reason when a system has no hierarchy (it never silently downgrades). Labs take a value and a unit taken from your data. If the dictionary for a domain is not built or is out of date, the block says "Build dictionary first" and builds it from the card.
- New: `GET /api/pbuilder/blocks`, `pattern-block-ui.js`, `defaultSystems` in `pattern-blocks.js`. Fixed: the shared picker now reads the system list the server really sends (objects), so its own system toggles work outside the modal. Checks: `npm run test:blocks`, `npm run check:pbuilder`. Blocks are kept in the page only for now; saving and running come in P6 to P8. Not tested in a real browser. Demo code lists, not clinical advice.

## 2026-12-13: your own drug pair in Polypharmacy (U7)

- Polypharmacy can check one pair of your own: choose drug A and drug B from the data, or type RxNorm code(s) for each side (at most 50 per side; no code on both sides). V2 to V5; V1 refuses.
- An extra section follows the built-in ones: patients ever prescribed both (V2/V3), or both within 90 days (V4/V5). A check section counts the records; an unknown code says "No results for drug A code" or "... drug B code". Counts under the minimum cell size are not shown.
- The built-in risky pairs and their numbers are unchanged. Check: `npm run check:pair` (needs `npm install --no-save @electric-sql/pglite`). Not tested in a browser or on a real Postgres. Demo values, not clinical advice.
- Phase U (choose by code in the other analytics, U1 to U7) is now complete.
## 2026-12-13: your own event or outcome (U6)

- Kaplan-Meier, Equity check, PICO and PECO accept a diagnosis or procedure code as the event or outcome: pick one found in the data or type code(s) (at most 50; PICO and PECO at most 20).
- Kaplan-Meier: time to the first record strictly after the first diagnosis; a death before it censors the patient. Equity check: patients with the event (V4: in the last 12 months); groups under the minimum cell size are not shown. PICO and PECO: a diagnosis or procedure outcome counted from day 91, with earlier records removed as before.
- Each adds a check section; an unknown code says "No results for this code" and never falls back. PICO has no default outcome code (PECO keeps its old default). Built-in events and numbers are unchanged. Check: `npm run check:events` (needs `npm install --no-save @electric-sql/pglite`). Not tested in a browser or on a real Postgres. Demo values, not clinical advice.

## 2026-12-13: your own allergen and drugs in Allergy profile (U5)

- Allergy profile can check any allergen against any drug: pick an allergen found in the data (or type code(s)) and type the RxNorm code(s) of the drug(s). V2 to V5; V1 has no codes and refuses.
- An extra section follows the built-in ones: patients ever prescribed the drug(s) (V2/V3), or prescribed after the allergy was recorded (V4/V5). A check section counts the records; an unknown allergen or drug code says "No results for this ... code". Groups under the minimum cell size are not shown.
- The penicillin / amoxicillin check and its numbers are unchanged. Check: `npm run check:allergy` (needs `npm install --no-save @electric-sql/pglite`). Not tested in a browser or on a real Postgres. Demo values, not clinical advice.

## 2026-12-13: your own vaccine in Vaccination coverage (U4)

- Vaccination coverage has a "Custom vaccine (by code)" choice (V2 to V5): pick a vaccine found in the data (CVX code) or type code(s) (at most 50), then set eligible sex, minimum and maximum age (whole years) and an optional condition.
- A check section counts the records with your code(s); an unknown code says "No results for this code" and never falls back to another vaccine. Groups under the minimum cell size are not shown. The COVID-19 series stays with the built-in vaccine only.
- The three built-in vaccines and their numbers are unchanged. Check: `npm run check:vaccine` (needs `npm install --no-save @electric-sql/pglite`). Not tested in a browser or on a real Postgres. Demo values, not clinical advice.

## 2026-12-13: your own measure in Guideline adherence (U3)

- Guideline adherence can add one measure of your own (LOINC test, unit, goal, optional poor threshold, optional condition) under the three built-in ones, whose numbers are unchanged. New `guideline-custom-sql-check.js` (`npm run check:guideline`, PGlite).

## 2026-12-13: choose drugs by code (U2)

- Treatment patterns and Medication adherence: pick a drug from the data or type RxNorm code(s). Medication sequence: type earlier-line and later-line code(s). Built-in drug lists and their numbers are unchanged. New `drug-codes-sql-check.js` (`npm run check:drugcodes`, PGlite).

## 2026-12-13: shared code picker, stage 1 (P5a)

- New `code-picker-ui.js` (served at `/code-picker-ui.js`) and `code-picker-ui.test.js`. The Build Code Query modal is unchanged; it still uses its own copy until stage 2.

## 2026-12-13: block catalog (P4b)

- New `pattern-blocks.js`: pure catalog of 19 pattern blocks with a validator and `describeCatalog(facts)`; `node pattern-blocks.js --selftest` is part of `npm test`. No UI or route yet.

## 2026-12-13: hospital data discovery (P4a)

- Docs only. `docs/tracker/PHASE2-BLOCKS.md` now records which Encounter elements exist (class, period, status, reasonCode, disposition, serviceType, Location, ICU) and an availability verdict for every planned block. No code changed.

## 2026-12-13: choose the condition by code (U1)

- Cost by condition, checkpoint timing, survival, PICO, PECO and comorbidity list conditions found in the data and accept typed diagnosis codes.
- Treatment patterns and medication sequence accept typed diagnosis codes for the chosen condition; their drug lists are unchanged.
- An unknown condition is now refused or reported as "No results for this code", never replaced by diabetes. Comorbidity's condition box shows in V4/V5 only, where it works.

## 2026-12-13: custom preventive screening (S1)

- Screening "Custom screening": pick from the data or type procedure, LOINC or vaccine codes; set sex, age, condition and years between screenings. V2 to V5, with a "due within 90 days" count.
- Groups under the minimum cell size are not shown. Your settings are not clinical advice.

## 2026-12-13: custom measure for Chronic disease control (C1)

- Measure "Custom (LOINC test)": pick a test found in the data or type LOINC codes, with unit, goal, optional poor-control threshold and condition. V2 to V5.
- Other units are converted only where a standard factor is known; the rest are counted as excluded. Groups under the minimum cell size are not shown. Goals you enter are not clinical advice.

## 2026-12-13: insurance and cost data (Patterns tracker I1-I6)

- FHIR `Coverage`, `ExplanationOfBenefit` and `Claim` import into new per-batch tables; cohort criteria can use `fhir_coverage` and `fhir_eob`.
- Generator option for synthetic coverage and claims (off by default).
- Views `cv` and `cl`, and eight analytics in "Insurance & cost" (V2 and V4).
- Checks: `npm run test:insurance`, `npm run check:insurance`. Docs: `docs/INSURANCE_DATA.md`.

## 2026-12-12: an installed disease brings its generator (S13.05)

- The data generator's disease checkboxes now come from the loaded disease modules that have a `generator` block (`GET /api/synthetic/diseases`), not from a fixed list. Install a module from the Marketplace (after a restart, as for any module) and its checkbox appears; switch it off or remove it and it is gone.
- `POST /api/synthetic/generate` refuses a disease key that is not offered (400, says to install it first). `true` and `false` work as before.
- Test: `node synthetic-disease.js --selftest` (a made-up disease: offered when installed, not offered without a generator block, gone when off or removed). The checkbox list was not seen in a browser.

## 2026-12-12: code query builder uses one population only
- The builder no longer prepares or counts over all batches. It works on the population chosen in "Population / Batch" on the page (read live, no need to click "View Population Details"). The builder's own Population list now has every group and batch, and no "All batches".
- Choosing a population in the builder also selects it on the page (and the other way round), so a cohort made from the generated SQL is bound to the same population.
- A prepared dictionary remembers the population it came from (`snomed_dictionary_meta.scope_key`). If it came from another population (or an older build with none), it is refreshed automatically for the chosen one, and the server refuses to expand or generate SQL from a dictionary of another population (HTTP 409).
- `/api/snomed/dictionary/build`, `/expand` and `/query/build` now require `batchId` or `batchGroup` (HTTP 400 otherwise).
- A group such as `a` now covers only `a` and `a_<number>`, not `ab_1` (same rule as `population.js`).
- New `snomed-scope.test.js` (fake database), part of `npm test`.

## 2026-12-12: CKD synthetic data (S13.03)

- New checkbox "Disease module: chronic kidney disease" makes a CKD cohort (more CKD patients, UACR, potassium, kidney drugs, safety cases, therapy inertia).
- `disease-modules/ckd.json` has a `generator` block; a profile with that block tunes its own synthetic data.
- Check: `node disease-e2e-check.js ckd`. Output without the option is unchanged.

## 2026-12-12: query builder filters lab / vital results by value and unit
- Observation rules have a "Test value" filter (>, ≥, <, ≤, =, between). Default is "Any result". A unit is required and is chosen from the units in your data.
- Matches any result ever. Results in another unit or with no unit are not compared (a warning gives the count); no conversion.
- Exclude with a value also keeps patients who never had the test.
- Knowledge graph "labs: abnormal only" now checks the unit too.

## 2026-12-12: cohort analytics follow the case app (parity)
- `disease-module.js`: control options `inclusiveEdges`, `goalInclusive`, `individualGoal`, `bandThresholds2`, `altGoal` (parameter `bpGoal` on control and care gaps). Shared by control and care gaps (`goalTools`).
- `dm2.json`: HbA1c bands `8.0 to 9.0` and `>9.0` (9.0 included in the lower band); per-patient target (relaxed by age, eGFR or coded advanced CKD); at goal = at or below. **This changes counts** compared with earlier versions.
- `htn.json`: stage by the higher of the two readings; goal 140/90 as a parameter.
- New `disease-parity-check.js` (`npm run check:disease:parity`). `docs/CASE_COHORT_PARITY.md` section 0 records the decisions.
- Still demo thresholds. No clinician has reviewed them.


# Earlier: Chunk 1 (remove disease module)

Deleted:
- diseases.js (disease profile validator and its /api/diseases routes; it was not loaded by server.js)

Edited:
- analytics.js: removed the "Disease module" analytic (id disease_module), its DISEASES list and all dm*/DM_* helpers; fixed two comments
- evidence.js: removed the 3 Disease module value checks from the smoke run
- index.html: removed disease_module from the Dashboard groups; removed its mention in the Capabilities text
- README.md: removed the Disease module section and mentions; value checks now "five"

Kept on purpose:
- drop-disease-tables.sql (lets users drop old disease_profiles / department_profiles tables)
- "By disease" plan tab in Custom analytics (replaced in Chunk 5)

Tests passed: knowledge, analytics, evidence, synthetic, research (node <file>.js --selftest)
Not run: smoke test (needs a running server and a database)

---

# Changes: Chunk 2 (save and open sessions in the database)

## 2A: sessions table and API
Edited:
- server.js: new table saved_sessions (id, name, owner_id, owner, payload JSONB, created_at, updated_at) in SCHEMA_SQL, so startup and /api/init-schema both create it; new routes GET/POST /api/sessions and GET/PUT/DELETE /api/sessions/:id, owner-only; payload capped at 100 MB in the handler
- security.js: 'saved_sessions' added to the SQL guard forbidden list so custom SQL cannot read other users' sessions

The table is named saved_sessions because `sessions` already holds sign-in tokens.
Tests: node security.js --selftest passes; routes checked with an in-memory Postgres emulator. Not run against real PostgreSQL.

## 2B: frontend saves to the API
Edited:
- index.html: "Save session" (anSessionSave) now reads existing names from GET /api/sessions, then POSTs a new session or PUTs over a same-named one. The saved payload has the same shape as before (runs, steps, decisions, cohort, population, counts). New helper ansApi(). Status text now says "to the database". Also the Capabilities sentence no longer mentions the disease module (Chunk 1).
Note: "Open saved session" and Delete still read IndexedDB until 2C, so sessions saved from 2B on will not appear in the Open panel until 2C is done.
Tests: all inline scripts in index.html pass a syntax check; re-running the patch is refused. Not tested in a browser.

## 2C: open, list, delete from the database; IndexedDB removed
Edited:
- index.html: the Open saved session panel lists from GET /api/sessions, opens through new anSessionOpenById() (GET /api/sessions/:id, then the existing anSessionOpen), and deletes with DELETE /api/sessions/:id. Removed all IndexedDB code (ANS, ansDb, ansTx, ansAll). Button tooltips and panel text now say the database.
- server.js: GET /api/sessions also returns run_count, step_count, cohort and population (read from the payload) so the list rows look as before.
Not done: the optional "import my old browser sessions" button (sessions saved in the old IndexedDB are not migrated).
Tests: node --check server.js; all inline scripts in index.html pass a syntax check; routes re-checked with the in-memory Postgres emulator. Not tested in a browser or real PostgreSQL.

New database table: saved_sessions (created automatically at startup)
New environment variables: none
Deleted files: none (see Chunk 1 above)

# Chunk 3A (drilldown data from custom run)

Edited:
- analytics.js: POST /api/analytics/custom/run accepts optional `drilldown: true`. The response then has a top-level `drilldown` field with the patient_ids behind each count (capped at 500 per group, `truncated` flag, max 200 groups). Runs a read-only companion query through the same SQL guard, inside the same read-only transaction (savepoint, so a failure never breaks the main result). Selftest extended.
- PROGRESS.md: added.

# Chunk 3B (drilldown toggle and copy for custom results)

Edited:
- index.html: "Drill-down mode" checkbox at the top of the Output section (default off). When on, custom-query runs send `drilldown: true`; each result gets an expandable list of case IDs per group with "Copy (one per line)" and "Copy (comma separated)". Off = output unchanged.

# Chunk 3C-4 (drill-down for equity check, region x payer mix, treatment patterns)

Catalog drill-down (3C) finds case IDs by rewriting a section's top-level `count(...)` SQL. Sections that count inside a CTE or a UNION could not be rewritten and showed "not available". 3C-4 adds a per-section hook for those.

Edited:
- analytics.js:
  - `S(name, title, sql, drill)` takes an optional 4th argument `{ keys, sql }`: the columns that identify a row, and a companion query (own parameter list) returning those columns plus `__dd_ids` and `__dd_n`. `DD_AGG()` builds the ID aggregate (capped at 500, same as custom runs).
  - `runSections` uses the hook when a section has one; a hook that throws only makes that section "not available". `drilldownMatch` matches on `keys` when given.
  - Drill-down added to: Equity check (V2 and V4: patients per group), Region x payer mix (V2: patients per state and payer), Treatment patterns (V1, V2 and V4 "by drug": patients per drug, plus the "ANY first-line drug" row in V1 and V2).
  - Selftest extended: hook ID count equals the displayed count, empty group, failing hook.
- No change to index.html: it already renders any section that reports drill-down.

Result (mock-pool audit of all 38 catalog analytics, 250 sections): 191 sections now have case IDs (was 182).
Left without case IDs on purpose (they are not counts of patients per group): 48 V4/V5 statistical tables (rates, curves, rankings, ratios), 8 summary tables with no FROM-level grouping, and 3 record-level coverage tables in Data quality (counts of records, not patients).
Tests: node analytics.js --selftest, knowledge, evidence, security selftests pass. Not run against real PostgreSQL or in a browser.
New database tables: none. New environment variables: none. Deleted files: none.

# Chunk 3D (keep drill-down state in sessions)

Edited:
- index.html:
  - A saved session now records the Drill-down toggle (`payload.drilldown.on`). Opening a session sets the toggle (and its checkbox) back; sessions saved before 3D have no such field and open with it off.
  - The case IDs themselves were already stored inside each saved run (the run result carries them), so nothing extra is fetched or stored for them. When a saved session or an uploaded output file is opened, the "Drill-down: case IDs by group" box (expandable groups, Copy buttons) is now drawn again for every result that has IDs.
Not changed: no server or database change (the payload is JSONB). Output JSON downloads do not store the toggle; their case IDs still show when the file is uploaded.
Tests: all 19 inline scripts in index.html pass a syntax check; the import path was checked with a small harness (re-attach called only for results). Not tested in a browser. Please try: turn drill-down on, run a custom query and one catalog analytic, Save session, clear the page, Open the session: the toggle is on and the case ID lists are back.
New database tables: none. New environment variables: none. Deleted files: none.

# Chunk 4A (custom analytics chat endpoint)

New route: `POST /api/analytics/custom/chat  { messages: [{ role: 'user' | 'assistant', content }], mode, intent: 'query' | 'plan' }`
- Uses the same model settings and key as generate/plan (`getConfig`, `askModel`); the key stays on the server. The server keeps no chat: the client sends the whole conversation each time (max 20 messages, 600 characters per user message, 12,000 in all; the last message must be from the user).
- `intent: 'query'` returns the same `{ title, explanation, sql, model }` as `/generate`, using the conversation as context. The query is checked exactly like a free-hand query, with one automatic repair, else HTTP 422.
- `intent: 'plan'` returns `{ reply, proposal: { title, explanation, sql } | null, note }`. A proposed query is only passed on if it passes the same checks (one repair); otherwise it is dropped, `proposal` is null and `note` says why, and the reply is still returned.
- The model is told the views (p, dx, ob, rx, pr, en, al, im, ref) with their columns, the rules of the chosen mode, and (V2/V4) the known codes. User turns are passed to the model as quoted data.
Edited:
- analytics.js: system prompt split into `querySystem(mode, format)` (generate unchanged); new `cleanChat`, `buildChatMessages`, `parsePlanReply`; the new route; selftests (validation, both intents, repair, dropped proposal, bad input never reaches the model).
- security.js: the chat route is audit-logged as `ai.request` (external), like generate.
Not changed: index.html (the chat screen is 4B), database, environment variables.
Tests: node analytics.js --selftest and node security.js --selftest pass. Not run against a real model or server. Try with curl once signed in, for example:
  curl -b cookies.txt -H 'content-type: application/json' -d '{"mode":"v1","intent":"plan","messages":[{"role":"user","content":"What can I ask about asthma?"}]}' http://localhost:PORT/api/analytics/custom/chat
Note: /custom/plan is not in the ai.request audit rule (only generate was); worth adding later.

# Chunk 4B (chat UI for custom analytics, "run query" mode)

Edited:
- index.html: the "Ask a question" panel is now a chat. A scrolling message list shows your questions and the assistant's answers (query title, mode tag, explanation); the input box sends on Enter (Shift+Enter = new line) and has Send and New chat buttons; a "Asking the model..." bubble shows while it works. The generated SQL still appears in the review box below with the existing "Run this query" button, so review, edit and run work as before. `customGenerate()` now calls `POST /api/analytics/custom/chat` (intent `query`) with the conversation so far, so follow-ups such as "now split that by gender" work. Only the last 19 messages are sent (server limit 20). A question that fails is given back to the input box and is not kept in the conversation. The mode used is the one chosen above, at the time of each message.
- README.md: one sentence about the chat.
Not changed: the By disease / By department / Examples tabs (Examples' "Use as my question" still fills the input). The "Help me plan" mode is 4C; chat history in saved sessions is 4D (the conversation is kept in memory only, so it is lost when the page reloads).
Tests: all inline scripts in index.html pass a syntax check; the panel and chat code were run in jsdom with a fake server call (Enter vs Shift+Enter, loading bubble, follow-up context, error hand-back, history limit, New chat). Not tested in a real browser or with a real model.
New database tables: none. New environment variables: none. Deleted files: none.

# Chunk 4C (planning assistant in the chat)

Edited:
- index.html: a mode switch above the chat input: **Run query** (as 4B) and **Help me plan**. In plan mode the message goes to `POST /api/analytics/custom/chat` with `intent: 'plan'`; the assistant's reply is shown in the chat and, when it proposes a query, the proposal (title, explanation, SQL) is shown with a **Use this query** button. The button moves the query into the usual review box (same editor, mode tag and Run button), where it can be edited and is checked again before it runs. Nothing runs by itself, and a proposal on its own never changes the editor. A proposal the server refused is not offered (the reply stays, with the server's note). Both modes share one conversation, so you can plan first and then ask for the query. The input hint and placeholder change with the mode. The editor-filling code was moved into one helper, `customShowQuery()`, used by both modes.
- README.md: one sentence about the switch.
Not changed: server code (the plan intent came with 4A). Chat history is still lost on reload until 4D.
Tests: inline scripts pass a syntax check; the chat code was run in jsdom with a fake server (plan reply with and without a proposal, Use this query fills the editor, a proposal alone does not, switching back to Run query keeps the conversation, previous 4B checks). Not tested in a real browser or with a real model.
New database tables: none. New environment variables: none. Deleted files: none.

# Chunk 4D (chat history in sessions)

Edited:
- index.html:
  - Save session now stores the chat in the session payload (`payload.chat = { msgs, log }`: the conversation sent to the model, and the drawn messages including any plan proposals; last 60 / 100 entries; error and "thinking" bubbles are not kept). A session with only a chat and no runs can now be saved.
  - Open saved session restores it (`chatRestore`, which reads the payload defensively: known roles and shapes only, text clipped to the live limits, always inserted as text, never as HTML). Sessions saved before 4D have no chat: the chat on the page is left as it is. If a chat is on the page and the session brings its own, the "replaces the runs now in Output" question also mentions the chat.
  - Restored plan proposals get their **Use this query** button back. A "Run query" answer now stores its query too, and when restored it shows **Put this query back in the editor** (the review box itself is not part of the session). Restoring never touches the editor on its own.
  - The conversation stays on the page while you work (until New chat or a reload, or until a session is opened); it is now saved only when you save a session.
Not changed: server and database (the payload is JSONB; `saved_sessions` as in Chunk 2). Output JSON downloads do not include the chat.
Tests: inline scripts pass a syntax check; jsdom round trip with a fake server (chat in both modes, snapshot as JSON, reset, restore, buttons, follow-up carries restored context, malformed and hostile payloads ignored or clipped, text never parsed as HTML). Not tested in a real browser or against a real database. Please try: chat in both modes, Save session, reload the page, Open the session.
New database tables: none. New environment variables: none. Deleted files: none.

# Chunk 5B (runnable examples: diabetes, hypertension, heart failure)
- analytics.js: `disease` field on examples; helper `diseaseSet()` generating age/sex (V2), comorbidity (V2) and new-cases-per-year (V4) queries; added Hypertension and Heart failure sets; existing diabetes and hypertension examples tagged; one selftest assertion.
- No new database tables, environment variables or deleted files.

# Chunk 5C (runnable examples: asthma, COPD, chronic kidney disease)
- analytics.js: three more diseaseSet() sets (9 queries); selftest assertion covers all six diseases.
- No new tables, environment variables or deleted files.

# Chunk 5D (disease examples run directly)
- index.html: By disease tab lists ready-made queries per disease with a Run button (loads the SQL, switches mode, runs it, drill-down honoured); AI plan kept in a collapsed section; Examples tab grouped by disease. New functions customRenderDiseaseEx, customExampleRun.
- No new tables, environment variables or deleted files.

# Disease modules and their synthetic data
- New: disease-module.js, disease-modules/ (dm2, htn, dm2-htn, template), synthetic-disease.js, disease-sql-check.js, disease-e2e-check.js, docs/HOW_TO_ADD_A_DISEASE.md.
- analytics.js registers the disease analytics; synthetic.js and the generate route take the option `disease` (off by default); index.html has playbooks, a dashboard group and a generator checkbox.
- package.json: `npm test` includes the disease-module and synthetic-disease selftests; scripts check:disease and check:disease:e2e.
- No new tables, environment variables or deleted files.

# Reference ranges (tasks A1 to B9)
- New: lab-ranges.js (shared rules, 40-row demo seed), lab-ranges.test.js.
- evidence.js: reviewer lab limits take unit, sex and age (key2 = unit|sex|age); new routes /api/lab-ranges, /api/lab-ranges/settings, /api/lab-ranges/module.js, /api/lab-units; the patient explorer returns each result's own range and flag.
- analytics.js: labFlagCtes() picks the range per result by unit, sex and age and adds the demo default; "From the data" is the default for `ranges`; new columns ref_low, ref_high, unit, applies_to in the Lab and vital summary; the engine reads the demo switch.
- index.html: Reference ranges tab (list, add, edit, delete / reset, unit suggestions, demo switch); range and source shown on the patient Labs tab.
- security.js: the demo switch route is audited as override.save.
- package.json: script test:ranges.
- No new tables or environment variables (the switch is a row in app_settings).

# Changes: reference ranges D1 and D2 (optional unit conversion, CSV import and export)

New: lab-ranges-d.test.js
Edited:
- lab-ranges.js: UNIT_CONVERT, convertAlts, convertValue, resolveRange option convert, rangesToCsv, parseRangesCsv
- analytics.js: ctx.labConvert (from app_settings); labFlagCtes adds converted copies of ranges when it is on
- evidence.js: settings route takes useConvert; GET /api/lab-ranges/export.csv; POST /api/lab-ranges/import
- security.js: audit rule for the import route
- index.html: conversion switch, CSV card, patient view passes the switch
- package.json: test:ranges runs both range test files
- README.md, CHANGES.md
