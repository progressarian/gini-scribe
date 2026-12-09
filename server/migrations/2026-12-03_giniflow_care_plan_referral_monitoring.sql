ALTER TABLE giniflow_care_plans ADD COLUMN IF NOT EXISTS referral_note TEXT;
ALTER TABLE giniflow_care_plans ADD COLUMN IF NOT EXISTS monitoring_note TEXT;
ALTER TABLE giniflow_care_plans ADD COLUMN IF NOT EXISTS needs_admission BOOLEAN NOT NULL DEFAULT false;
