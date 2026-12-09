SET LOCAL lock_timeout = '5s';

ALTER TABLE giniflow_rx_items ADD COLUMN IF NOT EXISTS times_of_day TEXT[];
ALTER TABLE medications ADD COLUMN IF NOT EXISTS times_of_day TEXT[];
