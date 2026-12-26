BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS lab_result_drafts (
  id BIGSERIAL PRIMARY KEY,
  lab_order_id UUID UNIQUE REFERENCES giniflow_lab_orders(id) ON DELETE CASCADE,
  lab_case_no TEXT UNIQUE,
  rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  cleared_ids INT[] NOT NULL DEFAULT '{}',
  version UUID NOT NULL DEFAULT gen_random_uuid(),
  updated_by INT REFERENCES doctors(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lab_result_drafts_one_source CHECK (num_nonnulls(lab_order_id, lab_case_no) = 1)
);

ALTER TABLE lab_result_drafts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON lab_result_drafts FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON lab_result_drafts FROM authenticated;
  END IF;
END $$;

COMMIT;
