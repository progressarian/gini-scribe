# 100 — Patient history with versions

Status: **built 30 Nov 2026**. The production migration `2027-02-11_patient_mo_history.sql` has to
be run before the section works there.

## Why

The MO asked each patient for their history again at every visit. The doctor's "Symptoms / History"
note is per visit, and the new-patient History & Examination form is first-visit only. This is one
history per patient that carries over to later visits.

## How it works

- One free-text box, up to 10,000 characters.
- Every save with changed text adds a version. Saving the same text adds nothing.
- The latest version is shown. Earlier ones are under **Earlier versions**.
- Saving over a version you have not seen is refused (`mo_history_stale`); the typed text is kept.
- On the MO station, unsaved text is kept while switching patients and is warned about on hand-over,
  finalize, preview and tab close. Leaving the station page inside the app drops it.

## Where it shows

| Screen                                   | Access        |
| ---------------------------------------- | ------------- |
| MO station, after Diagnoses              | view and edit |
| Doctor consult, above Symptoms / History | view          |
| Scribe visit page, History tab           | view          |

Internal only. It is not printed on the prescription, not on `/visit/:token`, not synced to Genie,
and the patient-facing AI agent is blocked from the table.

## Access

`GET /api/patients/:patientId/mo-history` needs `PATIENT_CHART`; `POST` needs
`GINIFLOW_STATION_MO`. An Rx MO reads only assigned patients and writes only for today's. Blocked
patients refuse writes.

## Data

`patient_mo_history_versions` is append-only: the text and time cannot be changed and rows cannot be
deleted directly. Rows move with a chart merge and are removed when the patient record is erased.
The version number is derived from the order of rows. Each save writes an `audit_log` row without
the history text.
