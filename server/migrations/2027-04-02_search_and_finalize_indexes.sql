CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_patients_search_trgm
  ON patients USING gin (
    name gin_trgm_ops,
    phone gin_trgm_ops,
    file_no gin_trgm_ops,
    ref_no gin_trgm_ops,
    abha_id gin_trgm_ops,
    alt_phone_text(alt_phone) gin_trgm_ops
  );

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_giniflow_events_consult_finalized
  ON giniflow_visit_events (visit_id, occurred_at DESC)
  WHERE meta->>'source' = 'consult_finalize' AND meta ? 'consultation_id';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_medications_classed_name_trgm
  ON medications USING gin (name gin_trgm_ops)
  WHERE drug_class IS NOT NULL AND drug_class <> '';
