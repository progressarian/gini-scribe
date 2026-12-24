BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE new_patient_workups
  ADD COLUMN IF NOT EXISTS giniflow_visit_id UUID REFERENCES giniflow_visits(id);

ALTER TABLE new_patient_workups ALTER COLUMN appointment_id DROP NOT NULL;

ALTER TABLE new_patient_workups DROP CONSTRAINT IF EXISTS new_patient_workups_has_visit;
ALTER TABLE new_patient_workups ADD CONSTRAINT new_patient_workups_has_visit
  CHECK (appointment_id IS NOT NULL OR giniflow_visit_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_new_patient_workups_walkin
  ON new_patient_workups (giniflow_visit_id) WHERE appointment_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_new_patient_workups_visit
  ON new_patient_workups (giniflow_visit_id);

COMMIT;
