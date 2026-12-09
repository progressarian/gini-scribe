import pool from "../../config/db.js";

const MISSING_COLUMN = "42703";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bad = (message, status) => Object.assign(new Error(message), { status });

export const TEAM_NOTE_SQL = (o) => `(
  SELECT json_build_object('text', n.data->>'internal_note',
                           'by', COALESCE(d.short_name, d.name),
                           'at', n.data->>'internal_note_at')
    FROM (SELECT to_jsonb(${o}) AS data) n
    LEFT JOIN doctors d ON d.id = (n.data->>'internal_note_by')::int
   WHERE n.data->>'internal_note' IS NOT NULL)`;

export const cleanTeamNote = (note) => String(note || "").trim() || null;

export async function writeTeamNote(db, { visitId, orderIds, note, actorId = null }) {
  try {
    const { rowCount } = await db.query(
      `UPDATE giniflow_lab_orders
          SET internal_note = $3, internal_note_by = $4, internal_note_at = NOW()
        WHERE visit_id = $1 AND id = ANY($2::uuid[])`,
      [visitId, orderIds, cleanTeamNote(note), actorId],
    );
    return rowCount;
  } catch (e) {
    if (e.code !== MISSING_COLUMN) throw e;
    throw bad("Staff notes are not switched on yet — ask an administrator", 503);
  }
}

export async function setOrderTeamNote({ visitId, orderId, note, actorId = null }, db = pool) {
  const saved = UUID_RE.test(String(orderId))
    ? await writeTeamNote(db, { visitId, orderIds: [orderId], note, actorId })
    : 0;
  if (!saved) throw bad("This test is no longer on the list", 404);
  return { orderId, note: cleanTeamNote(note) };
}

export async function teamNotesOnBill(db, billId) {
  const { rows } = await db.query(
    `SELECT l.id, ${TEAM_NOTE_SQL("o")} AS team_note
       FROM bill_lines l JOIN giniflow_lab_orders o ON o.id = l.lab_order_id
      WHERE l.bill_id = $1 AND l.is_live`,
    [billId],
  );
  return new Map(rows.map((row) => [row.id, row.team_note]));
}
