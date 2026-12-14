# How to add a disease

Prototype. Synthetic or de-identified data only. Not for clinical use.

**Rule: every threshold is a DEMO value until a named clinician has reviewed it.**

## Steps

1. Copy `disease-modules/_template.json` to `disease-modules/<key>.json` (the loader skips files starting with `_`).
2. Fill in `key`, `title`, condition codes and terms, labs, drug classes, control, monitoring, safety rules, complications and thresholds. Remove or replace every example value. Put numbers in `thresholds` with `"demo": true` (`windowDays` sits on each monitoring item). This is the one-file (version 1) form, which still loads. The built-in `dm2` and `htn` use version 2, where the numbers sit in `disease-modules/rules/<key>.rules.json` (`PACKAGE_MAPPING.md` section 3); editing a pack means updating the checksum pinned in its profile.
3. List the wanted analytics in `analytics`: `overview`, `control`, `treatment`, `monitoring`, `safety`, `complications`, `care_gaps` (`overlap` only for a combined profile with `includes`). `followup` has no builder yet and is skipped.
4. Validate: `node disease-module.js --selftest`. A bad profile also stops the server at startup, naming the file and the problem.
5. Restart the server. The analytics appear in the catalog under `Disease: <title>`.
6. Add the new analytic ids to `index.html`: a playbook in `DASH_PLAYBOOKS` and the `disease` group in `DASH_DOMAINS`. Without this they run from the catalog but show under "Other analytics" on the dashboard.
7. Run the playbook on a batch that has patients with the condition.

## Synthetic data

The generator option `disease` (`synthetic-disease.js`) only adds records to patients who already have the condition's **SNOMED** code. A new disease therefore needs:

- patients with that SNOMED code, which `synthetic.js` must already create (otherwise the analytics show zeros);
- possibly a `RATES` entry in `synthetic-disease.js` (drug classes, complications, exam attendance). Unlisted names use `DEFAULT_RATE`.
- for a lab with no built-in scale, `generator.typical.<lab name>` with a `median` and a `spread` (log scale); without it that lab is not generated. The lab's LOINC code also needs a plausible range in `disease-module.js`.

`npm run check:disease:e2e` checks every profile, so it will also report a new disease that has no synthetic patients.

## Clinician review checklist

- [ ] Condition codes include the right patients and exclude look-alikes (for example other types of the disease).
- [ ] Lab codes and units match the source data.
- [ ] Drug classes and their RxNorm codes are complete enough for the question.
- [ ] Goals, bands and the direction of the goal are correct.
- [ ] Monitoring items and their windows are correct.
- [ ] Each safety rule: drug class, lab, comparator, threshold, risk group and message.
- [ ] Complication codes.
- [ ] Reviewer name and date recorded before any threshold stops being marked demo.
