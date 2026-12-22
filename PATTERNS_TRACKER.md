# Patterns Tab Rebuild: Tracker (index)

> **PARKED (owner 2026-12-22): do not pick tasks from this file.** All work is tracked in the EMR repo: [M19](https://github.com/avi33tbtt/Vibe-Rounds---EMR/blob/main/program/plan/M19.md). Kept as history.

Repo: https://github.com/avi33tbtt/VibeRounds-Clinical-Analytics-App

Prototype. Synthetic or de-identified data only. Not for clinical use. Every code list and threshold shipped in a block is a DEMO value until a named clinician reviews it.

## RULES FOR CLAUDE (keep this file small)

- This index must stay under ~6 KB. Read it first; then open ONLY the detail file named in the "File" column for the current task. Do not read the other `docs/tracker/` files.
- One task per session, in order. At the end: tick the box here, add ONE line (max 300 chars) at the top of `docs/tracker/LOG.md`, update the SNAPSHOT, run the task's test, commit with the task id (`P3: ...`).
- Long findings, inventories and decisions go in the detail files or `docs/`, never in this index or in the SNAPSHOT.

## SNAPSHOT

- Last task delivered: P14 (see LOG; README, about page, ARCHITECTURE, CHANGES, `npm test` additions)
- Next task: P5d (needs real Loinc.csv and clinician review) and P5e; all other Pattern Builder tasks are done
- Base commit at planning: f3b7104
- Open questions: none blocking (section "Owner decisions")

## Owner decisions (2026-12-13)

- ICD-10 is **WHO ICD-10** (not ICD-10-CM). Load it through the generic CSV format (`code,name,parent`); the NLM online server only knows ICD-10-CM, so it does not apply to ICD-10 lookups here. Block catalog and ICD-10-CM loader notes must say so.
- Synthetic insurance: **US-like payer scheme, USD** (medicare, medicaid, commercial, self_pay, other_public). Keep it changeable.
- `yauzl`: only if truly needed. Default: avoid it; use system `unzip` or `.gz` streaming, and ask the person to unzip on the server if neither works. Decided in P2d: system `unzip`, no `yauzl` (see LOG).
- **Create cohort**: the new cohort becomes **active at once** (what `POST /api/cohorts` does today); the button says so.
- Older defaults still in force: real terminology files wanted (P2d); LOINC grouping and cross-walk wanted (P5d, P5e); same online test servers as the query builder with the on/off switch (default off) plus server master switch; English box uses the tab's mode.
- P0b choices (owner did not answer, safe defaults): keep `vibe-rounds-project-patterns-approach.html` as design history; keep the `reviewer` role and `patterns:review` permission; write `drop-pattern-tables.sql` but never run it; old tables are NOT dropped.

## PENDING (blocked): P5d, P5e

- P5d waits for the owner to supply a real `Loinc.csv` (licensed) and for a named clinician to review the grouping labels; grouped results keep a "not an official LOINC hierarchy, not reviewed" warning until then. P5e must verify each idea on the real test servers first, obey the online on/off switch (default off), and only suggest codes (never add them). WHO ICD-10 vs NLM ICD-10-CM mismatch applies. Full list: `docs/tracker/PHASE2-BLOCKS.md`.

## TASKS

Legend: `[x]` done, `[ ]` open. Order and dependencies: `docs/tracker/REFERENCE.md`.

| Done | Id | One line | File |
|---|---|---|---|
| [x] | P0a | Inventory of old Patterns code | PHASE0-1 |
| [x] | P0b | Remove old Patterns code | PHASE0-1 |
| [x] | P1 | Tab shell and Selected cohort | PHASE0-1 |
| [x] | P2 | Build / refresh dictionary | PHASE0-1 |
| [x] | P2b | Terminology setup panel | PHASE0-1 |
| [x] | P2c | Enrichment codes in dictionary | PHASE0-1 |
| [x] | P2d | Safe real terminology file loader | PHASE0-1 |
| [x] | P3 | Modes V1-V5 with enrichment | PHASE0-1 |
| [x] | I0-I6 | Insurance and cost data end to end | PHASE-I-INSURANCE |
| [x] | P4a | Data discovery for hospital measures | PHASE2-BLOCKS |
| [x] | P4b | Block catalog (`pattern-blocks.js`) | PHASE2-BLOCKS |
| [x] | P5a-P5c | Shared code picker; block palette; lab values and units | PHASE2-BLOCKS |
| [ ] | P5d, P5e | LOINC groups, cross-walk and drug classes | PHASE2-BLOCKS |
| [x] | P6, P7 | Query model and logic canvas; compile to SQL | PHASE3-5 |
| [x] | P7b-a | Criteria target: V1/V2/V4, all blocks but abnormal lab and high cost | PHASE3-5 |
| [x] | P7b-b1 | Criteria target: V3/V5 | PHASE3-5 |
| [x] | P7b-b2 | Criteria target: long code lists, abnormal lab refusal | PHASE3-5 |
| [x] | P8 | Run: route `/api/pbuilder/run`, `runModel` | PHASE3-5 |
| [x] | P8-UI | Run button, results, funnel, patient links on the tab | PHASE3-5 |
| [x] | P8b | Create cohort from result | PHASE3-5 |
| [x] | P9 | English to query: server route | PHASE3-5 |
| [x] | P10 | English box on the tab | PHASE3-5 |
| [x] | P11 | Save, load, export, import queries | PHASE3-5 |
| [x] | P12 | Compare modes (V2/V3, V4/V5) | PHASE3-5 |
| [x] | P13 | Security, audit, limits | PHASE3-5 |
| [x] | P14 | Docs and cleanup | PHASE3-5 |
| [x] | C1 | Chronic disease control: custom LOINC measure (value, unit, tracking) | PHASE-C-CONTROL |
| [x] | S1 | Preventive screening: custom code, eligibility, interval | PHASE-S-SCREENING |
| [x] | U1-U7 | Choose by code in other analytics | PHASE-U-CODES |

## Detail files (`docs/tracker/`)

LOG.md (history, newest first) | DESIGN.md (goal, existing code, query model) | PHASE0-1.md | PHASE-I-INSURANCE.md | PHASE2-BLOCKS.md | PHASE3-5.md | PHASE-C-CONTROL.md | PHASE-S-SCREENING.md | PHASE-U-CODES.md | REFERENCE.md (order, tests, risks, P0a inventory)
