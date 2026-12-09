SET LOCAL lock_timeout = '5s';

ALTER TABLE diagnoses
  ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS removed_by INTEGER REFERENCES doctors(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS diagnosis_removal_history (
  id               BIGSERIAL PRIMARY KEY,
  diagnosis_row_id INTEGER NOT NULL,
  patient_id       INTEGER NOT NULL,
  label            TEXT NOT NULL,
  status           TEXT,
  action           TEXT NOT NULL CHECK (action IN ('removed', 'restored')),
  acted_by         INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  acted_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS diagnosis_removal_history_patient_idx
  ON diagnosis_removal_history (patient_id, acted_at DESC);

ALTER TABLE diagnosis_removal_history ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION diagnoses_keep_removed() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.removed_at IS NOT NULL THEN
    NEW.is_active := FALSE;
  END IF;
  IF NEW.removed_at IS DISTINCT FROM OLD.removed_at THEN
    INSERT INTO diagnosis_removal_history
      (diagnosis_row_id, patient_id, label, status, action, acted_by)
    VALUES
      (OLD.id, OLD.patient_id, OLD.label, OLD.status,
       CASE WHEN NEW.removed_at IS NULL THEN 'restored' ELSE 'removed' END,
       NEW.removed_by);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_diagnoses_keep_removed ON diagnoses;
CREATE TRIGGER trg_diagnoses_keep_removed
  BEFORE UPDATE ON diagnoses
  FOR EACH ROW EXECUTE FUNCTION diagnoses_keep_removed();
