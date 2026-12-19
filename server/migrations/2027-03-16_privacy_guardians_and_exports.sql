BEGIN;

ALTER TABLE patient_consents
  ADD COLUMN IF NOT EXISTS given_by TEXT NOT NULL DEFAULT 'patient',
  ADD COLUMN IF NOT EXISTS guardian_name TEXT,
  ADD COLUMN IF NOT EXISTS guardian_relation TEXT;

ALTER TABLE patient_consents DROP CONSTRAINT IF EXISTS patient_consents_given_by_check;
ALTER TABLE patient_consents ADD CONSTRAINT patient_consents_given_by_check CHECK (
  given_by = 'patient'
  OR (given_by = 'guardian' AND guardian_name IS NOT NULL AND guardian_relation IS NOT NULL)
);

ALTER TABLE privacy_requests DROP CONSTRAINT IF EXISTS privacy_requests_kind_check;
ALTER TABLE privacy_requests ADD CONSTRAINT privacy_requests_kind_check CHECK (
  kind IN ('access', 'correction', 'deletion', 'withdraw_consent', 'nominee', 'complaint')
);

ALTER TABLE patient_access_log ADD COLUMN IF NOT EXISTS detail TEXT;
ALTER TABLE patient_access_log ALTER COLUMN patient_id DROP NOT NULL;
ALTER TABLE patient_access_log DROP CONSTRAINT IF EXISTS patient_access_log_patient_check;
ALTER TABLE patient_access_log ADD CONSTRAINT patient_access_log_patient_check CHECK (
  patient_id IS NOT NULL OR section IN ('search', 'export')
);

COMMIT;
