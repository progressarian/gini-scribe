SET LOCAL lock_timeout = '5s';

ALTER TABLE giniflow_lab_order_tests
  ADD COLUMN IF NOT EXISTS lab_route TEXT,
  ADD COLUMN IF NOT EXISTS outside_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS outside_sent_by INT,
  ADD COLUMN IF NOT EXISTS outside_uploaded_at TIMESTAMPTZ;

ALTER TABLE giniflow_lab_order_tests DROP CONSTRAINT IF EXISTS giniflow_lab_order_tests_lab_route_check;
ALTER TABLE giniflow_lab_order_tests
  ADD CONSTRAINT giniflow_lab_order_tests_lab_route_check
  CHECK (lab_route IN ('inhouse', 'outside')) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_giniflow_lab_order_tests_outside
  ON giniflow_lab_order_tests (lab_order_id)
  WHERE lab_route = 'outside';

ALTER TABLE lab_cases ADD COLUMN IF NOT EXISTS lab_route TEXT;
ALTER TABLE lab_cases DROP CONSTRAINT IF EXISTS lab_cases_lab_route_check;
ALTER TABLE lab_cases
  ADD CONSTRAINT lab_cases_lab_route_check
  CHECK (lab_route IN ('inhouse', 'outside')) NOT VALID;

ALTER TABLE documents ADD COLUMN IF NOT EXISTS lab_side TEXT;
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_lab_side_check;
ALTER TABLE documents
  ADD CONSTRAINT documents_lab_side_check
  CHECK (lab_side IN ('inhouse', 'outside')) NOT VALID;

CREATE TABLE IF NOT EXISTS giniflow_lab_route_log (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('order', 'case')),
  ref TEXT NOT NULL,
  action TEXT NOT NULL
    CHECK (action IN ('to_outside', 'to_inhouse', 'sent_outside', 'report_added', 'report_removed')),
  tests TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  side TEXT CHECK (side IN ('inhouse', 'outside')),
  document_id INT,
  file_name TEXT,
  reason TEXT,
  actor_id INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_giniflow_lab_route_log_ref
  ON giniflow_lab_route_log (kind, ref, created_at);

ALTER TABLE giniflow_lab_route_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON giniflow_lab_route_log FROM anon, authenticated;

CREATE OR REPLACE FUNCTION giniflow_lab_route_log_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'giniflow_lab_route_log is append-only: rows cannot be changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE OR REPLACE TRIGGER giniflow_lab_route_log_append_only
  BEFORE UPDATE OR DELETE ON giniflow_lab_route_log
  FOR EACH ROW EXECUTE FUNCTION giniflow_lab_route_log_append_only();
