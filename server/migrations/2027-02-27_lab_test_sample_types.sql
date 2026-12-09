CREATE TABLE IF NOT EXISTS lab_test_sample_types (
  test_id         UUID NOT NULL REFERENCES giniflow_test_catalog(id) ON DELETE CASCADE,
  sample_type_id  INT NOT NULL REFERENCES lab_sample_types(id) ON DELETE RESTRICT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (test_id, sample_type_id)
);

CREATE INDEX IF NOT EXISTS lab_test_sample_types_type_idx
  ON lab_test_sample_types (sample_type_id);

ALTER TABLE lab_catalog_audit DROP CONSTRAINT IF EXISTS lab_catalog_audit_entity_check;
ALTER TABLE lab_catalog_audit
  ADD CONSTRAINT lab_catalog_audit_entity_check
  CHECK (entity IN (
    'report', 'field', 'ranges', 'link', 'order',
    'sample_type', 'report_sample_type', 'test_sample_type', 'label_settings',
    'bridge', 'analyzer_model', 'analyzer', 'analyzer_map'
  ));

ALTER TABLE lab_sample_types ADD COLUMN IF NOT EXISTS tube_hex TEXT;
ALTER TABLE lab_sample_types DROP CONSTRAINT IF EXISTS lab_sample_types_tube_hex_check;
ALTER TABLE lab_sample_types
  ADD CONSTRAINT lab_sample_types_tube_hex_check CHECK (tube_hex IS NULL OR tube_hex ~ '^#[0-9A-F]{6}$');
