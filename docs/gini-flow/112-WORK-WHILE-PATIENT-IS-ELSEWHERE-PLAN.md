# Work on a patient while they are at another section

## Why

Reports often arrive while the patient is at vitals, at the lab or waiting for the doctor. The MO and the doctor can now enter their data in that gap instead of waiting for the patient to come back.

## Rules

1. Opening a patient or saving never moves them. Only **Finalize** does.
2. The Chief Endocrinologist side can write from `checked_in` up to `ready_for_doctor` (`CHIEF_WORK_STATUSES` in `shared/giniflowStatus.js`).
3. The MO station is read-only once the consultant has the patient (`with_doctor`), once the prescription is finalized, or once the Chief's part of a two-doctor visit is done (`chiefMayWork` in `visitConsults.js`).
4. One MO/SD at a time. The first save on an unassigned visit puts it in that person's name. Anyone else uses **Open and move to me**.
5. At the doctor station only the assigned consultant and their MO can write. Another consultant's patient stays read-only.

## MO station

| Group | Clicking a row |
|---|---|
| Waiting for me, Missing reports | Calls the patient in, as before |
| In pipeline, Waiting on results, Waiting for the doctor | Opens the workup and leaves the patient where they are |

- A line above the workup says where the patient is. **Call in** appears there when the patient can be called.
- `POST /giniflow/stations/mo/:visitId/prepare` loads the current medicines. It changes no status and assigns nobody.
- "Passed on / closed" no longer lists patients who are still waiting for the doctor.

## Doctor station

Opening your own patient before the consult loads their current medicines first, so a medicine added early never replaces the continuing ones.

## Medicines

If nobody has edited the draft, it is matched to the chart again each time it is opened: stopped medicines drop out, changed doses update and new ones are added. Once anyone edits, adds or decides a row, the draft is left alone. A medicine removed from the draft does not come back.

## Finalizing early

Finalizing sends the patient to Prescription Explain even if vitals or a test is still open, and the journey then marks vitals as done. The Finalize dialog names what is still open.

## Tests

`e2e/giniflow/G200-work-while-patient-elsewhere.spec.js`
