ALTER TABLE giniflow_visits
  DROP CONSTRAINT IF EXISTS giniflow_visits_token_no_range,
  ADD CONSTRAINT giniflow_visits_token_no_range CHECK (token_no BETWEEN 0 AND 9999);
