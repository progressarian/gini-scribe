BEGIN;

CREATE TABLE IF NOT EXISTS lab_analyzer_order_sends (
  id            BIGSERIAL PRIMARY KEY,
  analyzer_id   INT NOT NULL REFERENCES lab_analyzers(id) ON DELETE CASCADE,
  sample_id     UUID NOT NULL REFERENCES giniflow_lab_samples(id) ON DELETE CASCADE,
  accession_no  TEXT NOT NULL,
  host_codes    TEXT[] NOT NULL CHECK (cardinality(host_codes) > 0),
  test_names    TEXT[] NOT NULL DEFAULT '{}',
  status        TEXT NOT NULL DEFAULT 'waiting'
                CHECK (status IN ('waiting', 'sent', 'failed', 'cancelled')),
  attempts      INT NOT NULL DEFAULT 0,
  problem       TEXT,
  requested_by  INT REFERENCES doctors(id) ON DELETE SET NULL,
  requested_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_try_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at       TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS lab_analyzer_order_sends_waiting
  ON lab_analyzer_order_sends (analyzer_id, sample_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS lab_analyzer_order_sends_day
  ON lab_analyzer_order_sends (requested_at DESC);
CREATE INDEX IF NOT EXISTS lab_analyzer_order_sends_tube
  ON lab_analyzer_order_sends (sample_id, analyzer_id, requested_at DESC);

ALTER TABLE lab_analyzer_order_sends ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON lab_analyzer_order_sends FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON lab_analyzer_order_sends FROM authenticated;
  END IF;
END $$;

COMMIT;
