BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS giniflow_chief_queue (
  visit_id      UUID PRIMARY KEY REFERENCES giniflow_visits(id) ON DELETE CASCADE,
  stage         TEXT NOT NULL DEFAULT 'waiting'
                CHECK (stage IN ('waiting', 'with_doctor', 'rx_explain', 'done')),
  stage_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  position      INT,
  moved         BOOLEAN NOT NULL DEFAULT FALSE,
  positioned_at TIMESTAMPTZ,
  updated_by    INT REFERENCES doctors(id) ON DELETE SET NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE giniflow_chief_queue ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON giniflow_chief_queue FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON giniflow_chief_queue FROM authenticated;
  END IF;
END $$;

COMMIT;
