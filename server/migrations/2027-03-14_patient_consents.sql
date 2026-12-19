BEGIN;

CREATE TABLE IF NOT EXISTS patient_consents (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_id     INTEGER NOT NULL,
  purpose        TEXT NOT NULL CHECK (purpose IN ('care_records', 'messages')),
  status         TEXT NOT NULL CHECK (status IN ('granted', 'declined', 'withdrawn')),
  notice_version TEXT NOT NULL,
  captured_by    INTEGER NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS patient_consents_latest_idx
  ON patient_consents (patient_id, purpose, id DESC);

CREATE OR REPLACE FUNCTION patient_consents_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'patient_consents is append-only: record a new answer instead'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE OR REPLACE TRIGGER patient_consents_append_only
  BEFORE UPDATE OR DELETE ON patient_consents
  FOR EACH ROW EXECUTE FUNCTION patient_consents_append_only();

ALTER TABLE patient_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_consents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON patient_consents FROM anon, authenticated;

COMMIT;
