ALTER TABLE giniflow_lab_orders
  ADD COLUMN IF NOT EXISTS internal_note    TEXT,
  ADD COLUMN IF NOT EXISTS internal_note_by INT REFERENCES doctors(id),
  ADD COLUMN IF NOT EXISTS internal_note_at TIMESTAMPTZ;

ALTER TABLE giniflow_lab_orders
  DROP CONSTRAINT IF EXISTS giniflow_lab_orders_internal_note_length;

ALTER TABLE giniflow_lab_orders
  ADD CONSTRAINT giniflow_lab_orders_internal_note_length
  CHECK (internal_note IS NULL OR char_length(internal_note) <= 500);
