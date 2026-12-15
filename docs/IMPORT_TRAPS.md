# Import traps (CIO row 0b.4)

> PROTOTYPE. Synthetic data only. Audit made by reading the code (2026-12-15), not by running an import.

The importer is `POST /api/import-fhir` in `server.js` (the `switch (resourceType)` in `runAll`, lines 838 to 933). It stores the **whole resource** in `json_content` and also writes a few **derived columns** (code, code system, value, unit, date) that the analytics read. A trap is marked **present** when a derived column is wrong or empty for a valid FHIR input; the original JSON is kept either way.

| # | Trap | Status | Where (`server.js`) | Effect |
|---|---|---|---|---|
| 1 | First coding only | **present** | Condition 867 to 868; Observation 876 to 877; Procedure 907; Immunization 915; MedicationStatement/Request 890; AllergyIntolerance 923 to 924 | `code` and `code_system` come from `coding[0]` only. A resource with two codings (for example SNOMED then ICD-10) gets the first one in its column, the second is only in `json_content`. If the first coding is a local code, the standard code is not seen by cohorts or patterns. Readers repeat it: `knowledge.js` 393 (`J`), 560 to 561, 1401, 1413; `analytics.js` 2832, 2846, 3819. |
| 2 | Blood-pressure components | **present** | Observation 878 (`value` from `valueQuantity` only), 879 (`unit`) | A blood-pressure panel (LOINC 85354-9) has `component[]` for systolic 8480-6 and diastolic 8462-4 and no top-level `valueQuantity`: `value` and `unit` are NULL, and the two readings are not in any column. Nothing in the importer or the analytics reads `component` (the only hit, `analytics.js` 2140, is the CHA2DS2-VASc score). The generator's default vitals write systolic and diastolic as separate Observations (`knowledge.js` 78 to 79), so they do not show it; the older invented ABDM set (`synthetic-abdm.js` 66 and 195) does write the panel with components. |
| 3 | Referenced Medication | **absent** for a Medication in the same bundle; **present** for two other forms | 889 to 890 | A `medicationReference` is resolved against the same bundle by `fullUrl`, `urn:uuid:` id or `.../id`, and the code is read from that Medication (first coding only, see trap 1). Not handled: a Medication in `contained` (the EHR fetcher handles it in `knowledge.js` 1754, the importer does not) and a Medication that arrives in another bundle or batch (the importer sends chunks, so the code is NULL). A `Medication` resource itself has no `case`, so it is not stored. |
| 4 | Document bundles | **present** (partly) | 838 to 840 (flat loop over `bundle.entry`); no check of `bundle.type` (604) | A `type: document` bundle is read as a flat list, so the clinical resources inside it are imported. Not handled: `Composition`, `DiagnosticReport`, `Practitioner`, `Medication` and any other type with no `case` are dropped without a count (`skipped` counts only errors, Coverage and claim rows); the section (which document a resource came from) and the `hiType` are lost; a bundle nested inside an entry is not unwrapped; the same Patient in every document bundle is an upsert (`ON CONFLICT`, 801), so it is not doubled. |

## Not a trap (checked)
- Reference ids: `stripRef` (line 29) removes `urn:uuid:` and `Patient/`, so the ABDM document references resolve to the patient id.
- Duplicate resources: every table upserts on `fhir_resource_id`, so a repeat is replaced, not doubled.

## Next
- 0b.5 fixes trap 1 (read every coding, keep the original codings). Traps 2 to 4 have no row yet: owner to say whether to add rows (suggested: 0b.5b components, 0b.5c contained Medication and a counted `ignored` list per type, 0b.5d keep the document section).
