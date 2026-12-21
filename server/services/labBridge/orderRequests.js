import pool from "../../config/db.js";

const RETRY_WINDOW = "2 minutes";
const PAGE = 300;

export async function recordOrderRequest(
  { analyzerId, accession, sampleId = null, hostCodes = [], testNames = [], unrouted = [] },
  db = pool,
) {
  await db.query(
    `INSERT INTO lab_analyzer_order_requests
       (analyzer_id, accession_no, sample_id, found, host_codes, test_names, unrouted_tests, is_repeat)
     SELECT $1::int, $2::text, $3::uuid, $3::uuid IS NOT NULL, $4::text[], $5::text[], $6::text[],
            cardinality($4::text[]) > 0 AND (
              EXISTS (SELECT 1 FROM lab_analyzer_results r
                       WHERE r.sample_id = $3::uuid AND r.analyzer_id = $1::int
                         AND r.status <> 'observed')
              OR EXISTS (SELECT 1 FROM lab_analyzer_order_requests q
                          WHERE q.sample_id = $3::uuid AND q.analyzer_id = $1::int
                            AND cardinality(q.host_codes) > 0
                            AND q.requested_at < now() - $7::interval))`,
    [analyzerId, accession, sampleId, hostCodes, testNames, unrouted, RETRY_WINDOW],
  );
}

export async function listOrderRequests({ analyzerId = null, date }, db = pool) {
  const { rows } = await db.query(
    `SELECT q.id, q.accession_no, q.found, q.host_codes, q.test_names, q.unrouted_tests,
            q.is_repeat, q.requested_at, a.name AS analyzer_name,
            p.name AS patient_name, p.health_id
       FROM lab_analyzer_order_requests q
       JOIN lab_analyzers a ON a.id = q.analyzer_id
       LEFT JOIN giniflow_lab_samples s ON s.id = q.sample_id
       LEFT JOIN patients p ON p.id = s.patient_id
      WHERE q.requested_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND q.requested_at < ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND ($2::int IS NULL OR q.analyzer_id = $2)
      ORDER BY q.requested_at DESC, q.id DESC
      LIMIT $3`,
    [date, analyzerId, PAGE + 1],
  );
  return {
    more: rows.length > PAGE,
    scans: rows.slice(0, PAGE).map((row) => ({
      id: String(row.id),
      accession: row.accession_no,
      found: row.found,
      hostCodes: row.host_codes,
      tests: row.test_names,
      unrouted: row.unrouted_tests,
      isRepeat: row.is_repeat,
      requestedAt: row.requested_at,
      analyzerName: row.analyzer_name,
      patient: row.patient_name ? { name: row.patient_name, healthId: row.health_id } : null,
    })),
  };
}
