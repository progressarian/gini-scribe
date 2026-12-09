ALTER TABLE giniflow_follow_up_limits
  ADD COLUMN IF NOT EXISTS online_allowed_per_day INT
    CHECK (online_allowed_per_day IS NULL OR online_allowed_per_day > 0),
  ADD COLUMN IF NOT EXISTS online_max_per_day INT DEFAULT 10
    CHECK (online_max_per_day IS NULL OR online_max_per_day > 0);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'giniflow_follow_up_limits_online_allowed_within_max'
  ) THEN
    ALTER TABLE giniflow_follow_up_limits
      ADD CONSTRAINT giniflow_follow_up_limits_online_allowed_within_max
      CHECK (online_allowed_per_day IS NULL OR online_max_per_day IS NULL
             OR online_allowed_per_day <= online_max_per_day);
  END IF;
END $$;

INSERT INTO giniflow_follow_up_limits (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
