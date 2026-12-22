import pool from "../config/db.js";

export async function findRefNoClash(refNo, exceptPatientId = null, db = pool) {
  if (!refNo) return null;
  const { rows } = await db.query(
    `SELECT id, name, file_no FROM patients
      WHERE (upper(ref_no) = upper($1) OR upper(file_no) = upper($1))
        AND ($2::int IS NULL OR id <> $2::int)
      ORDER BY id
      LIMIT 1`,
    [refNo, exceptPatientId],
  );
  return rows[0] || null;
}

export const refNoClashResponse = (refNo, owner) => ({
  error: `Ref no ${refNo} already belongs to ${owner.name || "another patient"} (${owner.file_no || "no file no"})`,
  field: "ref_no",
});

export const isRefNoUniqueViolation = (e) =>
  e?.code === "23505" && String(e.constraint || "").includes("patients_ref_no_uq");

export async function registrationDetails(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT id, name, phone, age, dob, sex, address, email, file_no, ref_no, abha_id
       FROM patients WHERE id = $1`,
    [patientId],
  );
  return rows[0] || null;
}
