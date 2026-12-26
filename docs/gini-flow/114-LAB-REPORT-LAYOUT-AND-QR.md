# 114 — Lab report layout, verified reports and QR

Status: **built, 25 Dec 2026**. Replaces the report part of plan 95. Migration: `2027-04-04_lab_report_issue.sql`.

## Decisions

- A report is final only after **Verify & issue** (lab admin or admin, `LAB_REPORT_VERIFY`). Before that every print is watermarked, with no QR and no signature.
- The printed QR **never expires**. WhatsApp links keep their 30 days.
- The QR opens My Gini when installed, otherwise the web page with the results and an app download banner.
- A lab admin can **Stop QR** for a lost or misplaced paper. Verifying again prints a new one.

## How it works

| Part                                                   | Where                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| Layout options, limits and defaults                    | `shared/labReportLayout.js`                                   |
| Settings screen `/settings/lab/report-layout`          | `src/components/labReportLayout/`                             |
| Saved layout and images (`app_kv` keys `lab_report_*`) | `server/services/lab/labReportSettings.js`                    |
| PDF                                                    | `server/services/lab/labReportLayout.js`, `labReportDraw.js`  |
| Verify, versions, stop QR                              | `server/services/lab/labReportIssue.js`                       |
| QR and WhatsApp links                                  | `server/services/patientApp/reportLinks.js`                   |
| Landing page                                           | `src/pages/ReportLinkPage.jsx`, `server/routes/reportPage.js` |

- `lab_reports` keeps one row per verified version with a snapshot of what was printed. The public page reads the snapshot, never the live values.
- A value changed after verifying makes prints provisional again. Verifying again updates the same document, so the QR on the old paper opens the corrected report, marked as amended.
- Changing the layout does not change reports already verified.

- The defaults copy the old lab software: 0.25 inch margins, Roboto 10, 30 x 70 logo, line above and below the patient details, barcode, black lines, signatures on every page. A layout saved earlier keeps its own values.
- Case number, mobile, address and blood group are read when printing and are not stored in the report snapshot.

## Limits

- Only in-house lab orders and cases linked to a patient. Machine, outside-lab and uploaded reports are not redrawn.
- Typed values are still visible in the app before verification (plan 95, O3 is not built).
- Layout text must be in English letters: the PDF font has no other scripts.
- Phones open the app directly only when `ANDROID_CERT_SHA256S` and `IOS_TEAM_ID` are set on the server.
