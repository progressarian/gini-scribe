# Missed note medicines: plan

## Problem

Some visits have a full HealthRay note, but the medicines in it were never saved. Visit notes shows
them as text, while the profile and the prescription are empty. The AI read failed or ran before the
treatment was written, and the visit was already marked as read, so it was never tried again.

## Who is filled

A visit is filled only when all of these are true:

- the visit is seen or completed and its note contains medicines
- the visit and its consultation have no saved medicines
- the patient has no current medicine
- there is no later attended visit or consultation
- the note was not copied from another date

## Who is never changed

- visits written or finished in Scribe, or with a prescription saved in Scribe on or after that date
- patients on the floor today or yesterday, or with medicines being entered at a station
- patients who already have any current medicine

## How

1. The reader behind `/admin/paste-prescription` reads the note. No AI is used.
2. Dry run: `node scripts/fill-missed-note-medicines.mjs` lists every patient and medicine.
3. A person compares each medicine with the note.
4. Rehearsal: the same command with patient IDs saves and then rolls back.
5. Save: add `--write`. Patient IDs are required. Each patient is one short transaction, the rules
   are checked again inside it, and a rerun skips patients already done.

Only medicines are filled. Diagnoses, tests, follow-up dates, vitals and labs are left as they are.

## Reader corrections

- `10/100/500MG` is kept whole instead of becoming `500MG`
- `AT 8 AM AND 8 PM` keeps both times
- "Injection site reactions" is no longer read as a medicine
- a line with a second dose, half tablet, course length or unread words is kept in full as the
  instruction

## Undo

Each fill writes an `audit_log` row with action `visit.note_medicines_filled` and the appointment ID.
The added medicines carry that appointment ID.

## Second pass: everything else in the note

`node scripts/fill-missed-note-details.mjs` covers visits whose medicine read was missed. It takes
appointment IDs, and works in the same dry run, rehearsal and `--write` steps.

- fills only empty fields: visit medicines, diagnoses, tests, follow-up, advice, vitals
- adds lab values dated on the visit day that are not already recorded
- replaces a current medicine only when it is older than the visit and has the same name
- never stops a medicine
- skips notes copied from another date and lists that would leave out diabetes
- does not add a weekly injection when the note does not say it is weekly

Each fill writes an `audit_log` row with action `visit.note_details_filled`, which keeps the old name,
dose and date of every medicine it replaced.

## Third pass: notes changed after they were read

Some notes were edited after the system had read them, so the profile kept the draft medicines.
`node scripts/correct-changed-note-medicines.mjs --printed=<folder>` compares the final note with the
profile. The folder holds the text of each printed prescription as `<appointment id>.txt`.

- a visit is corrected only when the printed prescription contains the same medicine lines
- doses are changed, missing medicines added, and draft medicines not in the final note stopped
- nothing is stopped when the note says to continue other treatment, unless it was replaced
- a weekly injection is not saved when the note does not say it is weekly
- a medicine that already has an older stopped record is listed for staff to stop by hand
- visits finished in Scribe are skipped

Each correction writes an `audit_log` row with action `visit.note_medicines_corrected`, which holds the
full previous medicine rows and the previous visit and consultation lists.
