SET LOCAL lock_timeout = '5s';

ALTER TABLE membership_cards
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'bill',
  ADD COLUMN IF NOT EXISTS started_on DATE,
  ADD COLUMN IF NOT EXISTS import_ref TEXT;

ALTER TABLE membership_cards ALTER COLUMN sold_bill_id DROP NOT NULL;
ALTER TABLE membership_cards ALTER COLUMN sold_line_id DROP NOT NULL;

ALTER TABLE membership_cards DROP CONSTRAINT IF EXISTS membership_cards_source_check;
ALTER TABLE membership_cards
  ADD CONSTRAINT membership_cards_source_check CHECK (
    (source = 'bill' AND sold_bill_id IS NOT NULL AND sold_line_id IS NOT NULL)
    OR (source = 'import' AND sold_bill_id IS NULL AND sold_line_id IS NULL AND import_ref IS NOT NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS membership_cards_import_key
  ON membership_cards (holder_patient_id, plan_id, import_ref)
  WHERE source = 'import' AND status <> 'cancelled';
