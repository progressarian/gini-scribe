CREATE OR REPLACE FUNCTION patient_name_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(
    regexp_replace(LOWER(COALESCE(value, '')),
      '\m(mr|mrs|ms|miss|dr|master|baby|smt|shri|km|kumari)\M\.?', '', 'g'),
    '[^a-z]', '', 'g')
$$;

CREATE OR REPLACE FUNCTION patients_sync_name_copies() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_key text := patient_name_key(OLD.name);
BEGIN
  IF old_key = '' OR patient_name_key(NEW.name) = '' THEN
    RETURN NULL;
  END IF;

  WITH stale AS (
    SELECT id, patient_name FROM appointments
     WHERE patient_id = NEW.id
       AND patient_name IS DISTINCT FROM NEW.name
       AND patient_name_key(patient_name) = old_key
       FOR UPDATE
  ), renamed AS (
    UPDATE appointments a SET patient_name = NEW.name
      FROM stale s WHERE a.id = s.id
    RETURNING a.id, s.patient_name AS old_name
  )
  INSERT INTO appointment_change_log
    (appointment_id, field, field_label, old_value, new_value, changed_by)
  SELECT id, 'patient_name', 'Patient Name', old_name, NEW.name, 'Patient record'
    FROM renamed
   WHERE old_key <> patient_name_key(NEW.name);

  UPDATE flow_visits SET patient_name = NEW.name
   WHERE patient_db_id = NEW.id
     AND patient_name IS DISTINCT FROM NEW.name
     AND patient_name_key(patient_name) = old_key;

  UPDATE app_install_tracking SET patient_name = NEW.name
   WHERE patient_id = NEW.id AND patient_name_key(patient_name) = old_key;

  UPDATE cc_calling_log SET patient_name = NEW.name
   WHERE patient_id = NEW.id AND patient_name_key(patient_name) = old_key;

  UPDATE diabetes_champions SET patient_name = NEW.name
   WHERE patient_id = NEW.id AND patient_name_key(patient_name) = old_key;

  UPDATE patient_special_alerts SET patient_name = NEW.name
   WHERE patient_id = NEW.id AND patient_name_key(patient_name) = old_key;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS patients_sync_name_copies ON patients;
CREATE TRIGGER patients_sync_name_copies
  AFTER UPDATE OF name ON patients
  FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION patients_sync_name_copies();
