SET LOCAL lock_timeout = '5s';

ALTER TABLE pharmacy_purchases
  ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reviewed_by INT REFERENCES doctors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_note TEXT;

CREATE INDEX IF NOT EXISTS pharmacy_purchases_to_review_idx
  ON pharmacy_purchases (posted_at DESC)
  WHERE needs_review AND status = 'posted' AND reviewed_at IS NULL;
