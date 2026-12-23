import pool from "../config/db.js";
import { isGiniMade } from "./patientFileNo.js";

export async function appOnlyClassifier(patients) {
  const numericIds = [
    ...new Set(
      (patients || [])
        .map((p) => p.gini_patient_id)
        .filter((v) => v && /^\d+$/.test(v))
        .map(Number),
    ),
  ];
  const patientById = new Map();
  if (numericIds.length) {
    const { rows } = await pool.query(
      `SELECT id, file_no, file_no_auto FROM patients WHERE id = ANY($1::int[])`,
      [numericIds],
    );
    for (const r of rows) patientById.set(r.id, r);
  }

  return (p) => {
    if (!p.gini_patient_id) return true;
    if (/^\d+$/.test(p.gini_patient_id)) {
      const patient = patientById.get(Number(p.gini_patient_id));
      return !patient?.file_no || isGiniMade(patient);
    }
    return false;
  };
}
