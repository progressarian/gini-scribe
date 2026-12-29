CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_documents_extraction_mismatch
  ON documents (created_at DESC)
  WHERE extracted_data->>'extraction_status' = 'mismatch_review';
