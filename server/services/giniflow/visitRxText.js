import pool from "../../config/db.js";
import { consultKey, consultKeyToWrite, visitForAppointment } from "./consultScope.js";
import { getVisitFollowUpNote, saveVisitFollowUpNote } from "./patientFollowUpNote.js";
import { assertVisit } from "./visitAdvice.js";

const SUGGESTION_LIMIT = 50;

export const RX_TEXT_FIELDS = {
  notes: { column: "rx_notes" },
  referral: { column: "referral_note", suggest: true },
};

const PATIENT_NOTE_FIELD = "followUp";

const fieldOf = (field) => {
  const config = RX_TEXT_FIELDS[field];
  if (!config) throw Object.assign(new Error("Unknown prescription field"), { status: 404 });
  return config;
};

async function suggestionsFor(column, db) {
  const { rows } = await db
    .query(
      `SELECT MIN(line) AS line, COUNT(*)::int AS uses
         FROM (
           SELECT btrim(part) AS line
             FROM giniflow_care_plans cp,
                  regexp_split_to_table(cp.${column}, '\\n+') AS part
            WHERE NULLIF(btrim(cp.${column}), '') IS NOT NULL
              AND cp.updated_at > NOW() - INTERVAL '365 days'
         ) lines
        WHERE length(line) BETWEEN 3 AND 300
        GROUP BY lower(line)
        ORDER BY uses DESC, MIN(line)
        LIMIT $1`,
      [SUGGESTION_LIMIT],
    )
    .catch(() => ({ rows: [] }));
  return rows.map((r) => r.line);
}

export async function getVisitRxText(visitId, field, db = pool) {
  if (field === PATIENT_NOTE_FIELD) return getVisitFollowUpNote(visitId, db);
  const { column, suggest } = fieldOf(field);
  await assertVisit(visitId, db);
  const key = await consultKey(db, visitId);
  const [{ rows }, suggestions] = await Promise.all([
    db.query(`SELECT ${column} AS text FROM giniflow_care_plans WHERE visit_id = $1${key.only()}`, [
      visitId,
    ]),
    suggest ? suggestionsFor(column, db) : [],
  ]);
  return { text: rows[0]?.text ?? "", suggestions };
}

export async function saveVisitRxText(visitId, field, text, actorId = null, db = pool) {
  if (field === PATIENT_NOTE_FIELD) return saveVisitFollowUpNote(visitId, text, actorId, db);
  const { column } = fieldOf(field);
  await assertVisit(visitId, db);
  const value = String(text ?? "").trim() || null;
  const key = await consultKeyToWrite(db, visitId);
  const { rows } = await db.query(
    `INSERT INTO giniflow_care_plans (visit_id${key.column}, ${column}, authored_by)
     VALUES ($1${key.value}, $2, $3)
     ON CONFLICT (visit_id${key.column}) DO UPDATE
        SET ${column} = EXCLUDED.${column},
            authored_by = COALESCE(giniflow_care_plans.authored_by, EXCLUDED.authored_by),
            updated_at = NOW()
     RETURNING ${column} AS text, updated_at`,
    [visitId, value, actorId],
  );
  return rows[0];
}

export async function appointmentRxText(appointmentId, db = pool) {
  const visit = await visitForAppointment(db, appointmentId);
  if (!visit) return {};
  const columns = Object.entries(RX_TEXT_FIELDS)
    .map(([field, { column }]) => `cp.${column} AS ${field}`)
    .join(", ");
  const { rows } = await db
    .query(
      `SELECT ${columns} FROM giniflow_care_plans cp
        WHERE cp.visit_id = $1${visit.key.only("cp")}
        LIMIT 1`,
      [visit.visitId],
    )
    .catch(() => ({ rows: [] }));
  const row = rows[0] || {};
  return Object.fromEntries(
    Object.keys(RX_TEXT_FIELDS).map((field) => [field, row[field]?.trim() || null]),
  );
}
