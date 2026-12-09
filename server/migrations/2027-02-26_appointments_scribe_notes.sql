-- Scribe writes its own case sheet into appointments.healthray_clinical_notes
-- when HealthRay has none for the visit. Those rows carry
-- notes_read_status = 'scribe' and notes_read_hash = md5(note), so the AI
-- re-parse jobs and the "latest HealthRay visit" readers can skip them, and a
-- real HealthRay note always replaces them.
--
-- Widens the CHECK only; no data changes. Waits at most 5 seconds for the lock.
--
--   node migrations/_runOne.mjs migrations/2027-02-26_appointments_scribe_notes.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE appointments
  DROP CONSTRAINT IF EXISTS appointments_notes_read_status_check;

ALTER TABLE appointments
  ADD CONSTRAINT appointments_notes_read_status_check
  CHECK (notes_read_status IS NULL
         OR notes_read_status IN ('read', 'skipped_date_mismatch', 'empty', 'failed', 'scribe')) NOT VALID;

COMMIT;
