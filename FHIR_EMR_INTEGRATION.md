# FHIR EMR integration: what it means for this repo
> **The EMR repository is no longer available.** Mentions of it here (feed tables, programme tracker, security review) are historical; those documents cannot be opened.


> **Scope (owner 2026-12-22):** Install and run cohort analytics from the Marketplace (F01, F11). Other open rows in this repo are parked. Current work is tracked in [TRACKER.md](https://github.com/avi33tbtt/Vibe-Rounds---Marketplace/blob/main/TRACKER.md).

Date: 2026-12-08. Master plan: `PLAN.md` in the proposed repo `VibeRounds-EMR-FHIR` (file `EMR_PLAN.md` until that repo exists). If this note and the master disagree, the master wins.
These rows are **not** part of this repo's "do next" order until the owner asks for one by id.

## The idea, so it stays intact
- **FHIR stack:** new FHIR R4 EMR, VCF, VCC-FHIR, the `fhir/` part of the Marketplace, case and cohort analytics.
- **CCIS side (already there):** EMR Enhancer, Clinical Intelligence Studio, native CCIS and `ccis-market/1`.
- **Coding:** SNOMED CT for everything except LOINC for labs (and vital signs) and RxNorm for drugs.
- **Data:** the EMR is the only writer of clinical records. It feeds de-identified rows into `fhir_*_emr` tables with the analytics apps' schema.
- **UI standard:** the case and cohort analytics apps.

## Rows for this repo
This app's schema and look are the reference for the EMR. Changing a `fhir_*` column is a cross-repo change.
- [x] **EMR-1** Reserve batch suffix `emr` and `emr_<n>` (no import or delete). Done: `server.js` (`isReservedSuffix`; import and both delete routes answer 403 `BATCH_RESERVED`, `dropBatchTables` refuses as a backstop); `batch-reserved.test.js` 3/3 on PostgreSQL (`npm run test:reserved`).
- [ ] **EMR-2** Test cohorts and disease modules on EMR-shaped rows: SNOMED-only conditions, SNOMED CT vaccines, component rows, year-only birth dates.
  - Tested (`emr-rows.test.js` 6/6, `npm run test:emr-rows`): SNOMED conditions, blood pressure component rows, year-only birth dates, a cohort on `emr`. (a) Fixed: the disease modules list ingredient codes beside the tablet codes. (b) Fixed (S3.06b3): vaccination coverage counts a vaccine by its CVX code or its draft SNOMED CT code (`snomedDraft` in `knowledge.js`: influenza `46233009`, Tdap `412588001`, COVID-19 `1119349007`). These SNOMED codes are placeholders typed from memory, not checked against a release (programme S10 replaces them); only the influenza one is exercised by the EMR feed fixture.
- [x] **EMR-3** Check `vibe_readonly` can read `fhir_*_emr` and cannot reach schema `emr`. Done: `emr-readonly.test.js` 4/4 on PostgreSQL 16 (`npm run test:emr-readonly`, needs `TEST_DATABASE_URL` and `EMR_REPO_DIR`). Run the EMR's `grantFeed` for `vibe_readonly` and the app's import role. Separate gap found: secret tables created after `db-readonly.sql` ran are readable by the role.
