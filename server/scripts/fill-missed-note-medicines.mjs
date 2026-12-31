import "../loadEnv.js";
import pool from "../config/db.js";
import { SCRIBE_NOTES_SQL } from "../services/healthray/notesRead.js";
import { parseNote } from "../services/pastedVisit/noteParser.js";
import { draftOf } from "../services/pastedVisit/draft.js";
import { insertMedicines } from "../services/pastedVisit/save.js";
import { invalidatePatientSummaries } from "../services/summaryCache.js";

const args = process.argv.slice(2);
const write = args.includes("--write");
const only = args.filter((a) => !a.startsWith("--"));
const PAUSE_MS = 300;
const AUDIT_ACTION = "visit.note_medicines_filled";
const MEDS_IN_NOTE = String.raw`\m(TAB|CAP|INJ|SYP|SACHET)\M`;
const EMPTY_LIST = (value) =>
  `(CASE WHEN jsonb_typeof(${value}) = 'array' THEN jsonb_array_length(${value}) ELSE 0 END) = 0`;

if (write && !only.length) {
  console.error("Name the reviewed patients: fill-missed-note-medicines.mjs --write P_1 P_2");
  process.exit(1);
}

const CANDIDATES_SQL = `
  SELECT DISTINCT ON (a.patient_id)
         a.id, a.patient_id, a.consultation_id, a.appointment_date::text AS day, a.doctor_name,
         a.healthray_clinical_notes AS note, p.file_no, p.name
    FROM appointments a
    JOIN patients p ON p.id = a.patient_id
   WHERE a.status IN ('seen', 'completed')
     AND a.healthray_clinical_notes ~* $1
     AND ${EMPTY_LIST("a.healthray_medications")}
     AND ${EMPTY_LIST("a.opd_medications")}
     AND NOT ${SCRIBE_NOTES_SQL("a")}
     AND COALESCE(a.notes_read_status, '') NOT IN ('scribe', 'skipped_date_mismatch')
     AND ($2::int IS NULL OR a.id = $2)
     AND NOT EXISTS (SELECT 1 FROM medications m
                      WHERE m.patient_id = a.patient_id AND m.is_active)
     AND NOT EXISTS (SELECT 1 FROM consultations c
                      WHERE c.patient_id = a.patient_id
                        AND (c.visit_date > a.appointment_date
                             OR (c.visit_date = a.appointment_date
                                 AND NOT ${EMPTY_LIST("c.con_data->'medications_confirmed'")})))
     AND NOT EXISTS (SELECT 1 FROM appointments later
                      WHERE later.patient_id = a.patient_id
                        AND later.appointment_date > a.appointment_date
                        AND later.status IN ('seen', 'completed', 'checkedin', 'in_visit', 'in-progress'))
     AND NOT EXISTS (SELECT 1 FROM documents d
                      WHERE d.patient_id = a.patient_id AND d.doc_type = 'prescription'
                        AND d.source IN ('visit', 'scribe') AND d.doc_date >= a.appointment_date)
     AND NOT EXISTS (SELECT 1 FROM giniflow_visits v
                      WHERE v.patient_id = a.patient_id AND v.visit_date >= a.appointment_date
                        AND (v.visit_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1
                             OR EXISTS (SELECT 1 FROM giniflow_rx_items i WHERE i.visit_id = v.id)
                             OR EXISTS (SELECT 1 FROM giniflow_visit_events e
                                         WHERE e.visit_id = v.id AND e.status = 'doctor_done'
                                           AND e.meta ? 'consultation_id')))
   ORDER BY a.patient_id, a.appointment_date DESC, (a.status = 'completed') DESC, a.id DESC`;

const candidates = async (db, appointmentId = null) =>
  (await db.query(CANDIDATES_SQL, [MEDS_IN_NOTE, appointmentId])).rows;

function medicinesIn({ note, day, doctor_name: doctorName }) {
  const text = note.replace(/\r/g, "");
  return draftOf(parseNote(text, day, doctorName), text, day).medications;
}

async function fill(candidate) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT 1 FROM patients WHERE id = $1 FOR NO KEY UPDATE", [
      candidate.patient_id,
    ]);
    const [current] = await candidates(db, candidate.id);
    if (!current) {
      await db.query("ROLLBACK");
      return "skipped, the record changed since the list was made";
    }
    const medications = medicinesIn(current);
    await db.query(
      `UPDATE appointments SET healthray_medications = $2::jsonb, updated_at = NOW() WHERE id = $1`,
      [current.id, JSON.stringify(medications)],
    );
    await db.query(
      `UPDATE consultations
          SET con_data = COALESCE(con_data, '{}'::jsonb)
                         || jsonb_build_object('medications_confirmed', $2::jsonb)
        WHERE id = $1`,
      [current.consultation_id, JSON.stringify(medications)],
    );
    await insertMedicines(
      db,
      {
        patientId: current.patient_id,
        consultationId: current.consultation_id,
        appointmentId: current.id,
      },
      { visit_date: current.day, medications },
    );
    await db.query(
      `INSERT INTO audit_log (doctor_id, action, entity_type, entity_id, details)
       VALUES (NULL, $1, 'patient', $2, $3)`,
      [
        AUDIT_ACTION,
        current.patient_id,
        JSON.stringify({
          appointment_id: current.id,
          consultation_id: current.consultation_id,
          visit_date: current.day,
          medicines: medications.length,
        }),
      ],
    );
    await db.query(write ? "COMMIT" : "ROLLBACK");
    if (!write) return `${medications.length} medicine(s) rehearsed and rolled back`;
    await invalidatePatientSummaries(current.patient_id).catch(() => {});
    return `${medications.length} medicine(s) saved`;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

try {
  const found = (await candidates(pool))
    .filter((c) => !only.length || only.includes(c.file_no))
    .map((c) => ({ ...c, medicines: medicinesIn(c) }))
    .filter((c) => c.medicines.length);
  console.log(`${found.length} patient(s) with a note, no saved medicines and none current`);
  for (const c of found) {
    console.log(`\n${c.file_no} · visit ${c.day} · appointment ${c.id}`);
    for (const m of c.medicines) {
      const parts = [m.name, m.form, m.dose, m.frequency, m.timing, m.route, m.instructions];
      console.log(`  ${parts.map((v) => v || "-").join(" | ")}`);
    }
    if (only.length) {
      console.log(`  → ${await fill(c)}`);
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
  if (!write) console.log("\nNothing was written.");
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
  process.exit();
}
