# Disease Module: Design (1 page)

Prototype. Synthetic or de-identified data only. Not for clinical use. All thresholds and codes are DEMO values until a named clinician reviews them.

Full plan and task tracker: `DISEASE_MODULE_PLAN_AND_TRACKER.md` (repo root).

## Idea
A disease is a **JSON profile** (data). One small generic builder (`disease-module.js`) turns a profile into catalog analytics. Adding CKD or COPD later means adding a JSON file, not code. The same JSON is what the marketplace will publish later.

```
disease-modules/dm2.json htn.json dm2-htn.json _template.json   profiles
disease-module.js         validateProfile(), loadProfiles(), SQL builders, register(helpers)
disease-sql-check.js      optional PGlite real-Postgres check with planted patients
analytics.js              ONE hook: require('./disease-module').register({ def, S, pct, ... })
index.html                small edit only: playbooks per disease (no new tab)
```

## Rules
- R1 No new tables, routes or tab. Analytics appear in the existing catalog under category "Disease: <title>".
- R2 Do not edit `knowledge.js`, `terminology.js`, `security.js`, `synthetic.js`, `db-readonly.sql` (copied by hash into the case app). New codes live in profile JSON.
- R3 Leave `diseases.js` alone (old validator, not loaded by `server.js`).
- R4 Dependency injection: `disease-module.js` never requires `analytics.js`.
- R5 Modes: V2 and V4 first (`only: ['v2','v4']`); V3/V5 follow automatically. V1 is optional (F5).
- R6 Thresholds are data (`thresholds`, each `"demo": true`). Each analytic shows a "Thresholds used (demo, clinician review needed)" section.
- R7 Cohort level only. Care gaps use `drilldown: true` for patient ids.
- R8 Analytic ids match the case app (see tracker table): `dm2_control`, `dm2_treatment`, `dm2_monitoring`, `dm2_safety`, `dm2_complications`, `htn_control`, `htn_treatment`, `htn_safety`, `htn_followup`, `dm2_htn_overlap`, plus `<key>_overview` and `<key>_care_gaps`.

## Profile shape (finalised in A2)
`schema` (`vibe-rounds-disease-module/1`), `key`, `title`, `version`, `status` (`demo`), `condition` (codes, text terms, ICD-10 pattern), `labs[]`, `drugClasses[]`, `control`, `monitoring[]`, `safety[]`, `complications[]`, `thresholds` (all numbers, `demo: true`), `analytics[]`. Combined profiles use `includes: ['dm2','htn']`.

## Analytic list
overview, control, treatment, monitoring, safety, complications, care_gaps for each disease; `dm2_htn_overlap` for the combined profile.

## Do not touch
`knowledge.js`, `terminology.js`, `security.js`, `synthetic.js`, `db-readonly.sql`, `diseases.js`. No new tables, routes or tabs.
