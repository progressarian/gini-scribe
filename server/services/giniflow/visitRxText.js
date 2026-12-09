import pool from "../../config/db.js";
import { assertVisit } from "./visitAdvice.js";

const SUGGESTION_LIMIT = 50;

export const RX_TEXT_FIELDS = {
  notes: { column: "rx_notes" },
  referral: { column: "referral_note", suggest: true },
};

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
  const { column, suggest } = fieldOf(field);
  await assertVisit(visitId, db);
  const [{ rows }, suggestions] = await Promise.all([
    db.query(`SELECT ${column} AS text FROM giniflow_care_plans WHERE visit_id = $1`, [visitId]),
    suggest ? suggestionsFor(column, db) : [],
  ]);
  return { text: rows[0]?.text ?? "", suggestions };
}

export async function saveVisitRxText(visitId, field, text, actorId = null, db = pool) {
  const { column } = fieldOf(field);
  await assertVisit(visitId, db);
  const value = String(text ?? "").trim() || null;
  const { rows } = await db.query(
    `INSERT INTO giniflow_care_plans (visit_id, ${column}, authored_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (visit_id) DO UPDATE
        SET ${column} = EXCLUDED.${column},
            authored_by = COALESCE(giniflow_care_plans.authored_by, EXCLUDED.authored_by),
            updated_at = NOW()
     RETURNING ${column} AS text, updated_at`,
    [visitId, value, actorId],
  );
  return rows[0];
}

export async function appointmentRxText(appointmentId, db = pool) {
  if (!appointmentId) return {};
  const columns = Object.entries(RX_TEXT_FIELDS)
    .map(([field, { column }]) => `cp.${column} AS ${field}`)
    .join(", ");
  const { rows } = await db
    .query(
      `SELECT ${columns} FROM giniflow_visits v
         JOIN giniflow_care_plans cp ON cp.visit_id = v.id
        WHERE v.appointment_id = $1
        LIMIT 1`,
      [appointmentId],
    )
    .catch(() => ({ rows: [] }));
  const row = rows[0] || {};
  return Object.fromEntries(
    Object.keys(RX_TEXT_FIELDS).map((field) => [field, row[field]?.trim() || null]),
  );
}
