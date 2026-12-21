BEGIN;

CREATE TABLE IF NOT EXISTS app_service_offers (
  id               SERIAL PRIMARY KEY,
  request_id       INTEGER NOT NULL REFERENCES app_service_requests(id) ON DELETE CASCADE,
  asked_date       DATE NOT NULL,
  offer_date       DATE NOT NULL,
  doctor_name      TEXT,
  time_slot        TEXT,
  visit_type       TEXT NOT NULL,
  note             TEXT,
  allow_duplicate  BOOLEAN NOT NULL DEFAULT FALSE,
  status           TEXT NOT NULL DEFAULT 'waiting'
                     CHECK (status IN ('waiting', 'accepted', 'replaced', 'cancelled',
                                       'slot_taken', 'not_booked')),
  fail_reason      TEXT,
  offered_by       TEXT,
  offered_by_id    INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  offered_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at      TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS app_service_offers_one_waiting
  ON app_service_offers (request_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS app_service_offers_request_idx
  ON app_service_offers (request_id, id DESC);

ALTER TABLE app_service_offers ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON app_service_offers FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON app_service_offers FROM authenticated;
  END IF;
END $$;

COMMIT;
