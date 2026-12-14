-- WHY: "Confirm visit" in the patient app only dropped a chat message at
-- reception, so /ghm callers could not see who had already confirmed and when.
-- WHAT: one row per patient per visit date, written when the patient taps
-- Confirm in the app. /ghm shows it on that day's row; a visit that moves to a
-- new date needs a fresh confirmation, because the row is keyed on the date.
BEGIN;

CREATE TABLE IF NOT EXISTS app_visit_confirmations (
  id              SERIAL PRIMARY KEY,
  patient_id      INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id  INTEGER,
  visit_date      DATE NOT NULL,
  visit_slot      TEXT,
  doctor_name     TEXT,
  confirmed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_visit_confirmations_one_per_day UNIQUE (patient_id, visit_date)
);

CREATE INDEX IF NOT EXISTS app_visit_confirmations_date_idx
  ON app_visit_confirmations (visit_date);

ALTER TABLE app_visit_confirmations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON app_visit_confirmations FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON app_visit_confirmations FROM authenticated;
  END IF;
END $$;

COMMIT;
