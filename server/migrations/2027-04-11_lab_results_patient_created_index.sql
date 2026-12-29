CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_lab_results_patient_created
  ON lab_results (patient_id, created_at);
