-- ============================================================
-- Patient app: an optional app price for X-ray and machine tests.
--
-- WHY. These options link to a billing master item and could only show its
-- price. Staff want to offer some of them at a different price in the app.
--
-- WHAT. Drops the rule that a linked option may not carry its own price. A
-- filled price is now what the app shows every patient; an empty one still
-- means the master's rate for the patient's category. No row changes here, so
-- every existing option keeps showing the master price.
--
-- Counter bills are not affected: they always use the billing master.
--
-- Idempotent. Run:
--   node migrations/_runOne.mjs migrations/2027-03-12_app_service_option_price_override.sql
-- ============================================================

BEGIN;

ALTER TABLE app_service_options DROP CONSTRAINT IF EXISTS app_service_options_one_price;

COMMIT;
