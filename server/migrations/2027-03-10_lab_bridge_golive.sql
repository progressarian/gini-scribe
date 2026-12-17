BEGIN;

CREATE TABLE IF NOT EXISTS lab_sample_aliases (
  barcode     TEXT PRIMARY KEY CHECK (btrim(barcode) <> '' AND length(barcode) <= 40),
  sample_id   UUID NOT NULL REFERENCES giniflow_lab_samples(id) ON DELETE CASCADE,
  method      TEXT NOT NULL CHECK (method IN ('case_no', 'file_no', 'manual')),
  linked_by   INT REFERENCES doctors(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS lab_sample_aliases_sample_idx ON lab_sample_aliases (sample_id);

ALTER TABLE lab_analyzer_results
  ADD COLUMN IF NOT EXISTS analyzer_unit TEXT,
  ADD COLUMN IF NOT EXISTS match_method TEXT,
  ADD COLUMN IF NOT EXISTS override_reason TEXT,
  ADD COLUMN IF NOT EXISTS override_by INT REFERENCES doctors(id) ON DELETE SET NULL;

ALTER TABLE lab_analyzer_results DROP CONSTRAINT IF EXISTS lab_analyzer_results_match_method_check;
ALTER TABLE lab_analyzer_results ADD CONSTRAINT lab_analyzer_results_match_method_check
  CHECK (match_method IS NULL OR match_method IN ('label', 'case_no', 'file_no', 'manual'));

ALTER TABLE lab_analyzer_results DROP CONSTRAINT IF EXISTS lab_analyzer_results_override_check;
ALTER TABLE lab_analyzer_results ADD CONSTRAINT lab_analyzer_results_override_check
  CHECK (override_reason IS NULL OR btrim(override_reason) <> '');

ALTER TABLE lab_bridge_intake ADD COLUMN IF NOT EXISTS raw_text TEXT;
ALTER TABLE lab_bridge_intake ADD COLUMN IF NOT EXISTS resolved_note TEXT;
ALTER TABLE lab_bridge_intake ADD COLUMN IF NOT EXISTS resolved_by INT REFERENCES doctors(id);
ALTER TABLE lab_bridge_intake ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

ALTER TABLE lab_bridge_intake DROP CONSTRAINT IF EXISTS lab_bridge_intake_status_check;
ALTER TABLE lab_bridge_intake ADD CONSTRAINT lab_bridge_intake_status_check
  CHECK (status IN ('received', 'processed', 'failed', 'unreadable', 'resolved'));

CREATE INDEX IF NOT EXISTS lab_bridge_intake_attention
  ON lab_bridge_intake (received_at) WHERE status IN ('failed', 'unreadable');

ALTER TABLE lab_catalog_audit DROP CONSTRAINT IF EXISTS lab_catalog_audit_entity_check;
ALTER TABLE lab_catalog_audit
  ADD CONSTRAINT lab_catalog_audit_entity_check
  CHECK (entity IN (
    'report', 'field', 'ranges', 'link', 'order',
    'sample_type', 'report_sample_type', 'test_sample_type', 'label_settings',
    'bridge', 'analyzer_model', 'analyzer', 'analyzer_map',
    'sample_alias', 'analyzer_result', 'bridge_intake'
  ));

COMMIT;
