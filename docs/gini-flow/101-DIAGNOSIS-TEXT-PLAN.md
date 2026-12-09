# 101 — Diagnoses written as text

Status: **built 30 Nov 2026**. The production migration `2027-02-13_patient_diagnosis_text.sql` has
to be run before the text can be edited.

## Why

Doctors want to write diagnoses in their own format and read them back and print them the same way.
This replaces the diagnosis chips and add form on the MO station and the diagnosis chips on the
doctor consult.

## How it works

- One text box per patient, shown on the MO station and the doctor consult. Both can edit.
- Before the first save it is filled from the diagnosis list, one name per line, leaving out
  diagnoses marked Absent.
- Saving stores the text exactly, keeping earlier versions. The prescription prints that text in place
  of the numbered list, without status badges or biomarker tags. Until a first save the numbered
  list prints as before.
- Each non-empty line is also a diagnosis. A new line is added as **Present**; a deleted line is
  removed from the list; a matching line keeps its status. Leading `-`, `•` or `1.` is ignored.
  Headings and sub-points count as diagnoses too.
- Only lines that were in the text being edited can be removed. A diagnosis added elsewhere is kept
  and shown as "on the record but not in this text"; it is not printed until it is added.
- Unsaved text is saved by Save, Preview, Finalize and Ready for the doctor.

## Access

`GET /api/patients/:patientId/diagnosis-text` needs `PATIENT_CHART`; `PUT` needs `CLINICAL_WRITE`.

## Data

`patient_diagnosis_text_versions` is append-only, with the same rules as patient history. Each save
writes an `audit_log` row without the text. The patient-facing AI agent cannot read the table.
