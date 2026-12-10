ALTER TABLE giniflow_care_plans
  ADD COLUMN IF NOT EXISTS online_consult_date DATE,
  ADD COLUMN IF NOT EXISTS online_consult_note TEXT;

CREATE INDEX IF NOT EXISTS giniflow_care_plans_online_consult_date_idx
  ON giniflow_care_plans (online_consult_date) WHERE online_consult_date IS NOT NULL;
