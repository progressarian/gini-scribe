import pool from "../../config/db.js";
import { likePattern } from "../billing/common.js";

const FROM = `
    FROM patient_access_log l
    LEFT JOIN patients p ON p.id = l.patient_id
    LEFT JOIN doctors d ON d.id = l.doctor_id`;

const IST_START = (param) => `($${param}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`;

export async function listRecordAccess(filters, db = pool) {
  const { patient, staff, section, from, to, page, limit } = filters;
  const where = [];
  const params = [];
  if (patient) {
    const at = params.push(likePattern(patient));
    where.push(`l.patient_id IN (SELECT id FROM patients
      WHERE name ILIKE $${at} OR file_no ILIKE $${at} OR phone LIKE $${at})`);
  }
  if (staff) {
    where.push(
      `l.doctor_id IN (SELECT id FROM doctors WHERE name ILIKE $${params.push(likePattern(staff))})`,
    );
  }
  if (section) where.push(`l.section = $${params.push(section)}`);
  if (from) where.push(`l.at >= ${IST_START(params.push(from))}`);
  if (to) where.push(`l.at < ${IST_START(params.push(to))} + INTERVAL '1 day'`);
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [{ rows }, count] = await Promise.all([
    db.query(
      `SELECT l.id, l.at, l.section, l.role, l.ip, l.detail, l.patient_id, p.name AS patient_name,
              p.file_no, d.name AS staff_name ${FROM} ${filter}
        ORDER BY l.at DESC, l.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit],
    ),
    db.query(`SELECT COUNT(*)::int AS n FROM patient_access_log l ${filter}`, params),
  ]);
  return { data: rows, total: count.rows[0].n, page };
}
