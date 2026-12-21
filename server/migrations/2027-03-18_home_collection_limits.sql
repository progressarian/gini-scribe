CREATE TABLE IF NOT EXISTS giniflow_home_collection_limits (
  id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  allowed_per_day INT CHECK (allowed_per_day IS NULL OR allowed_per_day > 0),
  max_per_day     INT CHECK (max_per_day IS NULL OR max_per_day > 0),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by      INT REFERENCES doctors(id),
  CONSTRAINT giniflow_home_collection_limits_allowed_within_max
    CHECK (allowed_per_day IS NULL OR max_per_day IS NULL OR allowed_per_day <= max_per_day)
);

INSERT INTO giniflow_home_collection_limits (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
