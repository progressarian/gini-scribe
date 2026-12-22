BEGIN;

ALTER TABLE patients ADD COLUMN IF NOT EXISTS ref_no TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS patients_ref_no_uq
  ON patients (upper(ref_no))
  WHERE ref_no IS NOT NULL;

COMMENT ON COLUMN patients.ref_no IS
  'HealthRay UHID (P_<digits>) recorded by the desk for a patient registered in Scribe; matched like a file number';

COMMIT;
