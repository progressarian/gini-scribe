BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS patient_file_series (
  id            BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  prefix        TEXT NOT NULL DEFAULT 'P_' CHECK (prefix !~ '\s'),
  number_width  INT NOT NULL DEFAULT 6 CHECK (number_width BETWEEN 1 AND 12),
  next_no       BIGINT NOT NULL DEFAULT 500001 CHECK (next_no >= 1),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by    INT REFERENCES doctors(id) ON DELETE SET NULL
);

INSERT INTO patient_file_series (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

ALTER TABLE patient_file_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_file_series FORCE ROW LEVEL SECURITY;
REVOKE ALL ON patient_file_series FROM anon, authenticated;

ALTER TABLE patients ADD COLUMN IF NOT EXISTS file_no_auto BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE patients SET file_no_auto = TRUE
 WHERE file_no ~ '^GNI-[0-9]+$' AND NOT file_no_auto;

COMMIT;
