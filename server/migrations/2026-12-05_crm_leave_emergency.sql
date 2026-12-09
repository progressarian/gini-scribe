SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.days_off
  ADD COLUMN IF NOT EXISTS emergency boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS edited_by uuid REFERENCES crm.users(id),
  ADD COLUMN IF NOT EXISTS edited_at timestamptz;

ALTER TABLE crm.days_off DROP CONSTRAINT IF EXISTS days_off_emergency_shape;
ALTER TABLE crm.days_off ADD CONSTRAINT days_off_emergency_shape
  CHECK (NOT emergency OR (kind = 'leave' AND status <> 'pending'));

DROP POLICY IF EXISTS days_off_insert ON crm.days_off;
CREATE POLICY days_off_insert ON crm.days_off FOR INSERT
  WITH CHECK (crm.in_my_hospital(hospital_id)
              AND ((SELECT crm.is_growth_lead())
                   OR (kind = 'leave'
                       AND requested_by = (SELECT crm.current_user_id())
                       AND user_id = (SELECT crm.current_user_id())
                       AND ((status = 'pending' AND NOT emergency)
                            OR (status = 'approved' AND emergency
                                AND day BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date - 7
                                            AND (now() AT TIME ZONE 'Asia/Kolkata')::date + 1)))));
