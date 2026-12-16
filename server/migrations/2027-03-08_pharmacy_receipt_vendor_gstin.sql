SET LOCAL lock_timeout = '5s';

ALTER TABLE pharmacy_purchases
  ADD COLUMN IF NOT EXISTS vendor_gstin TEXT
    CHECK (vendor_gstin IS NULL
           OR vendor_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
