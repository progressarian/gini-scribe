ALTER TABLE cash_shifts
  ADD COLUMN IF NOT EXISTS expected_card NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS counted_card NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS expected_upi NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS counted_upi NUMERIC(12, 2);

ALTER TABLE cash_shifts DROP CONSTRAINT IF EXISTS cash_shifts_card_upi_count_check;

ALTER TABLE cash_shifts
  ADD CONSTRAINT cash_shifts_card_upi_count_check
  CHECK (
    (counted_card IS NULL OR (counted_card >= 0 AND expected_card IS NOT NULL))
    AND (counted_upi IS NULL OR (counted_upi >= 0 AND expected_upi IS NOT NULL))
    AND (closed_at IS NOT NULL OR (counted_card IS NULL AND counted_upi IS NULL))
  );
