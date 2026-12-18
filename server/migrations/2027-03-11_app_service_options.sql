-- WHY: "Request booking" in the patient app only said which service the
-- patient wanted (X-ray, physio, home care…). Staff then had to call to find
-- out which X-ray, whether physio was a single day or a package, or what kind
-- of home care was needed, and the patient saw no price.
-- WHAT: app_service_options is the list staff manage at /settings/app-offers
-- (scans, physio, home care). In-house tests link to a billing master item
-- (service_item_id) and take their price from it, per patient category, so
-- the app never shows a price the counter would not charge. Outsourced items
-- and packages carry their own optional price. A 'group' row only holds
-- children (Home care → Nursing → Injection / Patient care).
-- Requests now record the option picked, the plan (single day or package with
-- an end date) and the price quoted at the time, so a later price edit never
-- rewrites what the patient was told.
-- Run: node migrations/_runOne.mjs migrations/2027-03-11_app_service_options.sql
BEGIN;

CREATE TABLE IF NOT EXISTS app_service_options (
  id               SERIAL PRIMARY KEY,
  service_id       TEXT NOT NULL
                     CHECK (service_id IN ('xray', 'mri', 'ct', 'machine', 'physio', 'homecare')),
  parent_id        INTEGER REFERENCES app_service_options(id) ON DELETE CASCADE,
  name             TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description      TEXT,
  plan             TEXT NOT NULL DEFAULT 'single'
                     CHECK (plan IN ('group', 'single', 'package')),
  sessions         INTEGER CHECK (sessions IS NULL OR sessions BETWEEN 1 AND 365),
  price            NUMERIC(10, 2) CHECK (price IS NULL OR price >= 0),
  service_item_id  INTEGER REFERENCES service_items(id) ON DELETE SET NULL,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  is_active        BOOLEAN NOT NULL DEFAULT FALSE,
  created_by       INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A linked master item is priced by the master; a typed price would drift.
  CONSTRAINT app_service_options_one_price CHECK (service_item_id IS NULL OR price IS NULL),
  CONSTRAINT app_service_options_group_no_price
    CHECK (plan <> 'group' OR (price IS NULL AND service_item_id IS NULL))
);

CREATE INDEX IF NOT EXISTS app_service_options_service_idx
  ON app_service_options (service_id, parent_id, sort_order, id);
CREATE UNIQUE INDEX IF NOT EXISTS app_service_options_one_item
  ON app_service_options (service_id, service_item_id) WHERE service_item_id IS NOT NULL;

ALTER TABLE app_service_options ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON app_service_options FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON app_service_options FROM authenticated;
  END IF;
END $$;

-- Starting rows staff fill in prices for; inactive so nothing shows in the
-- app until someone turns it on.
INSERT INTO app_service_options (service_id, name, plan, sort_order)
SELECT 'homecare', v.name, 'group', v.sort_order
  FROM (VALUES ('MO at home', 1), ('Nursing at home', 2)) AS v(name, sort_order)
 WHERE NOT EXISTS (
   SELECT 1 FROM app_service_options o
    WHERE o.service_id = 'homecare' AND o.parent_id IS NULL AND o.name = v.name);

INSERT INTO app_service_options (service_id, parent_id, name, plan, sort_order)
SELECT 'homecare', p.id, v.name, 'single', v.sort_order
  FROM app_service_options p
  JOIN (VALUES ('MO at home', 'Doctor visit', 1),
               ('Nursing at home', 'Injection', 1),
               ('Nursing at home', 'Patient care', 2)) AS v(parent, name, sort_order)
    ON v.parent = p.name
 WHERE p.service_id = 'homecare' AND p.parent_id IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM app_service_options o WHERE o.parent_id = p.id AND o.name = v.name);

INSERT INTO app_service_options (service_id, name, plan, sessions, sort_order)
SELECT 'physio', 'Single session', 'single', 1, 1
 WHERE NOT EXISTS (SELECT 1 FROM app_service_options WHERE service_id = 'physio');

ALTER TABLE app_service_requests
  ADD COLUMN IF NOT EXISTS option_id    INTEGER REFERENCES app_service_options(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS option_name  TEXT,
  ADD COLUMN IF NOT EXISTS plan         TEXT CHECK (plan IS NULL OR plan IN ('single', 'package')),
  ADD COLUMN IF NOT EXISTS end_date     DATE,
  ADD COLUMN IF NOT EXISTS quoted_price NUMERIC(10, 2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_service_requests_end_after_start') THEN
    ALTER TABLE app_service_requests
      ADD CONSTRAINT app_service_requests_end_after_start
      CHECK (end_date IS NULL OR end_date >= requested_date);
  END IF;
END $$;

-- One open request per patient, service and option: a chest X-ray and a knee
-- X-ray can wait side by side, the same X-ray twice cannot.
DROP INDEX IF EXISTS app_service_requests_one_pending;
CREATE UNIQUE INDEX IF NOT EXISTS app_service_requests_one_pending_option
  ON app_service_requests (patient_id, service_id, COALESCE(option_id, 0))
  WHERE status = 'pending';

COMMIT;
