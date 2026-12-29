BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS patient_follow_up_notes (
  patient_id INT PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  note       TEXT,
  updated_by INT REFERENCES doctors(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE patient_follow_up_notes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON patient_follow_up_notes FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON patient_follow_up_notes FROM authenticated;
  END IF;
END $$;

COMMIT;
