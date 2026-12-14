# Disease profile to package format v2 (Z0 / S34.07)

Prototype. Synthetic or de-identified data only. Not for clinical use. Docs only: no code changed. This is a proposal; S34.08 (Z1) builds it.

Read: this repo `9ccdf9c` (`disease-module.js` validator, `disease-modules/`, `market-install.js`); Studio `cc9ca98` (`docs/PACKAGE-DESIGN.md`, `docs/RULE-PACK-DESIGN.md` sections 1 to 5); CCIS `590dd54` (rule-pack shape validator); Marketplace `f7dbee7` (`install-list-schema.js`, `build-rules-pack.js`); Case `9c10db1` (`docs/IR13-STUDIO-MAPPING.md`); EMR `docs/PACKAGE_V2_DESIGN.md` (W95). **Not read:** CCIS schemas, VCC reader, Marketplace `import-fhir.js`.

## 1. Findings that decide the mapping

1. **A CCIS rule pack cannot hold these numbers.** Version 1 allows `data-quality` rules only, parameters are published with no value, and a cut-off on a single value is a `clinical-prompt`, which is blocked. So the Cohort rule pack is its own format, not a CCIS artefact.
2. **The Marketplace already carries Cohort modules** as install-list kind `disease-module`, one whole file each, and this app installs them. v2 changes what is in that entry, not the route.
3. **`vibe-rules-pack/1`** (`shared/dm2-htn.rules.json`) is a parity record derived from the modules, with codes and thresholds together. It is not an installable rule pack and stays as it is.
4. **A profile has no pathway content** (no stages, steps or entry form).

## 2. Mapping

| Profile part | Goes to |
|---|---|
| `key`, `title`, `version`, `status`, `includes`, `overlap` | profile body |
| `condition`, `labs`, `drugClasses`, `complications` (codes and words) | profile body |
| `control`, `safety` (lab, comparator, threshold **name**, message) | profile body; they name thresholds and hold no value |
| `monitoring` item, kind, code | profile body |
| `monitoring[].windowDays` (a number) | rule pack; the body names it (`window: "<name>"`) |
| `thresholds` (value, unit, loinc, demo) | rule pack, all of them |
| `control.bands` labels such as "<7.0" (numbers inside text) | rule pack, as labels beside the cut-offs |
| `analytics` | stays in the body. It names builders in this app's code, so **no CCIS analytics package** is produced |
| `generator` | stays in the body: synthetic-data settings, not clinical numbers, and the disease pack check expects it in the module (question 3) |
| pathway package | **none** is produced from a profile. One is written separately when there is pathway content |

A combined profile (`includes`) has no rule pack of its own; it uses those of the included profiles.

## 3. Shape

Body: schema `vibe-rounds-disease-module/2`, plus `rules: { id, version, checksum }` pinning exactly one rule pack.

Rule pack: `vibe-cohort-rules/1` with `id` (`<key>.rules`), `version`, `status`, `thresholds`, `windows`, `bandLabels`, and the v2 fields below.

Loader (S34.08): reads version 1 profiles as today; for version 2 it joins body and pack in memory and gives the result to the same `validateProfile` checks, so the range guard and the analytics do not change. A missing pack, a wrong checksum or an unknown threshold name refuses the module in words. It never fills in a default number. Done when: each split module gives the same joined profile as before.

**S34.08a (built):** `disease-rules.js` joins a version 2 body and `disease-modules/rules/<key>.rules.json`; `readDir` calls it. The pin checksum is `sha256:<hex>` of the pack file bytes. No module file is split yet, and an installed Marketplace module in version 2 is still refused. Added rules: pack status equals profile status; an `ai-draft` pack stays `demo`; every window must be used.

**S34.08c (built):** `market-install.js` installs a version 2 module with its rule pack (`fhir/cohort/modules/rules/<id>.rules.json`, role `disease-rules`): both are checked against the Marketplace manifest and against each other, then both copies are kept, or neither and nothing is recorded. The installed item pins the pack (`rules: { checksum }`); `activeItems` and `readInstalled` give the joined profile, so the loader checks it as before. An on item whose pack copy is missing or altered is left out and said in words. Built-in seeding of split modules is S34.08d.

**S34.08d1 (built):** seeding reads the pack: `seedDefaults` takes `{ id, bytes, rulesBytes }` for a version 2 built-in and seeds body and pack together or neither (item pins `rules`); `ensureDefaults` reads `disease-modules/rules/<id>.rules.json` beside the body. No built-in file is split yet (d3, d4).

**S34.08d2 (built):** `disease-rules.js` `readBuiltin(key, dir)` gives a built-in module as the joined profile, split or not; the tests and checks that read `disease-modules/<key>.json` raw (`market-rules-pack-parity.test.js`, `market-use.test.js`, `market-use.check.py`, `synthetic-disease.js`, `disease-rules.test.js`, `market-install-rules.test.js`) use it. `market-rules-pack-parity.test.js` still hashes the raw module files (`derivedFrom`): that changes with the split in d3. `slice-check.js` and `disease-ckd-check.js` needed no change (they read slices and use the loader).

**S34.08d3 (built):** `dm2` and `htn` are split: body in `disease-modules/<key>.json`, numbers in `disease-modules/rules/<key>.rules.json` (windows are named `d365`). The Marketplace carries both files; its catalog and install list take the pack from the module's `rules` field in the manifest. The rule pack copy in `market-copy/shared/` is rebuilt.

**S34.08d4 (built):** `ckd` is split the same way (`disease-modules/rules/ckd.rules.json`). `dm2-htn` (combined) changes to schema version 2 and has no pack of its own; it uses the packs of `dm2` and `htn`. The Marketplace imports again and carries all three packs; every built-in module now joins to the same profile as before.

**S34.09 (built):** `package-export.js` exports one built-in profile as a folder `export/v2/<key>/<version>/` (`node package-export.js <key> [--out DIR]`; check a folder with `--check <folder>`). It holds `package.json` (the manifest) and the profile files under the same paths the Marketplace uses (`fhir/cohort/modules/<key>.json`, `fhir/cohort/modules/rules/<key>.rules.json`), byte for byte what is built in. The manifest has `publisher`, `origin`, `runtime`, `compatibleApps` and `companions` (checked by the Marketplace's own v2 schema, copied to `market-copy/scripts/package-v2-schema.js`), `dataEgress` (required; only `none` is accepted for a Cohort profile), `status` (always `draft`; a profile that is not `demo` is refused), `governance` (provenance, license; no review record), the file list with sha256 and size, and one package `checksum` over that list. A combined profile (`includes`) has no pack; it links the profiles it includes as `companions`, pinned by the checksum of their body files. A profile that would be refused by the loader (missing or changed pack, unknown threshold name) is not exported, and an exported version is never overwritten. Nothing is published: the owner copies the files into the Marketplace and runs its checks (`package-export.test.js` does this on a throwaway copy: `build-install-list --check`, `coding-coverage`, `build-rules-pack --check` and the `disease-rules` check all pass). Import is S34.10.

**S34.10 (built):** `package-import.js` imports a package folder (the layout S34.09 writes) into `disease-modules/` (`node package-import.js <folder> [--dir DIR]`; `--check <folder>` says what would be refused and writes nothing). Before anything is written it runs: the manifest checks of S34.09 (the Marketplace v2 schema, `dataEgress` `none`, no capability, `compatibleApps` must include `cohort`), every file by checksum and size, no unlisted file, a body of schema version 2, body and pack joined and run through `validateProfile` (range guard included), and for a combined profile that the included profiles are already present and are the ones the package was made against (checksum). Status: a `draft` package holds a `demo` profile; a `reviewed` package holds a `reviewed` profile and must carry `governance.reviewer { name, role }`, `reviewedOn` (YYYY-MM-DD) and `scope`; an `ai-draft` origin never counts as reviewed while governance is unclear (G1, 0). An unreviewed non-demo package is refused in words. Target paths come from the profile key, never from a path in the package; both files are written or neither; a profile that is already present is never replaced. The new files are used from the next server start. Not done: pulling a package straight from a Marketplace checkout or the network (the folder is copied across by the owner, as for the export), and the admin screen (S34.11).

## 4. Package v2 fields (agrees with W95)

| Field | Value |
|---|---|
| `publisher` | `vibe-rounds` |
| `origin` | `ai-draft` for AI-written profiles, so they stay `draft` while governance is unclear (G1, 0) |
| `status` | this app's `demo` is the Marketplace's `draft`. `reviewed` needs a named reviewer, role, date and scope |
| `runtime` | `requires: []`: Cohort analytics are aggregate queries, not rule evaluation or an agent |
| `compatibleApps` | `[{ "app": "cohort" }]` |
| `dataEgress` | `none`: a module is data that runs inside this app's read-only queries (question 2) |

Type: the rule pack is **not** the v2 type `clinical-rule`. That type raises alerts and needs `rule-eval`.

## 5. What S34.08 and S34.09 must also touch

- Marketplace `import-fhir.js` and manifest: carry the rule pack as a second file, role `disease-rules`. Check first that existing readers ignore an unknown role.
- Marketplace `install-list-schema.js` refuses unknown fields: `dataEgress` needs adding, or lives only inside the files (proposed: inside the files).
- Marketplace `build-rules-pack.js`, the disease pack checker and `market-rules-pack-parity.test.js` read thresholds from the module file and must read the pack.
- This app's `market-install.js` must install body and pack together or neither.

## 6. Open questions for the owner

1. Separate `vibe-cohort-rules/1` file (proposed), or wait for CCIS to allow clinical rule packs?
2. Is `dataEgress` the two values `none` and `external`, declared per package (proposed)?
3. May `generator` numbers stay in the body, although the row says no numbers there (proposed: yes)?
