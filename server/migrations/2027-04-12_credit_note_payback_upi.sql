SET LOCAL lock_timeout = '5s';

ALTER TABLE bills DROP CONSTRAINT IF EXISTS bills_payback_mode_check;
ALTER TABLE bills ADD CONSTRAINT bills_payback_mode_check
  CHECK (payback_mode IN ('as_paid', 'cash', 'upi', 'deposit')) NOT VALID;
ALTER TABLE bills VALIDATE CONSTRAINT bills_payback_mode_check;
