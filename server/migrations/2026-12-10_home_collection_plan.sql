ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS home_collection_date DATE,
  ADD COLUMN IF NOT EXISTS home_collection_date_by INTEGER,
  ADD COLUMN IF NOT EXISTS home_collection_date_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS home_collection_refused_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS home_collection_refused_by INTEGER,
  ADD COLUMN IF NOT EXISTS home_collection_refusal_reason TEXT,
  ADD COLUMN IF NOT EXISTS home_collected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS home_collected_by INTEGER;

CREATE INDEX IF NOT EXISTS appointments_home_collection_date_idx
  ON appointments (home_collection_date) WHERE home_collection_date IS NOT NULL;
