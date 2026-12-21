BEGIN;

CREATE TABLE IF NOT EXISTS lab_test_machines (
  test_id     UUID PRIMARY KEY REFERENCES giniflow_test_catalog(id) ON DELETE CASCADE,
  model_ids   INT[] NOT NULL DEFAULT '{}' CHECK (array_position(model_ids, NULL) IS NULL),
  updated_by  INT REFERENCES doctors(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lab_case_test_machines (
  case_no     TEXT NOT NULL,
  test_name   TEXT NOT NULL,
  model_ids   INT[] NOT NULL DEFAULT '{}' CHECK (array_position(model_ids, NULL) IS NULL),
  chosen_by   INT REFERENCES doctors(id) ON DELETE SET NULL,
  chosen_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (case_no, test_name)
);

CREATE TABLE IF NOT EXISTS lab_analyzer_order_requests (
  id              BIGSERIAL PRIMARY KEY,
  analyzer_id     INT NOT NULL REFERENCES lab_analyzers(id) ON DELETE CASCADE,
  accession_no    TEXT NOT NULL,
  sample_id       UUID REFERENCES giniflow_lab_samples(id) ON DELETE SET NULL,
  found           BOOLEAN NOT NULL,
  host_codes      TEXT[] NOT NULL DEFAULT '{}',
  test_names      TEXT[] NOT NULL DEFAULT '{}',
  unrouted_tests  TEXT[] NOT NULL DEFAULT '{}',
  is_repeat       BOOLEAN NOT NULL DEFAULT FALSE,
  requested_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS lab_analyzer_order_requests_day
  ON lab_analyzer_order_requests (requested_at DESC);
CREATE INDEX IF NOT EXISTS lab_analyzer_order_requests_tube
  ON lab_analyzer_order_requests (sample_id, analyzer_id, requested_at DESC);

ALTER TABLE lab_catalog_audit DROP CONSTRAINT IF EXISTS lab_catalog_audit_entity_check;
ALTER TABLE lab_catalog_audit
  ADD CONSTRAINT lab_catalog_audit_entity_check
  CHECK (entity IN (
    'report', 'field', 'ranges', 'link', 'order',
    'sample_type', 'report_sample_type', 'test_sample_type', 'label_settings',
    'bridge', 'analyzer_model', 'analyzer', 'analyzer_map',
    'sample_alias', 'analyzer_result', 'bridge_intake', 'test_machine'
  ));

COMMIT;
