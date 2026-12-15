BEGIN;

ALTER TABLE lab_analyzers DROP CONSTRAINT IF EXISTS lab_analyzers_mode_check;
ALTER TABLE lab_analyzers ADD CONSTRAINT lab_analyzers_mode_check
  CHECK (mode IN ('off', 'listen', 'results_only', 'host_query'));

ALTER TABLE lab_analyzers DROP CONSTRAINT IF EXISTS lab_analyzers_listen_serial_check;
ALTER TABLE lab_analyzers ADD CONSTRAINT lab_analyzers_listen_serial_check
  CHECK (mode <> 'listen' OR transport = 'serial');

ALTER TABLE lab_bridge_intake
  ADD COLUMN IF NOT EXISTS listen_only BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE lab_analyzer_results DROP CONSTRAINT IF EXISTS lab_analyzer_results_status_check;
ALTER TABLE lab_analyzer_results ADD CONSTRAINT lab_analyzer_results_status_check
  CHECK (status IN ('pending', 'superseded', 'verified', 'rejected', 'unmatched', 'observed'));

ALTER TABLE lab_analyzer_results DROP CONSTRAINT IF EXISTS lab_analyzer_results_check1;
ALTER TABLE lab_analyzer_results DROP CONSTRAINT IF EXISTS lab_analyzer_results_map_check;
ALTER TABLE lab_analyzer_results ADD CONSTRAINT lab_analyzer_results_map_check
  CHECK (status IN ('unmatched', 'rejected') OR map_id IS NOT NULL
         OR (status = 'observed' AND unmatched_reason IS NOT NULL));

CREATE INDEX IF NOT EXISTS lab_analyzer_results_observed
  ON lab_analyzer_results (created_at) WHERE status = 'observed';

COMMIT;
