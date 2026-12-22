# Phase S: Preventive screening with any code, age, sex and interval

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Part of the Patterns rebuild tracker. The index is `PATTERNS_TRACKER.md`.

Why: the Analytics tab analytic `preventive_screening` offers only the two programs fixed in `knowledge.js` `SCREENINGS` (mammography women 50-74 every 2 years, colonoscopy age 45-75 every 10 years). Eligibility (`elig()` in `analytics.js`) is age and sex only, and the screening can only be a procedure code. The owner wants to define any screening the way Chronic disease control gets a custom measure (task C1): choose the code, who is eligible, and how often. The two built-in programs stay as they are.

- [x] **S1. Custom screening program: code, eligibility, interval**
  - Files: `analytics.js` (`sc`, `screenParams`, `elig`, the four functions of `preventive_screening`), `knowledge.js` (shared code picker, optional new built-ins), `index.html` (parameter form), selftest, a check in the style of `disease-sql-check.js`.
  - Do: the "Screening" select gets a last entry "Custom screening". Extra parameters, shown only for it:
    - **What counts as screened**: a *kind* (Procedure, Lab / test, Immunization) and one or more codes (procedure code, LOINC, vaccine code) from the same picker as the query builder. A patient is screened when any dated or undated record with those codes exists.
    - **Who is eligible**: sex (any, female, male), minimum and maximum age (whole years at the as-of date), and an optional **condition** (existing condition dropdown: only patients with that diagnosis are eligible; empty = nobody excluded).
    - **Interval**: recommended years between screenings (decimal allowed, 0.25 to 30), used by V4 only.
    - **Name** of the program, shown in titles.
  - Output keeps today's sections. V1 (text): not offered for the custom program (no code), same rule as C1. V2: eligible, ever screened, % screened. V4: up to date, overdue, never screened, % up to date, median years since last, screened per year, and (new) the number of **due within 90 days** so a care-gap list can be planned. Small groups are hidden as elsewhere.
  - Rules: only server-defined strings in SQL; codes, sex, ages, interval go through `q.add()` and are range-checked (age 0-120, min <= max, interval 0.25-30, code list capped at 50 codes); patients without a birth date are never eligible (as today); demo parameters are not clinical advice.
  - Done when: a custom program "Mammography, women 50-74, 2 years" gives the same V2 and V4 numbers as the built-in one on the same data; a lab-based program (for example HbA1c in adults 35-70, every 3 years) runs on lab results; an unknown code reports "no results for this code"; the two built-in programs are unchanged.
  - Test: `node analytics.js --selftest` (SQL builds, parameters validated, bad range refused) plus a PGlite or Postgres check against the built-in program.
