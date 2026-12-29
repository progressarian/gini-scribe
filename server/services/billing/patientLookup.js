import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { toLocal10 } from "../../../shared/phone.js";
import { isNumberSearch, patientSearchByKind, patientSearchCondition } from "../patientSearch.js";
import { billNumberPattern } from "./billNumberSearch.js";
import { listPatientBills } from "./bills.js";
import { httpError } from "./transaction.js";

const RESULTS_MAX = 20;
const ID_RANK_SQL = (param) => `CASE
        WHEN upper(${param}::text) IN (upper(p.file_no), upper(p.ref_no)) THEN 0
        WHEN starts_with(upper(p.file_no), upper(${param}::text))
          OR starts_with(upper(p.ref_no), upper(${param}::text)) THEN 1
        ELSE 2 END`;
const PHONE_TEXT = /^\+?[\d\s()-]{10,}$/;

const shapePatient = (row) => ({
  id: row.id,
  name: row.name,
  file_no: row.file_no,
  ref_no: row.ref_no,
  phone: row.phone,
  age: row.age,
  sex: row.sex,
});

const searchText = (q) => {
  const text = String(q ?? "").trim();
  if (!PHONE_TEXT.test(text)) return text;
  return toLocal10(text);
};

export async function searchCounterPatients(
  q,
  db = pool,
  { byBillNumber = false, byKind = false, offset = 0 } = {},
) {
  const text = searchText(q);
  const match = await (byKind ? patientSearchByKind(q) : patientSearchCondition(text));
  if (!match) return { patients: [], more: false };
  const billNo = byBillNumber && !(byKind && isNumberSearch(q)) ? billNumberPattern(q) : null;
  const params = billNo ? [...match.params, billNo] : match.params;
  const matches = billNo
    ? `(${match.sql} OR p.id IN (SELECT b.patient_id FROM bills b WHERE b.bill_no ILIKE $${params.length}))`
    : match.sql;
  const typed = `$${params.length + 1}`;
  const skip = `$${params.length + 2}`;
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.file_no, p.ref_no, p.phone, ${patientAgeSql("p")} AS age, p.sex,
            (SELECT MAX(v.visit_date)::text FROM giniflow_visits v WHERE v.patient_id = p.id)
              AS last_visit
       FROM patients p
      WHERE ${matches} AND NOT COALESCE(p.is_blocked, FALSE)
      ORDER BY ${ID_RANK_SQL(typed)}, last_visit DESC NULLS LAST, p.name, p.id
      LIMIT ${RESULTS_MAX + 1} OFFSET ${skip}::int`,
    [...params, text, offset],
  );
  return {
    patients: rows
      .slice(0, RESULTS_MAX)
      .map((row) => ({ ...shapePatient(row), last_visit: row.last_visit })),
    more: rows.length > RESULTS_MAX,
  };
}

export async function patientBills(patientId, db = pool) {
  const id = Number(patientId);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
    throw httpError(400, "That patient could not be found");
  }
  const { rows } = await db.query(
    `SELECT id, name, file_no, ref_no, phone, ${patientAgeSql("patients")} AS age, sex FROM patients WHERE id = $1`,
    [id],
  );
  if (!rows.length) throw httpError(404, "That patient could not be found");
  return { patient: shapePatient(rows[0]), bills: await listPatientBills(id, db) };
}
