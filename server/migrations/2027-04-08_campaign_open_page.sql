-- WHY: staff want to choose which page of the patient app a message opens, and
-- patients are now told when their prescription is ready.
-- WHAT: open_page holds the page of a staff message (APP_PAGES in
-- shared/patientNotifications.js). Empty means the page of its category. The
-- index allows one "prescription is ready" notice per patient per day, however
-- often that prescription is saved again.
-- Run before deploying the code that reads open_page.
-- Run: node migrations/_runOne.mjs migrations/2027-04-08_campaign_open_page.sql
BEGIN;

ALTER TABLE app_notification_campaigns ADD COLUMN IF NOT EXISTS open_page TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS patient_notifications_rx_day_once
  ON patient_notifications (patient_id, (data->>'prescriptionDay'))
  WHERE kind = 'prescription';

COMMIT;
