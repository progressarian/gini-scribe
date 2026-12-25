// Free-text patient search — the matching rule behind /find (GET /api/patients)
// and the patient app's dev switcher (GET /api/patient/app/dev/patients).
// Kept in one place so the two can't drift: QA picking a patient in the app
// should find exactly who reception finds on /find for the same text.
import pool from "../config/db.js";

// Returns a WHERE fragment over alias `p` plus its params, numbered from
// `startIdx`. Null when there is no query text.
export async function patientSearchCondition(q, startIdx = 1) {
  const trimmed = String(q || "").trim();
  if (!trimmed) return null;
  const i = startIdx;
  // Exact-match short-circuit: file_no/phone/abha_id are unique identifiers,
  // so a full paste of one should return only that patient (not substring matches).
  const exactHit = await pool.query(
    `SELECT 1 FROM patients WHERE file_no = $1 OR upper(ref_no) = upper($1) OR phone = $1 OR $1 = ANY(alt_phone) OR abha_id = $1 LIMIT 1`,
    [trimmed],
  );
  if (exactHit.rowCount > 0) {
    return {
      sql: `(p.file_no = $${i} OR upper(p.ref_no) = upper($${i}) OR p.phone = $${i} OR $${i} = ANY(p.alt_phone) OR p.abha_id = $${i})`,
      params: [trimmed],
    };
  }
  return {
    sql: `p.id IN (
            SELECT s.id FROM patients s
             WHERE s.name ILIKE $${i} OR s.phone LIKE $${i} OR s.file_no ILIKE $${i}
                OR s.ref_no ILIKE $${i} OR s.abha_id ILIKE $${i}
                OR (alt_phone_text(s.alt_phone) LIKE $${i}
                    AND EXISTS (SELECT 1 FROM unnest(s.alt_phone) alt WHERE alt LIKE $${i}))
            UNION ALL
            SELECT a.patient_id FROM appointments a
             WHERE a.patient_id IS NOT NULL
               AND (a.file_no ILIKE $${i} OR a.patient_name ILIKE $${i} OR a.phone LIKE $${i})
          )`,
    params: [`%${trimmed}%`],
  };
}
