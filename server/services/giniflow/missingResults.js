const CASE_NOTE = "Completed without these values: ";
const CASE_NOTE_SEPARATOR = "; ";

export const caseMissingNote = (missing) => `${CASE_NOTE}${missing.join(CASE_NOTE_SEPARATOR)}`;

const NOT_IN_SINCE_SQL = (v, link) => `NOT EXISTS (
  SELECT 1 FROM lab_results r
   WHERE r.patient_id = ${v}.patient_id
     AND (${link} OR r.test_date = ${v}.visit_date)
     AND lower(btrim(m.name)) IN (lower(btrim(r.test_name)), lower(btrim(r.panel_name)))
)`;

export const MISSING_RESULTS_SQL = (v, p) => `
  (CASE WHEN ${v}.results_status = 'ready' THEN ARRAY(
    SELECT m.name
      FROM giniflow_lab_orders o
      JOIN LATERAL (
        SELECT e.meta FROM giniflow_lab_order_events e
         WHERE e.lab_order_id = o.id AND e.status = 'completed_early'
         ORDER BY e.occurred_at DESC LIMIT 1
      ) early ON TRUE
      CROSS JOIN LATERAL jsonb_array_elements_text(early.meta->'missing') m(name)
     WHERE o.visit_id = ${v}.id
       AND o.sample_status = 'uploaded'
       AND o.report_file_url IS NULL
       AND ${NOT_IN_SINCE_SQL(v, "r.lab_order_id = o.id")}
    UNION
    SELECT m.name
      FROM lab_cases lc
      JOIN giniflow_lab_case_actions a
        ON a.case_no = lc.case_no AND a.action = 'results_ready'
       AND starts_with(a.note, '${CASE_NOTE}')
      CROSS JOIN LATERAL unnest(
        string_to_array(substr(a.note, ${CASE_NOTE.length + 1}), '${CASE_NOTE_SEPARATOR}')
      ) m(name)
     WHERE lc.case_date = ${v}.visit_date
       AND (lc.patient_id = ${v}.patient_id
            OR (lc.patient_id IS NULL
                AND lc.raw_list_json->'patient'->>'healthray_uid' = ${p}.file_no))
       AND lc.pdf_storage_path IS NULL
       AND ${NOT_IN_SINCE_SQL(v, "r.lab_case_no = lc.case_no")}
     ORDER BY 1
  ) ELSE ARRAY[]::text[] END)`;

export const missingResultsText = (missing) =>
  missing?.length
    ? `Reports in · ${missing.length} value${missing.length === 1 ? "" : "s"} missing`
    : null;
