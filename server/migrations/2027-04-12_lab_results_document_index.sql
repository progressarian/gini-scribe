CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_lab_results_document
  ON lab_results (document_id)
  WHERE document_id IS NOT NULL;
