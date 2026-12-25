BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS lab_reports (
  id BIGSERIAL PRIMARY KEY,
  patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  lab_order_id UUID REFERENCES giniflow_lab_orders(id) ON DELETE CASCADE,
  lab_case_no TEXT,
  version INT NOT NULL CHECK (version > 0),
  fingerprint TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  document_id INT REFERENCES documents(id) ON DELETE SET NULL,
  storage_path TEXT NOT NULL,
  verified_by INT REFERENCES doctors(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lab_reports_one_source CHECK (num_nonnulls(lab_order_id, lab_case_no) = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_lab_reports_order_version
  ON lab_reports (lab_order_id, version) WHERE lab_order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lab_reports_case_version
  ON lab_reports (lab_case_no, version) WHERE lab_case_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lab_reports_document
  ON lab_reports (document_id, version DESC) WHERE document_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lab_reports_patient ON lab_reports (patient_id);

ALTER TABLE lab_reports ENABLE ROW LEVEL SECURITY;

ALTER TABLE report_share_links ALTER COLUMN expires_at DROP NOT NULL;
ALTER TABLE report_share_links ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'share';
ALTER TABLE report_share_links ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
ALTER TABLE report_share_links DROP CONSTRAINT IF EXISTS report_share_links_purpose;
ALTER TABLE report_share_links
  ADD CONSTRAINT report_share_links_purpose
  CHECK (purpose = 'print_qr' OR (purpose = 'share' AND expires_at IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS uq_report_links_live_qr
  ON report_share_links (document_id) WHERE purpose = 'print_qr' AND revoked_at IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON lab_reports FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON lab_reports FROM authenticated;
  END IF;
END $$;

COMMIT;
