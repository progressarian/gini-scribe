BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('public.giniflow_visit_consults') IS NULL
     OR to_regclass('public.giniflow_care_plans_one_per_consult') IS NULL
     OR to_regclass('public.giniflow_sd_notes_one_per_consult') IS NULL
     OR to_regclass('public.giniflow_interaction_acks_one_per_consult') IS NULL
     OR to_regclass('public.giniflow_plan_suggestions_one_open_per_consult') IS NULL THEN
    RAISE EXCEPTION 'Run 2027-02-28_visit_consults.sql first';
  END IF;
END $$;

ALTER TABLE giniflow_care_plans DROP CONSTRAINT IF EXISTS giniflow_care_plans_visit_id_key;
ALTER TABLE giniflow_sd_notes DROP CONSTRAINT IF EXISTS giniflow_sd_notes_visit_id_key;
ALTER TABLE giniflow_interaction_acks
  DROP CONSTRAINT IF EXISTS giniflow_interaction_acks_visit_id_rule_key_key;
DROP INDEX IF EXISTS giniflow_plan_suggestions_one_open;

COMMIT;
