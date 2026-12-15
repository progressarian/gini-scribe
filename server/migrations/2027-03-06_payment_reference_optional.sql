ALTER TABLE pharmacy_payments DROP CONSTRAINT IF EXISTS pharmacy_payments_reference;

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_reference_check;
