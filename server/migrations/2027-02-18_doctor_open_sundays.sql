CREATE TABLE IF NOT EXISTS doctor_open_sundays (
  id          SERIAL PRIMARY KEY,
  doctor_id   INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  open_date   DATE NOT NULL CHECK (EXTRACT(DOW FROM open_date) = 0),
  note        TEXT CHECK (note IS NULL OR char_length(note) <= 300),
  created_by  INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_by   INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  closed_at   TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS doctor_open_sundays_open_uniq
  ON doctor_open_sundays (doctor_id, open_date) WHERE closed_at IS NULL;

ALTER TABLE doctor_open_sundays ENABLE ROW LEVEL SECURITY;
ALTER TABLE doctor_open_sundays FORCE ROW LEVEL SECURITY;
REVOKE ALL ON doctor_open_sundays FROM anon, authenticated;

CREATE OR REPLACE FUNCTION doctor_name_matches(p_doctor_name TEXT, p_name TEXT, p_short_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT doctor_name_key(p_doctor_name) <> ''
     AND doctor_name_key(p_name) <> ''
     AND (
       doctor_name_key(p_doctor_name) LIKE doctor_name_key(p_name) || '%'
       OR doctor_name_key(p_doctor_name) = doctor_name_key(p_short_name)
     )
$$;

CREATE OR REPLACE FUNCTION doctor_match_id(p_doctor_id INTEGER, p_doctor_name TEXT)
RETURNS INTEGER
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT id FROM doctors WHERE id = p_doctor_id),
    (SELECT d.id
       FROM doctors d
      WHERE p_doctor_id IS NULL
        AND doctor_name_matches(p_doctor_name, d.name, d.short_name)
      ORDER BY length(d.name) DESC
      LIMIT 1)
  )
$$;

CREATE OR REPLACE FUNCTION doctor_off_weekdays(p_doctor_id INTEGER, p_doctor_name TEXT)
RETURNS SMALLINT[]
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT ARRAY(
    SELECT DISTINCT w
      FROM unnest(
        COALESCE(
          (SELECT p.off_weekdays
             FROM doctor_profile p
             JOIN doctors d ON d.id = p.doctor_id
            WHERE cardinality(p.off_weekdays) > 0
              AND (
                p.doctor_id = p_doctor_id
                OR (p_doctor_id IS NULL AND doctor_name_matches(p_doctor_name, d.name, d.short_name))
              )
            ORDER BY (p.doctor_id = p_doctor_id) DESC NULLS LAST, length(d.name) DESC
            LIMIT 1),
          '{}'::smallint[]
        ) || '{0}'::smallint[]
      ) AS w
     ORDER BY w
  )
$$;

CREATE OR REPLACE FUNCTION doctor_open_on(p_day DATE, p_doctor_id INTEGER, p_doctor_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM doctor_open_sundays o
      JOIN doctors d ON d.id = o.doctor_id
     WHERE o.open_date = p_day
       AND o.closed_at IS NULL
       AND (
         o.doctor_id = p_doctor_id
         OR (p_doctor_id IS NULL AND doctor_name_matches(p_doctor_name, d.name, d.short_name))
       )
  )
$$;

CREATE OR REPLACE FUNCTION doctor_open_dates(p_doctor_id INTEGER, p_doctor_name TEXT)
RETURNS DATE[]
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(ARRAY(
    SELECT DISTINCT o.open_date
      FROM doctor_open_sundays o
     WHERE o.closed_at IS NULL
       AND o.open_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 365
       AND doctor_open_on(o.open_date, p_doctor_id, p_doctor_name)
     ORDER BY o.open_date
  ), '{}'::date[])
$$;

CREATE OR REPLACE FUNCTION doctor_skip_off_days(d DATE, p_doctor_id INTEGER, p_doctor_name TEXT)
RETURNS DATE
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  off SMALLINT[];
  day DATE := d;
  tries INT := 0;
BEGIN
  IF d IS NULL THEN
    RETURN NULL;
  END IF;
  off := doctor_off_weekdays(p_doctor_id, p_doctor_name);
  WHILE tries < 14
    AND EXTRACT(DOW FROM day)::smallint = ANY(off)
    AND NOT doctor_open_on(day, p_doctor_id, p_doctor_name)
  LOOP
    day := day + 1;
    tries := tries + 1;
  END LOOP;
  RETURN CASE WHEN tries >= 14 THEN d ELSE day END;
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
  RETURN doctor_skip_off_days(COALESCE(
    follow_up_date,
    from_biomarkers,
    CASE WHEN healthray_follow_up->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
         THEN (healthray_follow_up->>'date')::date END,
    CASE WHEN appointment_date IS NOT NULL
          AND btrim(lower(healthray_follow_up->>'timing')) ~ '^[0-9]{1,2} *(day|week|month|year)s?$'
         THEN (appointment_date + btrim(lower(healthray_follow_up->>'timing'))::interval)::date END
  ), doctor_id, doctor_name);
END;
$$;

INSERT INTO doctor_open_sundays (doctor_id, open_date, note)
SELECT DISTINCT doctor_match_id(a.doctor_id, a.doctor_name), a.appointment_date, 'Opened automatically: had bookings'
  FROM appointments a
 WHERE a.appointment_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
   AND EXTRACT(DOW FROM a.appointment_date) = 0
   AND a.status NOT IN ('cancelled', 'no_show')
   AND doctor_match_id(a.doctor_id, a.doctor_name) IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM doctor_open_sundays o
      WHERE o.doctor_id = doctor_match_id(a.doctor_id, a.doctor_name)
        AND o.open_date = a.appointment_date
   )
ON CONFLICT DO NOTHING;
