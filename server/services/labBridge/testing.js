import pool from "../../config/db.js";
import { HEARD_STATUS } from "../../../shared/labBridge.js";

const MAX_ROWS = 500;

export async function testingResults({ analyzerId = null, date }, db = pool) {
  const { rows } = await db.query(
    `SELECT r.id, r.accession_no, r.host_code, r.map_id, r.value_text, r.comparator, r.unit,
            r.alarms, r.sample_warnings, r.unmatched_reason,
            r.measured_at AT TIME ZONE 'Asia/Kolkata' AS measured_at, r.created_at,
            r.patient_id, c.name AS test_name, a.name AS analyzer_name,
            p.name AS patient_name, p.health_id, p.file_no
       FROM lab_analyzer_results r
       JOIN lab_analyzers a ON a.id = r.analyzer_id
       LEFT JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
       LEFT JOIN patients p ON p.id = r.patient_id
      WHERE r.status = 'observed'
        AND r.created_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
        AND r.created_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
        AND ($1::int IS NULL OR r.analyzer_id = $1::int)
        AND NOT EXISTS (SELECT 1 FROM lab_analyzer_ignored_codes i
                         WHERE i.model_id = a.model_id AND i.host_code = r.host_code)
      ORDER BY r.created_at DESC, r.id DESC LIMIT ${MAX_ROWS + 1}`,
    [analyzerId, date],
  );
  const shown = rows.slice(0, MAX_ROWS);
  const counts = Object.fromEntries(Object.values(HEARD_STATUS).map((status) => [status, 0]));
  const results = shown.map((row) => {
    const status =
      row.map_id !== null && row.patient_id ? HEARD_STATUS.MATCHED : HEARD_STATUS.NOT_MATCHED;
    counts[status] += 1;
    return {
      id: Number(row.id),
      accession: row.accession_no,
      patient: row.patient_id
        ? {
            id: row.patient_id,
            name: row.patient_name,
            healthId: row.health_id,
            fileNo: row.file_no,
          }
        : null,
      analyzerName: row.analyzer_name,
      hostCode: row.host_code,
      testName: row.test_name,
      value: row.value_text,
      comparator: row.comparator,
      unit: row.unit,
      alarms: [...(row.alarms || []), ...(row.sample_warnings || [])],
      status,
      reason: row.unmatched_reason,
      measuredAt: row.measured_at,
      receivedAt: row.created_at,
    };
  });
  return { results, counts, more: rows.length > MAX_ROWS };
}
