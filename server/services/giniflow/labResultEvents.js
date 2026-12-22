import pool from "../../config/db.js";
import { publish } from "./eventHub.js";
import { publishEvents } from "./realtimeBus.js";

export const RESULTS_TRACK = "results";

export async function announceOrderResults(
  orderId,
  { status = "results_saved", actorId = null, meta = {} } = {},
  db = pool,
) {
  await db.query(
    `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, actor_id, meta)
     VALUES ($1, $2, $3, 'lab', $4, $5)`,
    [orderId, RESULTS_TRACK, status, actorId, meta],
  );
}

export function announceCaseResults(date, visitId = null) {
  const event = { kind: "lab_order", visitId, status: "results_saved", date };
  publish(event);
  publishEvents([event]);
}
