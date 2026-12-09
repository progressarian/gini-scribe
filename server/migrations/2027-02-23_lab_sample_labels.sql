CREATE TABLE IF NOT EXISTS lab_sample_types (
  id                        SERIAL PRIMARY KEY,
  name                      TEXT NOT NULL CHECK (btrim(name) <> ''),
  suffix                    TEXT NOT NULL CHECK (suffix ~ '^[A-Z0-9]{1,6}$'),
  healthray_sample_type_id  INT UNIQUE,
  tube_colour               TEXT,
  default_stickers          INT NOT NULL DEFAULT 1 CHECK (default_stickers BETWEEN 1 AND 10),
  sort                      INT NOT NULL DEFAULT 0,
  is_active                 BOOLEAN NOT NULL DEFAULT TRUE,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by                INT REFERENCES doctors(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS lab_sample_types_active_suffix_idx
  ON lab_sample_types (suffix) WHERE is_active;

INSERT INTO lab_sample_types (name, suffix, healthray_sample_type_id, sort) VALUES
  ('Serum', 'S', 4190, 10),
  ('Whole Blood EDTA', 'W', 4191, 20),
  ('Urine', 'U', 4193, 30),
  ('Sample F (name pending)', 'F', 4192, 40),
  ('Sodium Fluoride (GTT)', 'GG', 4218, 50),
  ('Sample PP (name pending)', 'PP', 4216, 60),
  ('Sample R (name pending)', 'R', 4215, 70),
  ('Other', 'OTHER', 4326, 80)
ON CONFLICT (healthray_sample_type_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS lab_report_sample_types (
  report_id       BIGINT NOT NULL REFERENCES lab_report_catalog(id) ON DELETE CASCADE,
  sample_type_id  INT NOT NULL REFERENCES lab_sample_types(id) ON DELETE RESTRICT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (report_id, sample_type_id)
);

CREATE INDEX IF NOT EXISTS lab_report_sample_types_type_idx
  ON lab_report_sample_types (sample_type_id);

CREATE TABLE IF NOT EXISTS lab_label_settings (
  id                  BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  width_mm            NUMERIC(5,1) NOT NULL DEFAULT 50 CHECK (width_mm BETWEEN 20 AND 120),
  height_mm           NUMERIC(5,1) NOT NULL DEFAULT 25 CHECK (height_mm BETWEEN 10 AND 80),
  font_size           NUMERIC(4,1) NOT NULL DEFAULT 7 CHECK (font_size BETWEEN 5 AND 14),
  fields              JSONB NOT NULL DEFAULT
                        '["barcode","case_no_label","case_no","patient_name","age","sex","collected_at","sample_type"]'::jsonb
                        CHECK (jsonb_typeof(fields) = 'array'),
  floor_case_prefix   TEXT NOT NULL DEFAULT 'L' CHECK (floor_case_prefix ~ '^[A-Z]{1,3}$' AND floor_case_prefix <> 'G'),
  max_barcode_length  INT NOT NULL DEFAULT 13 CHECK (max_barcode_length BETWEEN 8 AND 30),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by          INT REFERENCES doctors(id) ON DELETE SET NULL
);

INSERT INTO lab_label_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS lab_floor_case_seq;

ALTER TABLE giniflow_lab_orders ADD COLUMN IF NOT EXISTS case_no TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS giniflow_lab_orders_case_no_idx
  ON giniflow_lab_orders (case_no) WHERE case_no IS NOT NULL;

CREATE TABLE IF NOT EXISTS giniflow_lab_samples (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  accession_no         TEXT NOT NULL UNIQUE,
  case_no              TEXT NOT NULL,
  source               TEXT NOT NULL CHECK (source IN ('healthray_case', 'floor_order')),
  lab_order_id         UUID REFERENCES giniflow_lab_orders(id) ON DELETE CASCADE,
  patient_id           INT REFERENCES patients(id) ON DELETE SET NULL,
  visit_id             UUID REFERENCES giniflow_visits(id) ON DELETE SET NULL,
  sample_type_id       INT NOT NULL REFERENCES lab_sample_types(id) ON DELETE RESTRICT,
  healthray_sample_id  TEXT,
  tests                JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tests) = 'array'),
  sticker_count        INT NOT NULL DEFAULT 1 CHECK (sticker_count BETWEEN 1 AND 10),
  print_count          INT NOT NULL DEFAULT 0 CHECK (print_count >= 0),
  first_printed_at     TIMESTAMPTZ,
  last_printed_at      TIMESTAMPTZ,
  created_by           INT REFERENCES doctors(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT giniflow_lab_samples_case_type_key UNIQUE (case_no, sample_type_id),
  CONSTRAINT giniflow_lab_samples_order_source_check
    CHECK ((source = 'floor_order') = (lab_order_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS giniflow_lab_samples_order_idx
  ON giniflow_lab_samples (lab_order_id) WHERE lab_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS giniflow_lab_samples_patient_idx
  ON giniflow_lab_samples (patient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lab_label_prints (
  id          BIGSERIAL PRIMARY KEY,
  sample_id   UUID NOT NULL REFERENCES giniflow_lab_samples(id) ON DELETE CASCADE,
  copies      INT NOT NULL CHECK (copies BETWEEN 1 AND 10),
  is_reprint  BOOLEAN NOT NULL DEFAULT FALSE,
  reason      TEXT,
  printed_by  INT REFERENCES doctors(id) ON DELETE SET NULL,
  printed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lab_label_prints_reprint_reason_check
    CHECK (NOT is_reprint OR btrim(COALESCE(reason, '')) <> '')
);

CREATE INDEX IF NOT EXISTS lab_label_prints_sample_idx
  ON lab_label_prints (sample_id, printed_at DESC);

ALTER TABLE lab_catalog_audit DROP CONSTRAINT IF EXISTS lab_catalog_audit_entity_check;
ALTER TABLE lab_catalog_audit
  ADD CONSTRAINT lab_catalog_audit_entity_check
  CHECK (entity IN (
    'report', 'field', 'ranges', 'link', 'order',
    'sample_type', 'report_sample_type', 'label_settings',
    'bridge', 'analyzer_model', 'analyzer', 'analyzer_map'
  ));
