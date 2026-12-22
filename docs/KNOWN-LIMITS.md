# Known limits (Cohort app, v0.1.0-demo candidate)
> **The EMR repository is no longer available.** Mentions of it here (feed tables, programme tracker, security review) are historical; those documents cannot be opened.


> **PROTOTYPE. Synthetic or de-identified, ethically approved and legally permitted data only. Not for clinical use.** Written 2026-12-11 (S8.15e).

## Content
- All codes are representative demo codes (`knowledge.js`); validate against a terminology server before any real use. Real SNOMED CT files can be added in the app, but none is loaded or shipped (stage S10, on hold).
- Disease modules, analytics, reference ranges and pathways are drafts; nothing is clinically reviewed. The `htn` module has one SNOMED code beside six ICD-10 codes (S7.01 report).
- Analytics installed from the Marketplace are checked against their checksums, but are drafts until reviewed.
- Import is slow: one INSERT per resource (about 25 seconds per 1,000 synthetic patients). A full smoke run takes several minutes on 400 patients.

## AI features
- The AI researcher and pattern wording need an endpoint and key set by the person; not run against a real model in this programme (selftests use stand-ins). Output is not clinical advice.

## Security (programme review `docs/SECURITY_REVIEW_S8_14.md` in the EMR repo)
- 11 (fixed in S8.15g6b): imports (`/api/import-fhir`, `/api/init-schema`, `/api/ehr/fetch`, `/api/snomed/hierarchy/load`) need the permission `data:import` and deletes of batches and batch groups need `data:delete`; the role `reviewer` holds neither, so it gets 403. Cohort deletes are not covered.
- 12: **fixed (S8.15g5a)**: ordinary routes read at most `JSON_MAX_BYTES` (default 6 MB); the two file imports (`/api/import-fhir`, `/api/snomed/hierarchy/load`) take `IMPORT_MAX_BYTES` (default 512 MB); saved sessions keep their 100 MB cap. A signed-in user can still send 100 MB to the sessions routes.
- 13: **fixed (S8.15g5a)**: it listens on 127.0.0.1 unless `HOST` is set (0.0.0.0 on Render). If you set `HOST` to a public address, use a firewall or reverse proxy.
- 15: fixed (S8.15g6a): the database certificate is checked; `DB_SSL_CA` adds an authority, `DB_SSL_INSECURE=true` turns the check off. Not tried against a remote database.
- 16: partly fixed (S8.15g6a): CSP, frame protection, Host check (`COHORT_ALLOWED_HOSTS`, needed when the app is reached by another name). The policy allows inline script and style, and pages use `innerHTML` widely.
- 17: **fixed (S8.15g5a)**: no CORS headers are sent; the pages are served by this app.
- 18: **fixed (S8.15g5b)**: before every request to a FHIR or token address (and at each redirect, at most 3, followed by hand) the name is resolved, and a name that leads to a private, loopback, link-local, shared or reserved address is refused. A host in `EHR_ALLOWED_HOSTS` is trusted as given, and a loopback name typed by the person is still allowed. DNS may change between the check and the request. Not tried against a real FHIR server.
- 19: shares accounts, sessions and the audit log with the Case app in the stack.
- Cohort `criteria_sql` is executed as raw SQL (existing design): do not expose this app without sign-in and the read-only role.
- The owner decides in S8.15g which findings are fixed before the tags.
- 20: ABDM (Ayushman Bharat Digital Mission) test data. The synthetic generator can make ABDM FHIR R4 document bundles (Data format ABDM, API `format: "abdm"`, or the older option `abdm`; the ABDM documents are made on their own, not from the generated patients, so the Default-only options (messy, inpatient, enrich, disease modules, coding, insurance) do not apply to them until S34.16b to d, and the format makes at most 200 patients; types: OPConsultation, Prescription, DiagnosticReport, DischargeSummary, ImmunizationRecord, WellnessRecord; shapes after Nirmitee-tech/abdm-fhir-bundle-examples, MIT, see `NOTICE-ABDM.md`). They are **not validated against the NRCES profiles and not ABDM-certified**; ABHA numbers are fake (prefix 00-). Some SNOMED codes (vaccines, section codes) are demo codes not checked against a terminology server, and the WellnessRecord type is text only. The importer reads these bundles resource by resource through `POST /api/import-fhir`: the Composition, DiagnosticReport, ServiceRequest, Specimen, CarePlan, Medication and ImmunizationRecommendation resources are not stored in any analytics table, so lab reports are analysed through their Observations only. The import test needs a scratch PostgreSQL (`npm run test:abdm`).

## Tests
- `npm test` (selftests, no database) passes, about 10 seconds; the 18 root `*.test.js` files pass one by one (2026-12-11). Database-dependent checks (`npm run smoke`, `e2e:patterns`, `check:disease*`, the `*.check.py` browser checks) were not run; S3.09c (feed to Cohort) is not run.
