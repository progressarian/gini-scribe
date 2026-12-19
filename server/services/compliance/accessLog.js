import { cronPool } from "../../config/db.js";
import { createLogger } from "../logger.js";

const { log, error } = createLogger("Patient Access Log");

const REPEAT_WINDOW_MS = 10 * 60 * 1000;
const FLUSH_DELAY_MS = 5000;
const BATCH_ROWS = 100;
const MAX_QUEUED = 5000;
const MAX_REMEMBERED = 20000;

const recent = new Map();
let queue = [];
let timer = null;
let flushing = null;

const keyOf = (e) => [e.doctor_id, e.kind, e.subject, e.section].join("|");

function seenRecently(key, now) {
  const last = recent.get(key);
  if (last && now - last < REPEAT_WINDOW_MS) return true;
  recent.delete(key);
  recent.set(key, now);
  if (recent.size > MAX_REMEMBERED) recent.delete(recent.keys().next().value);
  return false;
}

function schedule() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flushAccessLog();
  }, FLUSH_DELAY_MS);
  timer.unref();
}

export function recordAccess(entry, now = Date.now()) {
  if (seenRecently(keyOf(entry), now)) return;
  if (queue.length >= MAX_QUEUED) return;
  queue.push({ ...entry, at: new Date(now).toISOString() });
  schedule();
}

const INSERT_BATCH = `
  WITH incoming AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb)
      AS e(doctor_id int, role text, kind text, subject text, section text, ip text, detail text, at timestamptz)
  ), resolved AS (
    SELECT e.*,
           CASE e.kind
             WHEN 'patient' THEN (SELECT id FROM patients WHERE id = e.subject::int)
             WHEN 'document' THEN (SELECT patient_id FROM documents WHERE id = e.subject::int)
             WHEN 'consultation' THEN (SELECT patient_id FROM consultations WHERE id = e.subject::int)
             WHEN 'bill' THEN (SELECT patient_id FROM bills WHERE id = e.subject::uuid)
             WHEN 'flow_visit' THEN (SELECT patient_db_id FROM flow_visits WHERE id = e.subject::uuid)
             WHEN 'lab_order' THEN (SELECT v.patient_id FROM giniflow_lab_orders o
                                     JOIN giniflow_visits v ON v.id = o.visit_id
                                    WHERE o.id = e.subject::uuid)
             WHEN 'giniflow_visit' THEN (SELECT patient_id FROM giniflow_visits WHERE id = e.subject::uuid)
           END AS patient_id
      FROM incoming e
  )
  INSERT INTO patient_access_log (at, doctor_id, role, patient_id, section, ip, detail)
  SELECT at, doctor_id, role, patient_id, section, ip, detail
    FROM resolved
   WHERE patient_id IS NOT NULL OR kind = 'list'`;

async function writeQueued(db) {
  while (queue.length) {
    const batch = queue.slice(0, BATCH_ROWS);
    try {
      await db.query(INSERT_BATCH, [JSON.stringify(batch)]);
      queue = queue.slice(batch.length);
    } catch (e) {
      error("write failed, will retry:", e.message);
      schedule();
      return;
    }
  }
}

export function flushAccessLog(db = cronPool) {
  flushing ??= writeQueued(db).finally(() => {
    flushing = null;
  });
  return flushing;
}

export async function runAccessLogCleanup(db = cronPool) {
  let removed = 0;
  try {
    for (;;) {
      const { rowCount } = await db.query(
        `DELETE FROM patient_access_log
          WHERE id IN (SELECT id FROM patient_access_log
                        WHERE at < NOW() - INTERVAL '1 year' ORDER BY at LIMIT $1)`,
        [BATCH_ROWS],
      );
      removed += rowCount;
      if (rowCount < BATCH_ROWS) break;
    }
    if (removed) log(`removed ${removed} entries older than one year`);
  } catch (e) {
    error("cleanup failed:", e.message);
  }
  return { removed };
}
