import pool from "../../config/db.js";
import { httpError } from "../billing/transaction.js";
import { getLabCanonical } from "../../utils/labCanonical.js";
import { flagForRange } from "../../utils/labFlag.js";
import { nonTestPredicate } from "../../utils/nonTests.js";

const READINGS_MAX = 2000;

const VITALS = new Set(["Weight", "BMI", "Systolic BP", "Diastolic BP", "Waist"]);

const SOURCE_LABEL = {
  lab_healthray: "Lab",
  report_extract: "Uploaded report",
  healthray: "Doctor's notes",
  prescription_parsed: "Doctor's notes",
  opd: "Doctor's notes",
  patient_app: "Patient app",
};

const STORED_FLAG = { H: "HIGH", HIGH: "HIGH", L: "LOW", LOW: "LOW" };

const READINGS_SQL = `
  SELECT r.id, r.test_name, r.canonical_name, r.test_date::text AS day, r.result, r.result_text,
         r.unit, r.ref_range, r.flag, r.is_critical, r.source,
         (r.lab_order_id IS NOT NULL OR r.lab_case_no IS NOT NULL) AS from_lab,
         COALESCE(o.case_no, c.patient_case_no) AS lab_no
    FROM lab_results r
    LEFT JOIN giniflow_lab_orders o ON o.id = r.lab_order_id
    LEFT JOIN lab_cases c ON c.case_no = r.lab_case_no
   WHERE r.patient_id = $1
     AND (r.result IS NOT NULL OR NULLIF(btrim(r.result_text), '') IS NOT NULL)
     AND ${nonTestPredicate("r.test_name")}
   ORDER BY r.test_date DESC NULLS LAST, from_lab DESC, r.id DESC
   LIMIT ${READINGS_MAX + 1}`;

const testOf = (row) =>
  row.canonical_name || getLabCanonical(row.test_name, row.unit) || row.test_name.trim();

const valueOf = (row) =>
  row.result != null ? String(Number(row.result)) : String(row.result_text).trim();

const flagOf = (row) => {
  if (row.is_critical) return "CRITICAL";
  const byRange = row.result != null ? flagForRange(Number(row.result), row.ref_range) : null;
  return byRange || STORED_FLAG[String(row.flag || "").toUpperCase()] || null;
};

const readingOf = (row) => ({
  id: row.id,
  day: row.day,
  testName: row.test_name,
  value: valueOf(row),
  unit: row.unit || "",
  refRange: row.ref_range || "",
  flag: flagOf(row),
  labNo: row.lab_no,
  source: row.from_lab ? "Lab" : SOURCE_LABEL[row.source] || "Entered by staff",
});

const isCopy = (readings, next) =>
  readings.some(
    (reading) =>
      reading.day === next.day &&
      reading.value.toLowerCase() === next.value.toLowerCase() &&
      (!reading.unit || !next.unit || reading.unit.toLowerCase() === next.unit.toLowerCase()),
  );

export function groupReadings(rows) {
  const tests = new Map();
  for (const row of rows) {
    const name = testOf(row);
    if (VITALS.has(name)) continue;
    const key = name.toLowerCase();
    if (!tests.has(key)) tests.set(key, { key, name, readings: [] });
    const { readings } = tests.get(key);
    const reading = readingOf(row);
    if (!isCopy(readings, reading)) readings.push(reading);
  }
  return [...tests.values()];
}

export async function patientReadings(patientId, db = pool) {
  const { rows } = await db.query(READINGS_SQL, [patientId]);
  return groupReadings(rows.slice(0, READINGS_MAX));
}

export async function labReadings(patientId, db = pool) {
  const { rows: found } = await db.query(
    `SELECT 1 FROM patients WHERE id = $1 AND NOT COALESCE(is_blocked, FALSE)`,
    [patientId],
  );
  if (!found.length) throw httpError(404, "That patient could not be found");
  const { rows } = await db.query(READINGS_SQL, [patientId]);
  return {
    tests: groupReadings(rows.slice(0, READINGS_MAX)),
    more: rows.length > READINGS_MAX,
  };
}
