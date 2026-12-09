ALTER TABLE giniflow_rx_items ADD COLUMN IF NOT EXISTS hold_until TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'giniflow_rx_items_hold_until_check'
  ) THEN
    ALTER TABLE giniflow_rx_items
      ADD CONSTRAINT giniflow_rx_items_hold_until_check
      CHECK (hold_until IS NULL OR hold_until IN ('date', 'next_visit', 'indefinite'));
  END IF;
END;
$$;

UPDATE giniflow_rx_items
   SET hold_until = 'date'
 WHERE change_type = 'paused' AND resume_on IS NOT NULL AND hold_until IS NULL;

CREATE TABLE IF NOT EXISTS medication_deletions (
  id             BIGSERIAL PRIMARY KEY,
  medication_id  INTEGER     NOT NULL,
  patient_id     INTEGER     NOT NULL,
  medicine_name  TEXT        NOT NULL,
  visit_id       UUID,
  rx_item_id     UUID,
  deleted_by     INTEGER     REFERENCES doctors(id) ON DELETE SET NULL,
  deleted_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  medication     JSONB       NOT NULL,
  collections    JSONB       NOT NULL DEFAULT '[]'::jsonb,
  outcomes       JSONB       NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS medication_deletions_patient_idx
  ON medication_deletions (patient_id, deleted_at DESC);
CREATE INDEX IF NOT EXISTS medication_deletions_medication_idx
  ON medication_deletions (medication_id);

CREATE OR REPLACE FUNCTION medication_deletions_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'medication_deletions is append-only: rows cannot be changed or deleted'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE OR REPLACE TRIGGER medication_deletions_append_only
  BEFORE UPDATE OR DELETE ON medication_deletions
  FOR EACH ROW EXECUTE FUNCTION medication_deletions_append_only();

ALTER TABLE medication_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE medication_deletions FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON medication_deletions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON medication_deletions FROM authenticated;
  END IF;
END;
$$;
