BEGIN;

CREATE TABLE IF NOT EXISTS privacy_requests (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_id INTEGER NOT NULL,
  kind       TEXT NOT NULL
    CHECK (kind IN ('access', 'correction', 'deletion', 'withdraw_consent', 'complaint')),
  details    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'completed', 'rejected')),
  due_on     DATE NOT NULL,
  created_by INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS privacy_requests_status_idx ON privacy_requests (status, due_on);
CREATE INDEX IF NOT EXISTS privacy_requests_patient_idx ON privacy_requests (patient_id);

CREATE TABLE IF NOT EXISTS privacy_request_events (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id BIGINT NOT NULL REFERENCES privacy_requests(id),
  status     TEXT NOT NULL,
  note       TEXT NOT NULL,
  doctor_id  INTEGER NOT NULL,
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS privacy_request_events_idx ON privacy_request_events (request_id, id);

CREATE OR REPLACE FUNCTION privacy_request_events_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'privacy_request_events is append-only'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE OR REPLACE TRIGGER privacy_request_events_append_only
  BEFORE UPDATE OR DELETE ON privacy_request_events
  FOR EACH ROW EXECUTE FUNCTION privacy_request_events_append_only();

ALTER TABLE privacy_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON privacy_requests FROM anon, authenticated;
ALTER TABLE privacy_request_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE privacy_request_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON privacy_request_events FROM anon, authenticated;

COMMIT;
