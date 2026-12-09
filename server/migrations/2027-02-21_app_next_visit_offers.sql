-- ============================================================
-- Patient app: next visit, pre-visit lab booking, app offers, report links.
--
-- WHY. The app (myhealthgenie) now shows the next appointment with the tests
-- the doctor ordered for it, lets the patient book them (plus extras) with an
-- approximate bill, applies time-based "book early" offers, and opens a lab
-- report straight from a WhatsApp link or a push notification.
--
-- WHAT.
--   giniflow_rx_items.hold_reason — why a medicine is on hold, shown in the app.
--   app_offers           — admin-managed app discounts (/settings/app-offers).
--                          Deliberately separate from discount_rules: these are
--                          marketing offers shown to patients in the app, not
--                          counter billing rules.
--   lab_test_requests    — gains the linked appointment, priced line items and
--                          the server-computed quote (never trusted from client).
--   app_lab_nudges       — "remind me later" snooze for the pre-visit drawer.
--   report_share_links   — opaque, expiring tokens behind /r/:token.
--
-- New tables are reached only through the API (connects as owner), so RLS is
-- enabled with no policies and anon/authenticated are revoked: PostgREST
-- cannot see them.
--
-- Additive and idempotent. Run:
--   node migrations/_runOne.mjs migrations/2027-02-21_app_next_visit_offers.sql
-- ============================================================

BEGIN;

ALTER TABLE giniflow_rx_items ADD COLUMN IF NOT EXISTS hold_reason TEXT;

CREATE TABLE IF NOT EXISTS app_offers (
  id               SERIAL PRIMARY KEY,
  title            TEXT NOT NULL,
  description      TEXT,
  banner_text      TEXT,
  kind             TEXT NOT NULL DEFAULT 'percent' CHECK (kind IN ('percent', 'flat')),
  value            NUMERIC(10,2) NOT NULL CHECK (value > 0),
  rule             TEXT NOT NULL DEFAULT 'days_before_appointment'
                   CHECK (rule IN ('days_before_appointment', 'date_range', 'always')),
  min_days_before  INTEGER CHECK (min_days_before IS NULL OR min_days_before >= 0),
  max_days_before  INTEGER CHECK (max_days_before IS NULL OR max_days_before >= 0),
  applies_to       TEXT NOT NULL DEFAULT 'lab_tests' CHECK (applies_to IN ('lab_tests')),
  scheme_codes     TEXT[],
  valid_from       DATE,
  valid_to         DATE,
  priority         INTEGER NOT NULL DEFAULT 0,
  is_active        BOOLEAN NOT NULL DEFAULT false,
  created_by       INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_offers_percent_max CHECK (kind <> 'percent' OR value <= 100),
  CONSTRAINT app_offers_days_order CHECK (
    min_days_before IS NULL OR max_days_before IS NULL OR min_days_before <= max_days_before
  )
);

CREATE INDEX IF NOT EXISTS idx_app_offers_active ON app_offers (is_active, priority DESC);

-- Seed the three launch offers, inactive, so the admin switches them on.
INSERT INTO app_offers (title, banner_text, kind, value, rule, min_days_before, max_days_before, priority)
SELECT t.title, t.banner, 'percent', t.value, 'days_before_appointment', t.min_d, t.max_d, t.prio
  FROM (VALUES
    ('Early bird — 7+ days before visit', '20% off when you book 7+ days before your visit', 20, 7, NULL::int, 30),
    ('Book 3+ days before visit',          '10% off when you book 3+ days before your visit', 10, 3, 6,         20),
    ('Book on visit day',                  '5% off on tests booked on your visit day',          5, 0, 0,         10)
  ) AS t(title, banner, value, min_d, max_d, prio)
 WHERE NOT EXISTS (SELECT 1 FROM app_offers);

ALTER TABLE lab_test_requests ADD COLUMN IF NOT EXISTS appointment_id INTEGER;
ALTER TABLE lab_test_requests ADD COLUMN IF NOT EXISTS items JSONB;
ALTER TABLE lab_test_requests ADD COLUMN IF NOT EXISTS subtotal NUMERIC(10,2);
ALTER TABLE lab_test_requests ADD COLUMN IF NOT EXISTS offer_id INTEGER REFERENCES app_offers(id) ON DELETE SET NULL;
ALTER TABLE lab_test_requests ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2);
ALTER TABLE lab_test_requests ADD COLUMN IF NOT EXISTS est_total NUMERIC(10,2);
ALTER TABLE lab_test_requests ADD COLUMN IF NOT EXISTS preferred_collection_date DATE;

CREATE INDEX IF NOT EXISTS idx_labreq_appointment
  ON lab_test_requests (appointment_id) WHERE appointment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS app_lab_nudges (
  patient_id      INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id  INTEGER NOT NULL,
  snoozed_until   TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (patient_id, appointment_id)
);

CREATE TABLE IF NOT EXISTS report_share_links (
  token           TEXT PRIMARY KEY,
  patient_id      INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  document_id     INTEGER,
  lab_order_id    UUID,
  expires_at      TIMESTAMPTZ NOT NULL,
  opened_count    INTEGER NOT NULL DEFAULT 0,
  last_opened_at  TIMESTAMPTZ,
  created_by      INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT report_share_links_target CHECK (document_id IS NOT NULL OR lab_order_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_report_links_patient
  ON report_share_links (patient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_report_links_document
  ON report_share_links (document_id) WHERE document_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_report_links_lab_order
  ON report_share_links (lab_order_id) WHERE lab_order_id IS NOT NULL;

ALTER TABLE app_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_lab_nudges ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_share_links ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON app_offers, app_lab_nudges, report_share_links FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON app_offers, app_lab_nudges, report_share_links FROM authenticated;
  END IF;
END $$;

COMMIT;
