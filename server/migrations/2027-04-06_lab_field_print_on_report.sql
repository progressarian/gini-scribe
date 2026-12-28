BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE lab_test_catalog
  ADD COLUMN IF NOT EXISTS print_on_report BOOLEAN NOT NULL DEFAULT TRUE;

WITH hidden AS (
  UPDATE lab_test_catalog
     SET print_on_report = FALSE, edited_at = NOW(), updated_at = NOW()
   WHERE id = 900000033
     AND name ILIKE 'beta cross laps%'
     AND formula IS NULL
     AND print_on_report
  RETURNING id
)
INSERT INTO lab_catalog_audit (entity, entity_id, action, before, after)
SELECT 'field', id::text, 'update', '{"print_on_report": true}'::jsonb, '{"print_on_report": false}'::jsonb
  FROM hidden;

COMMIT;
