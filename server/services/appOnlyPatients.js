// Which app (Genie) patients are app-only — i.e. NOT a real Gini hospital
// patient. Shared by the admin list (GET /api/app-patients/non-gini) and the
// patient app's dev switcher (GET /api/patient/app/dev/patients).
//
// Classified by FILE NUMBER, not the migrated_to_gini flag: uploading a report
// during onboarding auto-creates a GNI- shell record and flips that flag, but
// the person is still an app-only user. So:
//   • no scribe link at all            → app-only
//   • linked to a GNI- shell           → app-only (app-origin)
//   • linked to a real record (P_xxx)  → hospital patient
import pool from "../config/db.js";

// Returns a predicate over genie patient rows (needs `gini_patient_id`).
// Resolves every numeric scribe link in one query.
export async function appOnlyClassifier(patients) {
  const numericIds = [
    ...new Set(
      (patients || [])
        .map((p) => p.gini_patient_id)
        .filter((v) => v && /^\d+$/.test(v))
        .map(Number),
    ),
  ];
  const fileNoById = new Map();
  if (numericIds.length) {
    const { rows } = await pool.query(
      `SELECT id, file_no FROM patients WHERE id = ANY($1::int[])`,
      [numericIds],
    );
    for (const r of rows) fileNoById.set(r.id, r.file_no || "");
  }

  return (p) => {
    if (!p.gini_patient_id) return true; // never touched hospital
    if (/^\d+$/.test(p.gini_patient_id)) {
      const fn = fileNoById.get(Number(p.gini_patient_id));
      // Unresolvable link (deleted scribe row) counts as app-only;
      // GNI- shells are app-origin; anything else is a real patient.
      return !fn || fn.toUpperCase().startsWith("GNI-");
    }
    return false; // legacy file_no-style link (P_xxx) → hospital patient
  };
}
