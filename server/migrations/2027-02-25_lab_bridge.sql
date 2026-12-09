BEGIN;

CREATE TABLE IF NOT EXISTS lab_bridges (
  id                 SERIAL PRIMARY KEY,
  name               TEXT NOT NULL CHECK (btrim(name) <> ''),
  location           TEXT,
  api_key_prefix     TEXT UNIQUE,
  api_key_hash       TEXT,
  key_issued_at      TIMESTAMPTZ,
  key_revoked_at     TIMESTAMPTZ,
  config_version     INTEGER NOT NULL DEFAULT 1,
  last_heartbeat_at  TIMESTAMPTZ,
  version            TEXT,
  supported_drivers  TEXT[] NOT NULL DEFAULT '{}',
  heartbeat          JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_by         INTEGER REFERENCES doctors(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((api_key_prefix IS NULL) = (api_key_hash IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS lab_bridges_active_name
  ON lab_bridges (lower(name)) WHERE is_active;

CREATE TABLE IF NOT EXISTS lab_analyzer_models (
  id                   SERIAL PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  vendor               TEXT NOT NULL CHECK (btrim(vendor) <> ''),
  name                 TEXT NOT NULL CHECK (btrim(name) <> ''),
  driver               TEXT NOT NULL CHECK (driver ~ '^[a-z0-9-]{2,30}$'),
  supports_host_query  BOOLEAN NOT NULL DEFAULT FALSE,
  max_barcode_length   INTEGER NOT NULL DEFAULT 13 CHECK (max_barcode_length BETWEEN 4 AND 40),
  query_timeout_s      INTEGER NOT NULL DEFAULT 10 CHECK (query_timeout_s BETWEEN 2 AND 120),
  no_order_reply       TEXT NOT NULL DEFAULT 'no_order' CHECK (no_order_reply IN ('no_order', 'skip')),
  settings             JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO lab_analyzer_models
  (code, vendor, name, driver, supports_host_query, max_barcode_length, query_timeout_s, settings)
VALUES
  ('cobas-e411', 'Roche', 'cobas e 411', 'cobas', TRUE, 22, 10,
   '{"baud": 9600, "dataBits": 8, "parity": "none", "stopBits": 1}'),
  ('cobas-c311', 'Roche', 'cobas c 311', 'cobas', TRUE, 13, 10,
   '{"baud": 9600, "dataBits": 8, "parity": "none", "stopBits": 1}'),
  ('sysmex-xn330', 'Sysmex', 'XN-330', 'sysmex', TRUE, 22, 10, '{}'),
  ('biorad-d10', 'Bio-Rad', 'D-10', 'biorad', FALSE, 20, 10, '{}')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS lab_analyzers (
  id             SERIAL PRIMARY KEY,
  bridge_id      INTEGER NOT NULL REFERENCES lab_bridges(id),
  model_id       INTEGER NOT NULL REFERENCES lab_analyzer_models(id),
  name           TEXT NOT NULL CHECK (btrim(name) <> ''),
  serial_no      TEXT,
  section        TEXT,
  transport      TEXT NOT NULL CHECK (transport IN ('serial', 'tcp-server', 'tcp-client')),
  port           TEXT NOT NULL CHECK (btrim(port) <> ''),
  host           TEXT,
  baud           INTEGER CHECK (baud IN (1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200)),
  data_bits      INTEGER CHECK (data_bits IN (7, 8)),
  parity         TEXT CHECK (parity IN ('none', 'even', 'odd')),
  stop_bits      INTEGER CHECK (stop_bits IN (1, 2)),
  mode           TEXT NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'results_only', 'host_query')),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  link_state     TEXT,
  last_seen_at   TIMESTAMPTZ,
  created_by     INTEGER REFERENCES doctors(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (transport <> 'serial' OR (baud IS NOT NULL AND data_bits IS NOT NULL
                                   AND parity IS NOT NULL AND stop_bits IS NOT NULL)),
  CHECK (transport <> 'tcp-client' OR btrim(coalesce(host, '')) <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS lab_analyzers_active_name
  ON lab_analyzers (lower(name)) WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS lab_analyzers_active_port
  ON lab_analyzers (bridge_id, lower(port)) WHERE is_active;

CREATE TABLE IF NOT EXISTS lab_analyzer_test_map (
  id                   SERIAL PRIMARY KEY,
  model_id             INTEGER NOT NULL REFERENCES lab_analyzer_models(id),
  host_code            TEXT NOT NULL CHECK (host_code ~ '^[A-Za-z0-9._#%&()?/+*-]{1,30}$'),
  machine_code         TEXT,
  lab_test_catalog_id  BIGINT NOT NULL REFERENCES lab_test_catalog(id),
  unit                 TEXT,
  value_factor         NUMERIC NOT NULL DEFAULT 1 CHECK (value_factor > 0),
  qualitative          BOOLEAN NOT NULL DEFAULT FALSE,
  loinc                TEXT,
  notes                TEXT,
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  replaces_id          INTEGER REFERENCES lab_analyzer_test_map(id),
  retired_at           TIMESTAMPTZ,
  retired_by           INTEGER REFERENCES doctors(id),
  created_by           INTEGER REFERENCES doctors(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (is_active OR retired_at IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS lab_analyzer_test_map_active_code_test
  ON lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id) WHERE is_active;
CREATE INDEX IF NOT EXISTS lab_analyzer_test_map_code
  ON lab_analyzer_test_map (model_id, host_code) WHERE is_active;
CREATE INDEX IF NOT EXISTS lab_analyzer_test_map_test
  ON lab_analyzer_test_map (lab_test_catalog_id) WHERE is_active;

CREATE TABLE IF NOT EXISTS lab_analyzer_ignored_codes (
  id                   SERIAL PRIMARY KEY,
  model_id             INTEGER NOT NULL REFERENCES lab_analyzer_models(id),
  host_code            TEXT NOT NULL CHECK (host_code ~ '^[A-Za-z0-9._#%&()?/+*-]{1,30}$'),
  reason               TEXT,
  created_by           INTEGER REFERENCES doctors(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (model_id, host_code)
);

CREATE TABLE IF NOT EXISTS lab_bridge_intake (
  id               BIGSERIAL PRIMARY KEY,
  bridge_id        INTEGER NOT NULL REFERENCES lab_bridges(id),
  analyzer_id      INTEGER NOT NULL REFERENCES lab_analyzers(id),
  idempotency_key  TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  payload          JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'received'
                     CHECK (status IN ('received', 'processed', 'failed')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  error            TEXT,
  received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS lab_bridge_intake_waiting
  ON lab_bridge_intake (received_at) WHERE status = 'received';

CREATE TABLE IF NOT EXISTS lab_analyzer_results (
  id                   BIGSERIAL PRIMARY KEY,
  intake_id            BIGINT NOT NULL REFERENCES lab_bridge_intake(id),
  result_index         INTEGER NOT NULL,
  analyzer_id          INTEGER NOT NULL REFERENCES lab_analyzers(id),
  accession_no         TEXT NOT NULL,
  sample_id            UUID REFERENCES giniflow_lab_samples(id),
  lab_order_id         UUID REFERENCES giniflow_lab_orders(id),
  lab_case_no          TEXT,
  patient_id           INTEGER REFERENCES patients(id),
  host_code            TEXT NOT NULL,
  map_id               INTEGER REFERENCES lab_analyzer_test_map(id),
  lab_test_catalog_id  BIGINT REFERENCES lab_test_catalog(id),
  value_text           TEXT,
  value_numeric        NUMERIC,
  comparator           TEXT CHECK (comparator IN ('<', '>')),
  qualitative          INTEGER,
  unit                 TEXT,
  instrument_flag      TEXT,
  range_flag           TEXT CHECK (range_flag IN ('L', 'H', 'LL', 'HH', 'N')),
  ref_range            TEXT,
  is_critical          BOOLEAN NOT NULL DEFAULT FALSE,
  alarms               TEXT[] NOT NULL DEFAULT '{}',
  sample_warnings      TEXT[] NOT NULL DEFAULT '{}',
  is_rerun             BOOLEAN NOT NULL DEFAULT FALSE,
  status               TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'superseded', 'verified', 'rejected', 'unmatched')),
  unmatched_reason     TEXT,
  measured_at          TIMESTAMP,
  verified_by          INTEGER REFERENCES doctors(id),
  verified_at          TIMESTAMPTZ,
  rejected_reason      TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (intake_id, result_index),
  CHECK (status <> 'unmatched' OR unmatched_reason IS NOT NULL),
  CHECK (status IN ('unmatched', 'rejected') OR map_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS lab_analyzer_results_pending
  ON lab_analyzer_results (analyzer_id, created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS lab_analyzer_results_unmatched
  ON lab_analyzer_results (analyzer_id) WHERE status = 'unmatched';
CREATE INDEX IF NOT EXISTS lab_analyzer_results_sample
  ON lab_analyzer_results (accession_no, lab_test_catalog_id);

CREATE TABLE IF NOT EXISTS lab_analyzer_qc_results (
  id                   BIGSERIAL PRIMARY KEY,
  intake_id            BIGINT NOT NULL REFERENCES lab_bridge_intake(id),
  result_index         INTEGER NOT NULL,
  analyzer_id          INTEGER NOT NULL REFERENCES lab_analyzers(id),
  control_name         TEXT NOT NULL,
  host_code            TEXT NOT NULL,
  map_id               INTEGER REFERENCES lab_analyzer_test_map(id),
  lab_test_catalog_id  BIGINT REFERENCES lab_test_catalog(id),
  value_text           TEXT,
  value_numeric        NUMERIC,
  comparator           TEXT CHECK (comparator IN ('<', '>')),
  unit                 TEXT,
  instrument_flag      TEXT,
  alarms               TEXT[] NOT NULL DEFAULT '{}',
  measured_at          TIMESTAMP,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (intake_id, result_index)
);

CREATE INDEX IF NOT EXISTS lab_analyzer_qc_results_day
  ON lab_analyzer_qc_results (analyzer_id, measured_at);

COMMIT;
