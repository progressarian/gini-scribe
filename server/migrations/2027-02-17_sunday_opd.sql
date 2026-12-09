ALTER TABLE doctor_profile ALTER COLUMN off_weekdays SET DEFAULT '{}';

UPDATE doctor_profile SET off_weekdays = '{}', updated_at = NOW()
 WHERE off_weekdays = '{0}'
   AND doctor_id NOT IN (SELECT id FROM doctors WHERE lower(name) LIKE '%anil bhansali%');

INSERT INTO doctor_profile (doctor_id, off_weekdays)
SELECT id, '{0}' FROM doctors WHERE lower(name) LIKE '%anil bhansali%'
ON CONFLICT (doctor_id) DO UPDATE
  SET off_weekdays = (
        SELECT array_agg(DISTINCT w ORDER BY w)
          FROM unnest(doctor_profile.off_weekdays || '{0}'::smallint[]) AS w
      ),
      updated_at = NOW();

CREATE OR REPLACE FUNCTION doctor_name_key(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(regexp_replace(lower(COALESCE(p_name, '')), '[^a-z]', '', 'g'), '^dr', '')
$$;

CREATE OR REPLACE FUNCTION doctor_off_weekdays(p_doctor_id INTEGER, p_doctor_name TEXT)
RETURNS SMALLINT[]
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT p.off_weekdays
       FROM doctor_profile p
       JOIN doctors d ON d.id = p.doctor_id
      WHERE cardinality(p.off_weekdays) > 0
        AND (
          p.doctor_id = p_doctor_id
          OR (
            p_doctor_id IS NULL
            AND doctor_name_key(p_doctor_name) <> ''
            AND (
              doctor_name_key(p_doctor_name) LIKE doctor_name_key(d.name) || '%'
              OR doctor_name_key(p_doctor_name) = doctor_name_key(d.short_name)
            )
          )
        )
      ORDER BY (p.doctor_id = p_doctor_id) DESC NULLS LAST, length(d.name) DESC
      LIMIT 1),
    '{}'::smallint[]
  )
$$;

CREATE OR REPLACE FUNCTION skip_off_days(d DATE, off SMALLINT[])
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  day DATE := d;
  tries INT := 0;
BEGIN
  IF day IS NULL OR off IS NULL OR cardinality(off) = 0 THEN
    RETURN day;
  END IF;
  WHILE EXTRACT(DOW FROM day)::smallint = ANY(off) AND tries < 7 LOOP
    day := day + 1;
    tries := tries + 1;
  END LOOP;
  RETURN CASE WHEN tries >= 7 THEN d ELSE day END;
END;
$$;

CREATE OR REPLACE FUNCTION appointment_own_follow_up(
  follow_up_date DATE,
  biomarkers JSONB,
  healthray_follow_up JSONB,
  appointment_date DATE,
  doctor_id INTEGER,
  doctor_name TEXT
)
RETURNS DATE
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  from_biomarkers DATE;
BEGIN
  BEGIN
    from_biomarkers := NULLIF(biomarkers->>'followup', '')::date;
  EXCEPTION WHEN others THEN
    from_biomarkers := NULL;
  END;
  RETURN skip_off_days(COALESCE(
    follow_up_date,
    from_biomarkers,
    CASE WHEN healthray_follow_up->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
         THEN (healthray_follow_up->>'date')::date END,
    CASE WHEN appointment_date IS NOT NULL
          AND btrim(lower(healthray_follow_up->>'timing')) ~ '^[0-9]{1,2} *(day|week|month|year)s?$'
         THEN (appointment_date + btrim(lower(healthray_follow_up->>'timing'))::interval)::date END
  ), doctor_off_weekdays(doctor_id, doctor_name));
END;
$$;

CREATE OR REPLACE FUNCTION appointments_own_follow_up_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.own_follow_up_date := appointment_own_follow_up(
    NEW.follow_up_date, NEW.biomarkers, NEW.healthray_follow_up, NEW.appointment_date,
    NEW.doctor_id, NEW.doctor_name
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS appointments_own_follow_up_stamp ON appointments;
CREATE TRIGGER appointments_own_follow_up_stamp
  BEFORE INSERT OR UPDATE OF follow_up_date, biomarkers, healthray_follow_up, appointment_date,
    doctor_id, doctor_name
  ON appointments
  FOR EACH ROW EXECUTE FUNCTION appointments_own_follow_up_stamp();

DROP FUNCTION IF EXISTS appointment_own_follow_up(DATE, JSONB, JSONB, DATE);
