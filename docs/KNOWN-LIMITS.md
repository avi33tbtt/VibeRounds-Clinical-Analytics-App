# Known limits (Cohort app, v0.1.0-demo candidate)

> **PROTOTYPE. Synthetic or de-identified, ethically approved and legally permitted data only. Not for clinical use.** Written 2026-12-11 (S8.15e).

## Content
- All codes are representative demo codes (`knowledge.js`); validate against a terminology server before any real use. Real SNOMED CT files can be added in the app, but none is loaded or shipped (stage S10, on hold).
- Disease modules, analytics, reference ranges and pathways are drafts; nothing is clinically reviewed. The `htn` module has one SNOMED code beside six ICD-10 codes (S7.01 report).
- Analytics installed from the Marketplace are checked against their checksums, but are drafts until reviewed.
- Import is slow: one INSERT per resource (about 25 seconds per 1,000 synthetic patients). A full smoke run takes several minutes on 400 patients.

## AI features
- The AI researcher and pattern wording need an endpoint and key set by the person; not run against a real model in this programme (selftests use stand-ins). Output is not clinical advice.

## Security (programme review `docs/SECURITY_REVIEW_S8_14.md` in the EMR repo)
- 11: the role `reviewer` can reach almost everything, including deleting batches and batch groups, without the import password.
- 12: the global JSON limit is 10 GB (`server.js`), enough for a signed-in user to exhaust memory.
- 13: started on its own it listens on every network address; the stack holds it to this machine. Otherwise use a firewall or reverse proxy.
- 15: with a remote database over TLS the server certificate is not checked.
- 16: no Content-Security-Policy or frame protection; no Host header check; pages use `innerHTML` widely.
- 17: `Access-Control-Allow-Origin: *` on every route (cookies are not sent with it).
- 18: the FHIR server fetch accepts private-network addresses unless `EHR_ALLOWED_HOSTS` is set.
- 19: shares accounts, sessions and the audit log with the Case app in the stack.
- Cohort `criteria_sql` is executed as raw SQL (existing design): do not expose this app without sign-in and the read-only role.
- The owner decides in S8.15g which findings are fixed before the tags.

## Tests
- `npm test` (selftests, no database) passes, about 10 seconds; the 18 root `*.test.js` files pass one by one (2026-12-11). Database-dependent checks (`npm run smoke`, `e2e:patterns`, `check:disease*`, the `*.check.py` browser checks) were not run; S3.09c (feed to Cohort) is not run.
