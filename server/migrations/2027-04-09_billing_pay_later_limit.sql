ALTER TABLE billing_settings
  ADD COLUMN IF NOT EXISTS pay_later_limit NUMERIC(12, 2)
  CHECK (pay_later_limit IS NULL OR pay_later_limit >= 0);

ALTER TABLE billing_requests
  ADD COLUMN IF NOT EXISTS approved_amount NUMERIC(12, 2) CHECK (approved_amount > 0);

ALTER TABLE billing_requests
  DROP CONSTRAINT IF EXISTS billing_requests_kind_check,
  ADD CONSTRAINT billing_requests_kind_check
    CHECK (kind IN ('new_item', 'repeat_item', 'refund', 'deposit_refund', 'test_cancel',
                    'report_release', 'credit_limit'));

ALTER TABLE billing_requests
  DROP CONSTRAINT IF EXISTS billing_requests_amount_check,
  ADD CONSTRAINT billing_requests_amount_check
    CHECK (amount IS NULL OR kind IN ('deposit_refund', 'credit_limit'));

ALTER TABLE billing_requests
  DROP CONSTRAINT IF EXISTS billing_requests_credit_limit_check,
  ADD CONSTRAINT billing_requests_credit_limit_check
    CHECK ((kind <> 'credit_limit'
            OR (patient_id IS NOT NULL AND amount IS NOT NULL
                AND service_item_id IS NULL AND proposed_name IS NULL))
           AND (kind = 'credit_limit' OR approved_amount IS NULL)
           AND (kind <> 'credit_limit' OR status <> 'approved' OR approved_amount IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS billing_requests_pending_credit_limit
  ON billing_requests (patient_id)
  WHERE kind = 'credit_limit' AND status = 'pending';

CREATE INDEX IF NOT EXISTS billing_requests_approved_credit_limit
  ON billing_requests (patient_id, decided_at DESC)
  WHERE kind = 'credit_limit' AND status = 'approved';
