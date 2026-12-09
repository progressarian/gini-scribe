# 102 — Lab sample labels

Phase 1 of the Lab Bridge (`plan.md`). Every tube gets a barcode sticker at collection, so the
analyzers can later read the tube and ask Scribe which tests to run.

## What the lab sees

- **Start collection**, on a Gini order or a HealthRay case, opens **Print sample labels**.
- The dialog shows:
  - the patient's name, Health ID and case number
  - one row per tube, with a Print checkbox and the number of stickers
- Tests that no sample type covers are listed under the table. The technician picks the tube, and
  the choice is saved on that tube.
- **🏷 Print labels** in the detail panel opens the same dialog at any stage. Printing a tube a
  second time needs a reason, which is logged.
- The PDF is exactly the label size, with one page per sticker. It goes to the browser print
  dialog, which sends it to the thermal printer.

## Barcode

`case number - sample suffix`, at most `max_barcode_length` characters (13, the cobas c 311 limit).

| Source           | Case number                                                                         | Example    |
| ---------------- | ----------------------------------------------------------------------------------- | ---------- |
| HealthRay case   | `lab_cases.patient_case_no` (`G` + case no)                                         | `G22737-W` |
| Gini floor order | prefix + 5 digits from `lab_floor_case_seq`, saved on `giniflow_lab_orders.case_no` | `L00001-S` |

The floor prefix is an admin setting. It is 1–3 capital letters and is never `G`. A tube's barcode
never changes once it is made (`giniflow_lab_samples.accession_no` is unique).

## Which tube a test goes in

1. **HealthRay case:** HealthRay's own accessions (`raw_list_json.sample_accessions_new`) decide,
   matched by `case_report_id`.
2. **Gini order:** the test's own `lab_test_sample_types` row (Settings → Lab → Tests → sample
   type) wins; otherwise test → report (`labCatalog.reportIdsFor`) → `lab_report_sample_types`. A
   report can need several tubes; HOMA IR needs both Serum and Fluoride.
3. **Otherwise** the technician chooses in the dialog. The choice is saved with origin `manual` and
   kept on later refreshes. "Use this tube next time" also writes it to `lab_test_sample_types`
   (audited as `test_sample_type`) when the test is in `giniflow_test_catalog`.
4. **Moving a test** in the dialog ("Change a test's tube") stores a `manual` entry on the new tube;
   a manual placement overrides every automatic one for that case, and an emptied, never-printed
   tube is removed.

Preparing is idempotent:

- an unchanged order returns the same tubes
- a new test adds only the missing tube
- a cancelled test removes its tube only if that tube was never printed

## Settings → Lab → Sample labels (admin, lab admin: `LAB_ANALYZER_CONFIG`)

- **Label layout:** size in mm, font size, fields to print, floor case prefix, longest barcode,
  plus a live preview and a test print. The preview uses a made-up patient.
- **Sample types:** add, edit, turn off. A type can't be turned off while unprinted tubes use it,
  and a suffix that makes a barcode too long is refused.
- **Sample type for each report:** a matrix of reports against types, with a "without a sample
  type" filter.

Every change is written to `lab_catalog_audit`. Saves check `updated_at`, so two admins can't
overwrite each other.

## Data

Migration `2027-02-23_lab_sample_labels.sql`:

- `lab_sample_types`
- `lab_report_sample_types`
- `lab_test_sample_types` (migration `2027-02-27_lab_test_sample_types.sql`)
- `lab_label_settings` (one row)
- `lab_floor_case_seq`
- `giniflow_lab_orders.case_no`
- `giniflow_lab_samples`
- `lab_label_prints`

## Code

- Server:
  - `server/services/labLabels/`: `settings`, `sampleTypes`, `reportSampleTypes`, `samples`,
    `labelPdf` (pdfkit + bwip-js Code128), `audit`
  - routes in `server/routes/labLabels.js`
- Client:
  - `src/pages/labLabels/LabLabelsSettingsPage.jsx`
  - `src/components/labLabels/*`
  - `src/queries/hooks/useLabLabels.js`
  - the dialog, wired into `LabRoom.jsx`
- Tests: `e2e/lab-labels/LL01-*` (API) and `LL02-*` (screens).

## Not yet done

- Migration on production, after confirmation.
- Backfilling report → sample type from HealthRay history.
- Checking the label stock against every analyzer's barcode reader (Phase 4).
