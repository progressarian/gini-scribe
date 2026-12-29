import pool from "../config/db.js";
import { createHub } from "./giniflow/eventHub.js";
import { assignToEditor } from "./obtAssignments.js";

const BATCH = 200;
const KEEP_DAYS = 2;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

export const ghmHub = createHub({
  eventName: "ghm",
  shape: ({ kind, appointmentId = null, patientId = null }) => ({ kind, appointmentId, patientId }),
});

let directWarned = false;

export async function signalGhm({ kind, appointmentId = null, patientId = null, actorId = null }) {
  const rowId = Number(appointmentId) > 0 ? Number(appointmentId) : null;
  try {
    await pool.query(
      `INSERT INTO ghm_live_events (kind, appointment_id, patient_id, actor_id)
       VALUES ($1, $2, $3, $4)`,
      [kind, rowId, patientId || null, actorId],
    );
  } catch (e) {
    ghmHub.publish({ kind, appointmentId: rowId, patientId: patientId || null });
    if (!directWarned) {
      directWarned = true;
      console.warn("[ghm] live events table unavailable, pushing changes directly:", e.message);
    }
  }
}

const RETRY_PRIME_MS = 60 * 1000;

let watermark = null;
let prunedAt = 0;
let primedAt = 0;

export async function primeGhmWatermark(db = pool) {
  primedAt = Date.now();
  try {
    const { rows } = await db.query(`SELECT COALESCE(max(seq), 0) AS seq FROM ghm_live_events`);
    watermark = Number(rows[0].seq);
  } catch (e) {
    watermark = null;
    console.error("[ghm] live events unavailable:", e.message);
  }
  return watermark;
}

export const GHM_TAIL_SQL = `SELECT m.top, e.seq, e.kind, e.appointment_id, e.patient_id
         FROM (SELECT COALESCE(max(seq), 0) AS top FROM ghm_live_events) m
         LEFT JOIN LATERAL (
           SELECT seq, kind, appointment_id, patient_id FROM ghm_live_events
            WHERE seq > $1 ORDER BY seq LIMIT ${BATCH}
         ) e ON TRUE
        ORDER BY e.seq`;

export async function ghmTailFrom(db = pool) {
  if (watermark !== null) return watermark;
  if (Date.now() - primedAt < RETRY_PRIME_MS) return null;
  return primeGhmWatermark(db);
}

export async function applyGhmTail(db, rows) {
  try {
    if (Number(rows[0]?.top ?? 0) < watermark) {
      watermark = 0;
      return;
    }
    const events = rows.filter((r) => r.seq !== null);
    for (const r of events) {
      ghmHub.publish({ kind: r.kind, appointmentId: r.appointment_id, patientId: r.patient_id });
    }
    if (events.length) watermark = Number(events[events.length - 1].seq);
    if (Date.now() - prunedAt > PRUNE_EVERY_MS) {
      prunedAt = Date.now();
      await db.query(
        `DELETE FROM ghm_live_events WHERE at < NOW() - make_interval(days => ${KEEP_DAYS})`,
      );
    }
  } catch (e) {
    console.error("[ghm] live tailer:", e.message);
  }
}

export async function tailGhm(db = pool) {
  const from = await ghmTailFrom(db);
  if (from === null) return;
  try {
    const { rows } = await db.query(GHM_TAIL_SQL, [from]);
    await applyGhmTail(db, rows);
  } catch (e) {
    console.error("[ghm] live tailer:", e.message);
  }
}

export async function noteGhmEdit(rawAppointmentId, actor, kind = "row") {
  let patientId = null;
  try {
    patientId = await assignToEditor(rawAppointmentId, actor);
  } catch (e) {
    console.error("[ghm] assign to editor:", e.message);
  }
  await signalGhm({ kind, appointmentId: rawAppointmentId, patientId, actorId: actor?.id ?? null });
}
