SET LOCAL lock_timeout = '5s';

ALTER TABLE pharmacy_purchases
  ADD COLUMN IF NOT EXISTS submitted_by INT REFERENCES doctors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS pharmacy_purchases_to_approve_idx
  ON pharmacy_purchases (submitted_at DESC)
  WHERE status = 'draft' AND submitted_at IS NOT NULL;

ALTER TABLE pharmacy_bills
  ADD COLUMN IF NOT EXISTS left_out_notes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS issued_note TEXT;

UPDATE pharmacy_settings
   SET bill_footer = concat_ws(E'\n',
         'Loose pack & cut strip is not returnable',
         'Refrigerated products once sold will not be returnable',
         'In case of any error, inform within 24 hours',
         'Goods once sold are not returnable',
         'All disputes subject to Mohali jurisdiction.'),
       version = version + 1,
       updated_at = NOW()
 WHERE id AND (bill_footer IS NULL OR btrim(bill_footer) IN ('', 'BILL FOOTER'));
