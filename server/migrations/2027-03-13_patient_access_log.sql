BEGIN;

CREATE TABLE IF NOT EXISTS patient_access_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  doctor_id  INTEGER NOT NULL,
  role       TEXT,
  patient_id INTEGER NOT NULL,
  section    TEXT NOT NULL,
  ip         TEXT
);

CREATE INDEX IF NOT EXISTS patient_access_log_patient_idx ON patient_access_log (patient_id, at DESC);
CREATE INDEX IF NOT EXISTS patient_access_log_doctor_idx ON patient_access_log (doctor_id, at DESC);
CREATE INDEX IF NOT EXISTS patient_access_log_at_idx ON patient_access_log (at DESC);

CREATE OR REPLACE FUNCTION patient_access_log_protect()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.at < NOW() - INTERVAL '1 year' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'patient_access_log is append-only: rows are kept for at least one year'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE OR REPLACE TRIGGER patient_access_log_protect
  BEFORE UPDATE OR DELETE ON patient_access_log
  FOR EACH ROW EXECUTE FUNCTION patient_access_log_protect();

ALTER TABLE patient_access_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_access_log FORCE ROW LEVEL SECURITY;
REVOKE ALL ON patient_access_log FROM anon, authenticated;

COMMIT;
