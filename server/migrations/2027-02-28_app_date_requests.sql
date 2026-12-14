-- WHY: "Change date" in the patient app used to drop a chat message at reception.
-- Nobody could approve it in one place, the date never moved in /ghm or the
-- lab's home plan, and the patient never heard back.
-- WHAT: one row per request. kind 'visit' moves the preferred date on /ghm,
-- kind 'lab' moves the home-collection date (collection 'home') or the doctor's
-- "Lab tests at Gini" date (collection 'hospital'). from_date is the date the
-- app showed, read on the server when the request was made.
BEGIN;

CREATE TABLE IF NOT EXISTS app_date_requests (
  id              SERIAL PRIMARY KEY,
  patient_id      INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('visit', 'lab')),
  appointment_id  INTEGER,
  visit_id        UUID,
  collection      TEXT CHECK (collection IN ('home', 'hospital')),
  from_date       DATE,
  requested_date  DATE NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  review_note     TEXT,
  decided_by      TEXT,
  decided_by_id   INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  applied_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_date_requests_lab_collection
    CHECK ((kind = 'lab') = (collection IS NOT NULL))
);

-- A patient has at most one open request per kind; a new one replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS app_date_requests_one_pending
  ON app_date_requests (patient_id, kind) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS app_date_requests_status_idx
  ON app_date_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS app_date_requests_appointment_idx
  ON app_date_requests (appointment_id) WHERE appointment_id IS NOT NULL;

ALTER TABLE app_date_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON app_date_requests FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON app_date_requests FROM authenticated;
  END IF;
END $$;

COMMIT;
