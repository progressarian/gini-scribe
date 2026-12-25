CREATE TABLE IF NOT EXISTS giniflow_cancelled_outputs (
  id           BIGSERIAL PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('lab', 'machine', 'healthray_case')),
  order_id     UUID,
  case_no      TEXT,
  visit_id     UUID,
  patient_id   INTEGER NOT NULL,
  test_names   TEXT[] NOT NULL,
  stage        TEXT,
  report_url   TEXT,
  lab_results  JSONB NOT NULL DEFAULT '[]'::jsonb,
  documents    JSONB NOT NULL DEFAULT '[]'::jsonb,
  analyzer_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  reason       TEXT,
  actor_id     INTEGER,
  actor_role   TEXT,
  archived_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((order_id IS NOT NULL) <> (case_no IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS giniflow_cancelled_outputs_order_idx
  ON giniflow_cancelled_outputs (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS giniflow_cancelled_outputs_case_idx
  ON giniflow_cancelled_outputs (case_no) WHERE case_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS giniflow_cancelled_outputs_patient_idx
  ON giniflow_cancelled_outputs (patient_id, archived_at DESC);

CREATE OR REPLACE FUNCTION giniflow_cancelled_outputs_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'giniflow_cancelled_outputs is append-only: rows cannot be changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE OR REPLACE TRIGGER giniflow_cancelled_outputs_append_only
  BEFORE UPDATE OR DELETE ON giniflow_cancelled_outputs
  FOR EACH ROW EXECUTE FUNCTION giniflow_cancelled_outputs_append_only();

ALTER TABLE giniflow_cancelled_outputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE giniflow_cancelled_outputs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON giniflow_cancelled_outputs FROM anon, authenticated;
