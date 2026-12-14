-- WHY: "Request booking" in the patient app (doctor, scan, physio, dietitian,
-- home care) only dropped a chat message at reception. Nothing listed the
-- requests, nobody could accept one in a single place, it never reached /ghm,
-- and the app kept the status on the phone, stuck on "Received" for good.
-- WHAT: one row per request. Accepting books it on /ghm (appointment_id), so the
-- team calls and confirms before the day. requested_date is the date the
-- request is for; once accepted, a later change the patient asks for waits in
-- new_date until staff approve it, and only then does the /ghm booking move.
BEGIN;

CREATE TABLE IF NOT EXISTS app_service_requests (
  id              SERIAL PRIMARY KEY,
  patient_id      INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  service_id      TEXT NOT NULL,
  service_name    TEXT NOT NULL,
  category        TEXT,
  requested_date  DATE NOT NULL,
  new_date        DATE,
  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  appointment_id  INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  doctor_name     TEXT,
  time_slot       TEXT,
  review_note     TEXT,
  change_note     TEXT,
  decided_by      TEXT,
  decided_by_id   INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  decided_at      TIMESTAMPTZ,
  change_asked_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_service_requests_change_only_when_accepted
    CHECK (new_date IS NULL OR status = 'accepted')
);

-- One open request per patient and service until staff accept it; after that
-- the patient changes its date instead of asking again.
CREATE UNIQUE INDEX IF NOT EXISTS app_service_requests_one_pending
  ON app_service_requests (patient_id, service_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS app_service_requests_status_idx
  ON app_service_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS app_service_requests_patient_idx
  ON app_service_requests (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS app_service_requests_appointment_idx
  ON app_service_requests (appointment_id) WHERE appointment_id IS NOT NULL;

ALTER TABLE app_service_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON app_service_requests FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON app_service_requests FROM authenticated;
  END IF;
END $$;

COMMIT;
