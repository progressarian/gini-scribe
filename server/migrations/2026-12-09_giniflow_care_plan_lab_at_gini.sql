ALTER TABLE giniflow_care_plans
  ADD COLUMN IF NOT EXISTS lab_at_gini BOOLEAN,
  ADD COLUMN IF NOT EXISTS lab_test_date DATE;

CREATE INDEX IF NOT EXISTS giniflow_care_plans_lab_test_date_idx
  ON giniflow_care_plans (lab_test_date) WHERE lab_at_gini;
