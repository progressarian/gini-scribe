import pool from "../../config/db.js";
import {
  consultChoiceLock,
  consultChoiceOf,
  isConsultStop,
  keepsForChoice,
} from "../../../shared/directConsult.js";
import { defaultPlan, getJourney, VISIT_DIRECT_CONSULT_SQL } from "./journey.js";
import { returnToQueue } from "./statusEngine.js";

export const CONSULT_TYPE_CHANGED = "consult_type_changed";
const SEEN_BY_DOCTOR = ["with_sd", "with_doctor"];

const refuse = (status, message) => Object.assign(new Error(message), { status });

async function lockVisit(client, visitId) {
  const { rows } = await client.query(
    `SELECT v.current_status, v.visit_type_id, v.assigned_doctor_id,
            COALESCE(d.short_name, d.name) AS doctor_name,
            COALESCE(d.chief_step, FALSE) AS chief_step,
            ${VISIT_DIRECT_CONSULT_SQL} AS direct_consult,
            COALESCE(t.for_online, FALSE) AS online
       FROM giniflow_visits v
       LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
       LEFT JOIN flow_visit_types t ON t.id = v.visit_type_id
      WHERE v.id = $1
      FOR UPDATE OF v`,
    [visitId],
  );
  if (!rows.length) throw refuse(404, "Visit not found");
  return rows[0];
}

async function stopsFor(client, visit, choice) {
  if (!visit.visit_type_id)
    throw refuse(409, "This visit has no visit type to take the consultation stops from.");
  const stops = (await defaultPlan(visit.visit_type_id, client)).filter(
    (p) => p.included && isConsultStop(p) && keepsForChoice(p, choice),
  );
  if (!stops.some((p) => SEEN_BY_DOCTOR.includes(p.chainStatus)))
    throw refuse(400, "This visit type has no stop for that consultation type.");
  return stops.map((p) =>
    p.chainStatus === "with_doctor" && visit.assigned_doctor_id
      ? { ...p, staffId: String(visit.assigned_doctor_id), staffName: visit.doctor_name }
      : p,
  );
}

async function insertStops(client, visitId, stops) {
  const ids = [];
  for (const s of stops) {
    const { rows } = await client.query(
      `INSERT INTO giniflow_visit_steps
         (visit_id, step_order, step_catalog_id, step_name, planned_duration_min,
          station, assigned_role, assigned_staff_id, assigned_staff_name, chain_status, source)
       VALUES ($1,
               (SELECT COALESCE(max(step_order), 0) + 1 FROM giniflow_visit_steps WHERE visit_id = $1),
               $2, $3, $4, $5, $6, $7, $8,
               (SELECT chain_status FROM flow_step_catalog WHERE id = $2), 'template')
       RETURNING id`,
      [
        visitId,
        s.catalogId,
        s.name,
        s.minutes,
        s.station,
        s.role,
        s.staffId || null,
        s.staffName || null,
      ],
    );
    ids.push(rows[0].id);
  }
  return ids;
}

async function placeBlock(client, visitId, blockIds, anchorOrder) {
  const block = new Set(blockIds);
  const { rows } = await client.query(
    `SELECT id, step_order FROM giniflow_visit_steps WHERE visit_id = $1 ORDER BY step_order`,
    [visitId],
  );
  const rest = rows.filter((r) => !block.has(r.id));
  const at = rest.filter((r) => r.step_order < anchorOrder).length;
  const ordered = [
    ...rest.slice(0, at).map((r) => r.id),
    ...blockIds,
    ...rest.slice(at).map((r) => r.id),
  ];
  await client.query(`SET CONSTRAINTS giniflow_visit_steps_order DEFERRED`);
  await client.query(
    `UPDATE giniflow_visit_steps s SET step_order = o.n
       FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, n)
      WHERE s.id = o.id AND s.visit_id = $1`,
    [visitId, ordered],
  );
}

async function chiefQueueStatus(client, visitId) {
  const { rows } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM giniflow_visit_events
                     WHERE visit_id = $1 AND status = 'vitals_done') AS vitals_done`,
    [visitId],
  );
  return rows[0].vitals_done ? "vitals_done" : "sd_pending";
}

async function settleStatus(client, visitId, { status, choice, from, actorId, actorRole }) {
  if (status !== "ready_for_doctor") return status;
  await client.query(
    `UPDATE giniflow_visit_steps
        SET status = 'pending', started_at = NULL, completed_at = NULL
      WHERE visit_id = $1 AND chain_status = 'ready_for_doctor' AND status = 'in_progress'`,
    [visitId],
  );
  const toStatus = await chiefQueueStatus(client, visitId);
  await returnToQueue(client, {
    visitId,
    toStatus,
    actorRole,
    actorId,
    meta: { reason: CONSULT_TYPE_CHANGED, from, to: choice },
  });
  return toStatus;
}

async function changeConsultChoiceIn(client, visitId, { choice, actorId, actorRole }) {
  const visit = await lockVisit(client, visitId);
  if (visit.online)
    throw refuse(
      400,
      "Online visits follow the consultant's own setting and cannot be changed here.",
    );
  if (!visit.chief_step || visit.direct_consult)
    throw refuse(
      400,
      `${visit.doctor_name || "This consultant"}'s patients do not have a Chief Endocrinologist step to choose.`,
    );

  const { steps } = await getJourney(visitId, client);
  const locked = consultChoiceLock(steps, visit.current_status);
  if (locked) throw refuse(409, locked);
  const from = consultChoiceOf(steps);
  if (from === choice) return null;

  const wanted = await stopsFor(client, visit, choice);
  const current = steps.filter((s) => s.status !== "skipped" && isConsultStop(s));
  const wantedIds = new Set(wanted.map((p) => p.catalogId));
  const currentIds = new Set(current.map((s) => s.catalogId));
  const removed = current.filter((s) => !wantedIds.has(s.catalogId));
  const added = wanted.filter((p) => !currentIds.has(p.catalogId));
  const anchorOrder = Math.min(...current.map((s) => s.order));

  if (removed.length)
    await client.query(`DELETE FROM giniflow_visit_steps WHERE id = ANY($1::uuid[])`, [
      removed.map((s) => s.stepId),
    ]);
  const addedIds = await insertStops(client, visitId, added);
  const blockIds = wanted.map(
    (p) =>
      current.find((s) => s.catalogId === p.catalogId)?.stepId ??
      addedIds[added.findIndex((a) => a.catalogId === p.catalogId)],
  );
  await placeBlock(client, visitId, blockIds, anchorOrder);

  const minutes = (list) => list.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
  await client.query(
    `UPDATE giniflow_visits
        SET planned_total_min = GREATEST(0, COALESCE(planned_total_min, 0) + $2), updated_at = NOW()
      WHERE id = $1`,
    [visitId, minutes(added) - minutes(removed)],
  );

  const statusTo = await settleStatus(client, visitId, {
    status: visit.current_status,
    choice,
    from,
    actorId,
    actorRole,
  });

  await client.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, details)
     VALUES ($1, 'giniflow_consult_type_changed', 'giniflow_visit', $2)`,
    [
      actorId,
      JSON.stringify({
        visitId,
        from,
        to: choice,
        removed: removed.map((s) => s.name),
        added: added.map((p) => p.name),
        statusFrom: visit.current_status,
        statusTo,
      }),
    ],
  );
  return { from, to: choice };
}

export async function changeConsultChoice(visitId, choices, db = pool) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await changeConsultChoiceIn(client, visitId, choices);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return getJourney(visitId, db);
}
