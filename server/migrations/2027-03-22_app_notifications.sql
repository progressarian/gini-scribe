BEGIN;

CREATE TABLE IF NOT EXISTS app_notification_categories (
  category    TEXT PRIMARY KEY,
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by  INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patient_notification_prefs (
  patient_id    INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  category      TEXT NOT NULL,
  push_enabled  BOOLEAN NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (patient_id, category)
);

CREATE TABLE IF NOT EXISTS app_notification_campaigns (
  id               BIGSERIAL PRIMARY KEY,
  request_key      UUID NOT NULL UNIQUE,
  category         TEXT NOT NULL,
  title            TEXT NOT NULL,
  message          TEXT NOT NULL,
  filters          JSONB NOT NULL DEFAULT '{}'::jsonb,
  status           TEXT NOT NULL DEFAULT 'scheduled'
                     CHECK (status IN ('scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  status_note      TEXT,
  scheduled_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  recipient_count  INTEGER NOT NULL DEFAULT 0,
  created_by       INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS app_notification_campaigns_due_idx
  ON app_notification_campaigns (scheduled_at) WHERE status IN ('scheduled', 'sending');

CREATE TABLE IF NOT EXISTS app_notification_recipients (
  campaign_id  BIGINT NOT NULL REFERENCES app_notification_campaigns(id) ON DELETE CASCADE,
  patient_id   INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  result       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (result IN ('pending', 'sending', 'sent', 'no_phone', 'not_allowed', 'failed')),
  PRIMARY KEY (campaign_id, patient_id)
);

CREATE INDEX IF NOT EXISTS app_notification_recipients_pending_idx
  ON app_notification_recipients (campaign_id, patient_id) WHERE result = 'pending';

ALTER TABLE patient_notifications
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS campaign_id BIGINT
    REFERENCES app_notification_campaigns(id) ON DELETE SET NULL;

UPDATE patient_notifications
   SET category = CASE
         WHEN kind = 'lab_report' THEN 'lab_report'
         WHEN kind IN ('lab_request', 'lab_date') THEN 'lab_request'
         WHEN kind IN ('service_offer', 'service_request', 'service_date') THEN 'booking'
         WHEN kind = 'visit_date' THEN 'appointment'
         WHEN kind IN ('dose_change', 'refill') THEN 'medicine'
       END
 WHERE category = 'general'
   AND kind IN ('lab_report', 'lab_request', 'lab_date', 'service_offer', 'service_request',
                'service_date', 'visit_date', 'dose_change', 'refill');

CREATE UNIQUE INDEX IF NOT EXISTS patient_notifications_campaign_once
  ON patient_notifications (campaign_id, patient_id) WHERE campaign_id IS NOT NULL;

ALTER TABLE app_notification_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_notification_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_notification_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_notification_recipients ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format(
        'REVOKE ALL ON app_notification_categories, patient_notification_prefs,
                       app_notification_campaigns, app_notification_recipients FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
