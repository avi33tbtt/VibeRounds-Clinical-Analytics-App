# Order, tests, risks, P0a inventory

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md` (read that first; open this file only when the task needs it).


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
