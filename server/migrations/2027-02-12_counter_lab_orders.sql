SET LOCAL lock_timeout = '5s';

ALTER TABLE giniflow_lab_orders ADD COLUMN IF NOT EXISTS created_by_bill_id UUID;
