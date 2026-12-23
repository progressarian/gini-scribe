-- Places per slot that patients who missed a visit can book themselves from the
-- app. A pool of its own: NULL or 0 means the slot is not offered in the app, and
-- app self-bookings (booking_source = 'App-Self') count only against this number,
-- never against the desk's walk-in / new / follow-up / within-3-days limits.
--
-- One transaction with a short lock timeout: the ALTERs and the index build take
-- locks that block bookings while they are held, so if they cannot be had within
-- 5 seconds the whole file fails cleanly and is simply run again. SET LOCAL, not
-- SET, because the database is reached through a transaction pooler where a
-- session setting would leak to other requests.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE doctor_slot_template_hours
  ADD COLUMN IF NOT EXISTS cap_app SMALLINT CHECK (cap_app BETWEEN 0 AND 99);

ALTER TABLE doctor_slot_template_slot_caps
  ADD COLUMN IF NOT EXISTS cap_app SMALLINT CHECK (cap_app BETWEEN 0 AND 99);

ALTER TABLE doctor_slot_date_caps
  ADD COLUMN IF NOT EXISTS cap_app SMALLINT CHECK (cap_app BETWEEN 0 AND 99);

CREATE INDEX IF NOT EXISTS idx_appointments_app_self
  ON appointments (doctor_name, appointment_date)
  WHERE booking_source = 'App-Self';

COMMIT;
