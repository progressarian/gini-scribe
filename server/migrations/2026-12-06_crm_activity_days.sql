SET LOCAL lock_timeout = '5s';

ALTER TABLE crm.days_off
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'leave'
    CHECK (category IN ('leave', 'activity'));

ALTER TABLE crm.days_off DROP CONSTRAINT IF EXISTS days_off_activity_shape;
ALTER TABLE crm.days_off ADD CONSTRAINT days_off_activity_shape
  CHECK (category = 'leave'
         OR (kind = 'leave' AND status <> 'pending' AND NOT emergency AND note IS NOT NULL));

DROP POLICY IF EXISTS days_off_insert ON crm.days_off;
CREATE POLICY days_off_insert ON crm.days_off FOR INSERT
  WITH CHECK (crm.in_my_hospital(hospital_id)
              AND ((SELECT crm.is_growth_lead())
                   OR (kind = 'leave'
                       AND requested_by = (SELECT crm.current_user_id())
                       AND user_id = (SELECT crm.current_user_id())
                       AND ((category = 'leave' AND status = 'pending' AND NOT emergency)
                            OR (category = 'leave' AND status = 'approved' AND emergency
                                AND day BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date - 7
                                            AND (now() AT TIME ZONE 'Asia/Kolkata')::date + 1)
                            OR (category = 'activity' AND status = 'approved' AND NOT emergency
                                AND day BETWEEN (now() AT TIME ZONE 'Asia/Kolkata')::date - 7
                                            AND (now() AT TIME ZONE 'Asia/Kolkata')::date + 30)))));
