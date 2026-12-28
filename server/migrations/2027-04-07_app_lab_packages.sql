-- WHY: the patient app's lab booking sheet only offered single tests. Staff want
-- to sell test packages (several tests for one price), shown at the top of it.
-- WHAT: app_lab_packages is the list staff manage at /settings/app, and
-- app_lab_package_tests the billing master tests inside each one.
-- allow_offers decides whether app offers (app_offers) also come off a
-- package's price. It starts off, so a package is sold at its own price unless
-- staff choose otherwise. Counter bills are not changed by either table.
-- Reached only through the API, so RLS is on with no policies.
-- Run: node migrations/_runOne.mjs migrations/2027-04-07_app_lab_packages.sql
BEGIN;

CREATE TABLE IF NOT EXISTS app_lab_packages (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description   TEXT,
  price         NUMERIC(10, 2) NOT NULL CHECK (price > 0),
  allow_offers  BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT FALSE,
  created_by    INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_lab_package_tests (
  package_id       INTEGER NOT NULL REFERENCES app_lab_packages(id) ON DELETE CASCADE,
  service_item_id  INTEGER NOT NULL REFERENCES service_items(id) ON DELETE CASCADE,
  place            INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (package_id, service_item_id)
);

CREATE INDEX IF NOT EXISTS app_lab_package_tests_item_idx
  ON app_lab_package_tests (service_item_id);

ALTER TABLE app_lab_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_lab_package_tests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON app_lab_packages, app_lab_package_tests FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON app_lab_packages, app_lab_package_tests FROM authenticated;
  END IF;
END $$;

COMMIT;
