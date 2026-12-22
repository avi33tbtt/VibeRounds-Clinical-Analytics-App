# Phase C: Chronic disease control with any LOINC test

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md`.

Why: the Analytics tab analytic `chronic_control` offers only the three fixed measures in `knowledge.js` `CONTROL_MEASURES` (diabetes HbA1c < 7, hypertension systolic < 140, hyperlipidemia LDL < 100). The owner wants any test chosen by LOINC code, with value, unit and tracking over time. The three built-in measures stay as they are.

- [x] **C1. Custom measure: LOINC code, value rule, unit, tracking**
  - Files: `analytics.js` (`controlParams`, `controlBase`, `controlSummary`, the V2 / V4 functions of `chronic_control`), `knowledge.js` (reuse the LOINC picker and `lab-ranges.js` for units), `index.html` (parameter form), selftest.
  - Do: the "Measure" select gets a fourth entry "Custom (LOINC test)". Extra parameters, shown only for it: **Condition** (existing condition dropdown, optional: empty = all patients with a result), **LOINC code(s)** (comma separated, picker like the query builder), **Unit** (select from units seen in the data for that code; results in other units are counted as "unit mismatch" and not converted, unless `lab-ranges.js` has a known conversion), **Goal** (operator `<`, `<=`, `>`, `>=`, `between` and value(s)) and **Poor control** threshold (optional). Existing three measures keep their current numbers exactly.
  - Output: V2 (no dates): mean of all results per patient against the goal, as now, plus count of patients with a result and results excluded for unit. V4: latest result in the last 12 months vs goal, control rate by year, gap between tests (tracking), and per patient first-vs-last change; same sections as today.
  - Rules: only server-defined strings in SQL, LOINC codes, unit and numbers through `q.add()`; code list capped; V1 (text) is not offered for the custom measure (no code); minimum cell hiding as elsewhere; demo goals are not clinical advice.
  - Done when: a custom run for HbA1c (4548-4, %, goal < 7) gives the same V2 and V4 numbers as the built-in diabetes measure; a lab with no data says "no results for this code"; the three built-in measures are unchanged.
  - Test: `node analytics.js --selftest` (SQL builds, params validated, bad operator or code refused) plus a Postgres check against the built-in measure.
