import pool from "../../config/db.js";
import {
  consultChoiceLock,
  consultChoiceOf,
  isConsultStop,
  keepsForChoice,
} from "../../../shared/directConsult.js";
import {
  bookedWithOtherDoctors,
  chiefConsultChoice,
  defaultPlan,
  getJourney,
  keepChiefOffConsultantStop,
  VISIT_DIRECT_CONSULT_SQL,
} from "./journey.js";
import { advanceStatus, returnToQueue } from "./statusEngine.js";
import { twoConsultSql } from "./visitConsults.js";
import { chainIndex, isChainStatus } from "../../../shared/giniflowStatus.js";

export const CONSULT_TYPE_CHANGED = "consult_type_changed";
const SEEN_BY_DOCTOR = ["with_sd", "with_doctor"];

const refuse = (status, message) => Object.assign(new Error(message), { status });

async function lockVisit(client, visitId) {
  const { rows } = await client.query(
    `SELECT v.current_status, v.visit_type_id, v.assigned_doctor_id,
            COALESCE(d.short_name, d.name) AS doctor_name,
            COALESCE(d.chief_step, FALSE) AS chief_step,
            ${VISIT_DIRECT_CONSULT_SQL} AS direct_consult,
            ${twoConsultSql("v")} AS two_consults,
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

const blockAnchor = (steps, consultStops) => {
  const near = consultStops.length
    ? consultStops
    : steps.filter((s) => ["with_rx", "dispensed"].includes(s.chainStatus));
  return near.length
    ? Math.min(...near.map((s) => s.order))
    : Math.max(0, ...steps.map((s) => s.order)) + 1;
};

async function swapConsultStops(client, visitId, visit, steps, choice) {
  const wanted = await stopsFor(client, visit, choice);
  const consultStops = steps.filter(isConsultStop);
  const current = consultStops.filter((s) => s.status !== "skipped");
  const wantedIds = new Set(wanted.map((p) => p.catalogId));
  const removed = consultStops.filter((s) => !wantedIds.has(s.catalogId));
  const revived = consultStops.filter((s) => s.status === "skipped" && wantedIds.has(s.catalogId));
  const added = wanted.filter((p) => !consultStops.some((s) => s.catalogId === p.catalogId));
  const anchorOrder = blockAnchor(steps, current.length ? current : consultStops);

  if (removed.length)
    await client.query(`DELETE FROM giniflow_visit_steps WHERE id = ANY($1::uuid[])`, [
      removed.map((s) => s.stepId),
    ]);
  if (revived.length)
    await client.query(
      `UPDATE giniflow_visit_steps SET status = 'pending', started_at = NULL, completed_at = NULL
        WHERE id = ANY($1::uuid[])`,
      [revived.map((s) => s.stepId)],
    );
  const addedIds = await insertStops(client, visitId, added);
  const blockIds = wanted.map(
    (p) =>
      consultStops.find((s) => s.catalogId === p.catalogId)?.stepId ??
      addedIds[added.findIndex((a) => a.catalogId === p.catalogId)],
  );
  await placeBlock(client, visitId, blockIds, anchorOrder);
  if (visit.assigned_doctor_id)
    await client.query(
      `UPDATE giniflow_visit_steps SET assigned_staff_id = $2, assigned_staff_name = $3
        WHERE visit_id = $1 AND chain_status = 'with_doctor' AND status = 'pending'`,
      [visitId, String(visit.assigned_doctor_id), visit.doctor_name],
    );
  await keepChiefOffConsultantStop(client, visitId);

  const minutes = (list) => list.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
  const removedLive = removed.filter((s) => s.status !== "skipped");
  await client.query(
    `UPDATE giniflow_visits
        SET planned_total_min = GREATEST(0, COALESCE(planned_total_min, 0) + $2), updated_at = NOW()
      WHERE id = $1`,
    [visitId, minutes(added) + minutes(revived) - minutes(removedLive)],
  );
  return { removed: removedLive, added: [...added, ...revived] };
}

async function auditConsultChange(client, visitId, details, actorId) {
  await client.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, details)
     VALUES ($1, 'giniflow_consult_type_changed', 'giniflow_visit', $2)`,
    [
      actorId,
      JSON.stringify({
        visitId,
        ...details,
        removed: details.removed.map((s) => s.name),
        added: details.added.map((p) => p.name),
      }),
    ],
  );
}

async function changeConsultChoiceIn(client, visitId, { choice, actorId, actorRole }) {
  const visit = await lockVisit(client, visitId);
  if (visit.online)
    throw refuse(
      400,
      "Online visits follow the consultant's own setting and cannot be changed here.",
    );
  if (visit.two_consults && choice !== "both")
    throw refuse(
      409,
      "This patient is booked with the Chief and another consultant today, so both steps stay.",
    );
  if (!visit.two_consults && (!visit.chief_step || visit.direct_consult))
    throw refuse(
      400,
      `${visit.doctor_name || "This consultant"}'s patients do not have a Chief Endocrinologist step to choose.`,
    );

  const { steps } = await getJourney(visitId, client);
  const locked = consultChoiceLock(steps, visit.current_status);
  if (locked) throw refuse(409, locked);
  const from = consultChoiceOf(steps);
  if (from === choice) return null;

  const { removed, added } = await swapConsultStops(client, visitId, visit, steps, choice);
  const statusTo = await settleStatus(client, visitId, {
    status: visit.current_status,
    choice,
    from,
    actorId,
    actorRole,
  });
  await auditConsultChange(
    client,
    visitId,
    { from, to: choice, removed, added, statusFrom: visit.current_status, statusTo },
    actorId,
  );
  return { from, to: choice };
}

export async function seeBothIn(client, visitId, consultant, { actorId = null } = {}) {
  const visit = await lockVisit(client, visitId);
  if (visit.two_consults || visit.online || !visit.chief_step || visit.direct_consult) return false;
  const { steps } = await getJourney(visitId, client);
  if (!visit.visit_type_id || consultChoiceLock(steps, visit.current_status)) return false;
  const changed = await changeConsultChoiceIn(client, visitId, {
    choice: "both",
    actorId,
    actorRole: "system",
  });
  const { rowCount } = await client.query(
    `UPDATE giniflow_visit_steps SET assigned_staff_id = $2, assigned_staff_name = $3
      WHERE visit_id = $1 AND chain_status = 'with_doctor' AND status = 'pending'
        AND assigned_staff_id IS DISTINCT FROM $2`,
    [visitId, String(consultant.id), consultant.name],
  );
  return Boolean(changed) || rowCount > 0;
}

const CHIEF_WAITS = ["vitals_done", "sd_pending"];

const choiceForConsultant = async (client, visitId, visit, from) => {
  if (visit.two_consults) return "both";
  if (!visit.chief_step || visit.direct_consult) return "consultant";
  if (from === "both" || from === "chief") return from;
  if (visit.online) return "chief";
  return chiefConsultChoice(await bookedWithOtherDoctors(client, visitId));
};

export async function keepBothConsultStops(client, visitId, { actorId = null } = {}) {
  const visit = await lockVisit(client, visitId);
  if (!visit.two_consults || !visit.visit_type_id) return false;
  const { steps } = await getJourney(visitId, client);
  const from = consultChoiceOf(steps);
  if (!from || from === "both") {
    await keepChiefOffConsultantStop(client, visitId);
    return false;
  }
  const { removed, added } = await swapConsultStops(client, visitId, visit, steps, "both");
  if (!added.length) return false;
  await auditConsultChange(
    client,
    visitId,
    { from, to: "both", reason: "booked_with_two_consultants", removed, added },
    actorId,
  );
  return true;
}

export async function routeToConsultantIn(client, visitId, { actorId = null } = {}) {
  const visit = await lockVisit(client, visitId);
  const { steps } = await getJourney(visitId, client);
  if (!steps.length) return null;
  const open =
    isChainStatus(visit.current_status) &&
    chainIndex(visit.current_status) <= chainIndex("ready_for_doctor");
  if (!open) return null;
  const from = consultChoiceOf(steps);
  const choice = await choiceForConsultant(client, visitId, visit, from);
  const hasDoctorStop = steps.some(
    (s) => s.status !== "skipped" && isConsultStop(s) && s.chainStatus === "with_doctor",
  );
  if (from === choice && (choice === "chief" || hasDoctorStop)) {
    if (visit.assigned_doctor_id)
      await client.query(
        `UPDATE giniflow_visit_steps SET assigned_staff_id = $2, assigned_staff_name = $3
          WHERE visit_id = $1 AND chain_status = 'with_doctor' AND status = 'pending'`,
        [visitId, String(visit.assigned_doctor_id), visit.doctor_name],
      );
    await keepChiefOffConsultantStop(client, visitId);
    return null;
  }

  const { removed, added } = await swapConsultStops(client, visitId, visit, steps, choice);
  const statusTo =
    choice === "consultant" && CHIEF_WAITS.includes(visit.current_status)
      ? await skipToConsultantQueue(client, visitId, visit.current_status)
      : await settleStatus(client, visitId, {
          status: visit.current_status,
          choice,
          from,
          actorId,
          actorRole: "system",
        });
  await auditConsultChange(
    client,
    visitId,
    {
      from,
      to: choice,
      reason: "consultant_changed",
      removed,
      added,
      statusFrom: visit.current_status,
      statusTo,
    },
    actorId,
  );
  return { from, to: choice };
}

export async function keepChiefStop(client, visitId, { actorId = null } = {}) {
  const visit = await lockVisit(client, visitId);
  if (!visit.chief_step || visit.direct_consult || !visit.visit_type_id) return null;
  const { steps } = await getJourney(visitId, client);
  if (consultChoiceOf(steps) !== "consultant") return null;
  if (consultChoiceLock(steps, visit.current_status)) return null;
  const hasChiefStop = (await defaultPlan(visit.visit_type_id, client)).some(
    (p) => p.included && p.chainStatus === "with_sd" && keepsForChoice(p, "chief"),
  );
  return hasChiefStop ? routeToConsultantIn(client, visitId, { actorId }) : null;
}

async function skipToConsultantQueue(client, visitId, fromStatus) {
  await client.query("SAVEPOINT straight_to_consultant");
  try {
    await advanceStatus(client, {
      visitId,
      toStatus: "ready_for_doctor",
      actorRole: "system",
      allowSkip: true,
      meta: { reason: "consultant_has_no_chief_step", after: fromStatus },
    });
    await client.query("RELEASE SAVEPOINT straight_to_consultant");
    return "ready_for_doctor";
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT straight_to_consultant");
    return fromStatus;
  }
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
