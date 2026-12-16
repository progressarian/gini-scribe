import pool from "../../config/db.js";
import { getLabCanonical } from "../../utils/labCanonical.js";
import { COMPARISON } from "../../../shared/labBridge.js";

const MAX_ROWS = 500;
const WHOLE_NUMBER_ROUNDING_FROM = 100;

const canonicalOf = (name, unit) =>
  getLabCanonical(name, unit) || name.toLowerCase().replace(/\s+/g, "_");

const compact = (text) =>
  String(text ?? "")
    .replace(/\s+/g, "")
    .toLowerCase();

const asNumber = (text) => {
  const clean = String(text ?? "").trim();
  return clean !== "" && Number.isFinite(Number(clean)) ? Number(clean) : null;
};

const decimalsOf = (text) => (String(text).trim().split(".")[1] || "").length;

export function sameValue(machine, healthray) {
  const a = asNumber(machine);
  const b = asNumber(healthray);
  if (a === null || b === null) return compact(machine) === compact(healthray);
  const decimals = Math.min(decimalsOf(machine), decimalsOf(healthray));
  const roundable = decimals > 0 || Math.abs(b) >= WHOLE_NUMBER_ROUNDING_FROM;
  return Math.abs(a - b) <= (roundable ? 10 ** -decimals / 2 : 0) + 1e-9;
}

async function healthrayValues(rows, db) {
  const patientIds = [...new Set(rows.map((r) => r.patient_id).filter(Boolean))];
  const dates = [...new Set(rows.map((r) => r.case_date).filter(Boolean))];
  if (!patientIds.length || !dates.length) return new Map();
  const { rows: found } = await db.query(
    `SELECT patient_id, test_date, canonical_name, result, result_text, unit
       FROM lab_results
      WHERE source = 'lab_healthray' AND patient_id = ANY($1::int[]) AND test_date = ANY($2::date[])
      ORDER BY created_at`,
    [patientIds, dates],
  );
  return new Map(found.map((r) => [`${r.patient_id}|${r.test_date}|${r.canonical_name}`, r]));
}

function compare(row, values) {
  if (row.map_id === null) return { status: COMPARISON.NOT_MATCHED, healthray: null };
  const key = `${row.patient_id}|${row.case_date}|${canonicalOf(row.test_name, row.unit)}`;
  const other = values.get(key);
  if (!other) return { status: COMPARISON.WAITING, healthray: null };
  const value = other.result_text || (other.result === null ? null : String(other.result));
  const machine = `${row.comparator || ""}${row.value_text ?? ""}`;
  return {
    status: sameValue(machine, value) ? COMPARISON.MATCH : COMPARISON.DIFFERENT,
    healthray: { value, unit: other.unit },
  };
}

export async function testingResults({ analyzerId = null, date }, db = pool) {
  const { rows } = await db.query(
    `SELECT r.id, r.accession_no, r.host_code, r.map_id, r.value_text, r.comparator, r.unit,
            r.alarms, r.sample_warnings, r.unmatched_reason, r.measured_at, r.created_at,
            r.patient_id, c.name AS test_name, a.name AS analyzer_name,
            p.name AS patient_name, p.health_id, lc.case_date
       FROM lab_analyzer_results r
       JOIN lab_analyzers a ON a.id = r.analyzer_id
       LEFT JOIN lab_test_catalog c ON c.id = r.lab_test_catalog_id
       LEFT JOIN patients p ON p.id = r.patient_id
       LEFT JOIN LATERAL (
         SELECT case_date FROM lab_cases
          WHERE patient_case_no = r.lab_case_no AND patient_id = r.patient_id
          ORDER BY case_date DESC LIMIT 1) lc ON TRUE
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
  const values = await healthrayValues(shown, db);
  const counts = Object.fromEntries(Object.values(COMPARISON).map((status) => [status, 0]));
  const results = shown.map((row) => {
    const { status, healthray } = compare(row, values);
    counts[status] += 1;
    return {
      id: Number(row.id),
      accession: row.accession_no,
      patient: row.patient_id
        ? { id: row.patient_id, name: row.patient_name, healthId: row.health_id }
        : null,
      analyzerName: row.analyzer_name,
      hostCode: row.host_code,
      testName: row.test_name,
      value: row.value_text,
      comparator: row.comparator,
      unit: row.unit,
      alarms: [...(row.alarms || []), ...(row.sample_warnings || [])],
      healthray,
      comparison: status,
      reason: row.unmatched_reason,
      measuredAt: row.measured_at,
      receivedAt: row.created_at,
    };
  });
  return { results, counts, more: rows.length > MAX_ROWS };
}
