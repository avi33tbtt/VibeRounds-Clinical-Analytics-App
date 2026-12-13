# Insurance and cost data

Prototype. Synthetic or de-identified data only. Amounts are descriptive and unadjusted: **not for billing, pricing or reimbursement decisions**.

## What is stored

Each import batch gets two tables next to its clinical ones. They show in the database overview and are deleted with the batch.

| Table | From | Columns |
|---|---|---|
| `fhir_coverage_<batch>` | `Coverage` | `patient_id`, `status`, `payer_type_code`, `payer_type_system`, `payer_name`, `plan_name`, `period_start`, `period_end` |
| `fhir_eob_<batch>` | `ExplanationOfBenefit`, bare `Claim` | `patient_id`, `encounter_id`, `claim_type`, `status`, `outcome`, `service_start`, `service_end`, `payer_type_code`, `billed_amount`, `allowed_amount`, `paid_amount`, `patient_amount`, `currency` |

Both also keep `fhir_resource_id`, `fhir_resource_type`, `json_content`, `ingestion_batch_id` and `imported_at`.

## Payer types

The analytics know these codes (code system `urn:vibe-rounds:payer-type`, a US-like demo scheme):

`medicare`, `medicaid`, `commercial`, `self_pay` (uninsured), `other_public`

A patient counts as uninsured when they have no coverage record, or only `self_pay` coverage.

## Import real Coverage and ExplanationOfBenefit

1. Put the resources in the same FHIR JSON Bundle or NDJSON files as the patients, or import them later under the same batch name. Synthea `payers.csv` / `claims.csv` are not read.
2. **Map payer codes first.** The app copies the code it finds and does not translate it. If `Coverage.type.coding` has the `urn:vibe-rounds:payer-type` system, that coding is used; otherwise the first one. A source code such as a US "source of payment" number is grouped as it is, and is not recognised as uninsured even when it means self-pay. To fix that, add a coding with the system above to each Coverage.
3. Import as usual (see the data-use notice in the README), then check the Coverage and Claims counts in the database overview, and the resources-skipped number.

### What is read from each resource

| Field | Source |
|---|---|
| Patient (required) | `beneficiary` (Coverage) or `patient` (claims). Without it the resource is skipped |
| Payer and plan | `payor[0].display` (else `insurer.display`); the `class` entry of type `plan` |
| Period | Coverage `period`; claim `billablePeriod`, else the item service dates |
| Claim type | `type.coding[0].code`: `institutional`, `professional`, `pharmacy`; anything else is `other` |
| Encounter | the first `item[].encounter` |
| Billed | `submitted` |
| Allowed | `eligible` (or `allowed`); else `benefit` + patient share |
| Paid | `payment.amount`, else `benefit` |
| Patient share | `copay` + `deductible` + `coinsurance` |
| Denied | `outcome` is `denied`, or a `denialreason` adjudication with nothing paid |

Amount categories are matched on `category.coding[0].code`, in `total[]` when it has the category, else summed over `item[].adjudication`. A bare `Claim` has a billed amount only, and is skipped when an ExplanationOfBenefit in the same request refers to it.

The payer type of a claim comes from its focal (else first) `insurance.coverage`: a `contained` Coverage, or a Coverage of the same patient in the batch.

## Limits

- References must be `Patient/<id>`, `Coverage/<id>`, `Encounter/<id>` or `urn:uuid:<id>`. Identifier-based and `_history` references are not resolved.
- A bare Claim and its ExplanationOfBenefit sent in separate requests are both stored; the `cl` view skips the Claim.
- Amounts in different currencies are not converted. Use one currency per batch.
- Coverage with status `entered-in-error` or `draft` is left out of the Insurance & cost analytics; `cancelled` periods still count as past coverage.

## Synthetic data

In the data generator tick the insurance checkbox, or send `insurance: true` to `POST /api/synthetic/generate`. Options: `payerMix` (`us_like`, `public`, `private`), `uninsuredPct` (under 65), `pharmacyClaims`, `currency` (default `USD`). It is off by default and only adds resources; the clinical data is unchanged. Payer rules, amounts and denial rates are invented.

## Using the data

- **Analytics tab**, category "Insurance & cost": see the table in the README. V2 and V4 only.
- **Custom analytic** (V2, V4): views `cv` (coverage) and `cl` (claims).
- **Cohort criteria**: `EXISTS (SELECT 1 FROM fhir_coverage c WHERE c.patient_id = fhir_patient.patient_id AND c.payer_type_code = 'medicare')`

## Checks

`npm run test:insurance` (import and views; needs a Postgres database) and `npm run check:insurance` (PGlite, hand-computed numbers).

The patient explorer does not yet show coverage periods or claims.
