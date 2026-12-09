SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS patient_mo_history_versions (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_id  INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  body        TEXT NOT NULL CHECK (body ~ '\S'),
  created_by  INT REFERENCES doctors(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_mo_history_versions_patient
  ON patient_mo_history_versions (patient_id, id DESC);

CREATE OR REPLACE FUNCTION patient_mo_history_versions_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'patient_mo_history_versions is append-only: versions cannot be changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE OR REPLACE TRIGGER patient_mo_history_versions_append_only
  BEFORE UPDATE OF body, created_at OR DELETE ON patient_mo_history_versions
  FOR EACH ROW EXECUTE FUNCTION patient_mo_history_versions_append_only();

ALTER TABLE patient_mo_history_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_mo_history_versions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON patient_mo_history_versions FROM anon, authenticated;
