SET LOCAL lock_timeout = '5s';

ALTER TABLE giniflow_sd_notes
  ADD COLUMN IF NOT EXISTS workup_draft    JSONB,
  ADD COLUMN IF NOT EXISTS workup_draft_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS workup_draft_by INT REFERENCES doctors(id);
