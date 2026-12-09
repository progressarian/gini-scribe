SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS medical_certificates (
  id               SERIAL PRIMARY KEY,
  patient_id       INTEGER NOT NULL REFERENCES patients(id),
  visit_id         UUID REFERENCES giniflow_visits(id) ON DELETE SET NULL,
  doctor_id        INTEGER NOT NULL REFERENCES doctors(id),
  cert_type        TEXT NOT NULL CHECK (cert_type IN ('sick_leave', 'fitness', 'custom')),
  title            TEXT NOT NULL,
  body             TEXT NOT NULL,
  diagnosis        TEXT,
  from_date        DATE,
  to_date          DATE,
  resume_date      DATE,
  patient_snapshot JSONB NOT NULL,
  doctor_snapshot  JSONB NOT NULL,
  issued_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT medical_certificates_leave_range
    CHECK (from_date IS NULL OR to_date IS NULL OR to_date >= from_date)
);

CREATE INDEX IF NOT EXISTS medical_certificates_patient_idx
  ON medical_certificates (patient_id, issued_at DESC);

ALTER TABLE medical_certificates ENABLE ROW LEVEL SECURITY;
