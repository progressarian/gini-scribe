import pool from "../../config/db.js";
import { httpError } from "../billing/transaction.js";
import { enqueue } from "../jobs/index.js";
import { JOBS, QUEUES } from "../jobs/queues.js";
import { ANALYZER_MODE } from "../../../shared/labBridge.js";

export const processJobId = (intakeId, receivedAt) =>
  `intake-${intakeId}-${new Date(receivedAt).getTime()}`;

export async function queueIntake(intakeId, receivedAt) {
  try {
    await enqueue(
      QUEUES.LAB,
      JOBS.LAB_RESULTS_PROCESS,
      { intakeId },
      { jobId: processJobId(intakeId, receivedAt) },
    );
    return true;
  } catch (error) {
    console.warn(
      `[lab-bridge] intake ${intakeId} saved, queue unavailable (${error.message}); the sweep will process it`,
    );
    return false;
  }
}

export async function acceptResults(
  bridgeId,
  { idempotencyKey, analyzerId, listenOnly, sample },
  db = pool,
) {
  const { rows: analyzers } = await db.query(
    `SELECT id, mode FROM lab_analyzers WHERE id = $1 AND bridge_id = $2`,
    [analyzerId, bridgeId],
  );
  if (!analyzers[0]) throw httpError(404, "This bridge has no such analyzer");
  const { rows } = await db.query(
    `WITH added AS (
       INSERT INTO lab_bridge_intake (bridge_id, analyzer_id, idempotency_key, payload, listen_only)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id, received_at, TRUE AS fresh)
     SELECT id, received_at, fresh FROM added
     UNION ALL
     SELECT id, received_at, FALSE FROM lab_bridge_intake WHERE idempotency_key = $3 AND NOT EXISTS (SELECT 1 FROM added)`,
    [
      bridgeId,
      analyzerId,
      idempotencyKey,
      { sample },
      Boolean(listenOnly) || analyzers[0].mode === ANALYZER_MODE.LISTEN,
    ],
  );
  const { id, received_at: receivedAt, fresh } = rows[0];
  const queued = fresh ? await queueIntake(id, receivedAt) : null;
  return { intakeId: Number(id), duplicate: !fresh, queued };
}
