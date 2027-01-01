import pool from "../../config/db.js";
import { inTransaction } from "../billing/transaction.js";
import { consultChoiceOf } from "../../../shared/directConsult.js";
import { chainIndex, isChainStatus, isTerminalStatus } from "../../../shared/giniflowStatus.js";
import { isTestStep, replanJourney, stepIsFinished } from "../../../shared/journeyOrder.js";
import { isLabOnlyDoctor } from "../../../shared/labOnly.js";
import { machineFor } from "../../../shared/machineStages.js";
import {
  ABANDONED,
  FOR_LAB_ONLY_SQL,
  HR_LAB_EVIDENCE_SQL,
  PLAN_STOP,
  VISIT_DIRECT_CONSULT_SQL,
  getJourney,
  hasLiveOrder,
  insertSteps,
  keepChiefOffConsultantStop,
  notAllowed,
  orderAddedTest,
  placeTestsBeforeDoctors,
  planForType,
  planSkips,
  syncLabStepsFromLab,
} from "./journey.js";
import { matchBookingToVisitType } from "./bookingVisitType.js";
import { getMachines } from "./machineCatalog.js";
import { advanceStatus } from "./statusEngine.js";
import { syncConsultsSafely, twoConsultSql } from "./visitConsults.js";

const LAB_PIPELINE = ["lab_processing_2", "report_upload"];
const DOCTOR_STOPS = ["with_sd", "with_doctor"];
const BEFORE_VITALS = ["checked_in", "vitals_pending"];
const WAITING_FOR = {
  vitals_done: "with_sd",
  sd_pending: "with_sd",
  ready_for_doctor: "with_doctor",
  doctor_done: "with_rx",
  rx_pending: "with_rx",
  pharmacy_pending: "dispensed",
};

const hasStop = (steps, chainStatus) =>
  steps.some((s) => s.chainStatus === chainStatus && s.status !== "skipped");

async function lockVisit(client, visitId) {
  const { rows } = await client.query(
    `SELECT v.id, v.current_status, v.patient_id, v.visit_date, v.visit_type_id, v.echo_referral,
            v.assigned_doctor_id, d.name AS doctor_full_name,
            COALESCE(d.short_name, d.name) AS doctor_name,
            ${VISIT_DIRECT_CONSULT_SQL} AS direct_consult,
            ${twoConsultSql("v")} AS two_consults
       FROM giniflow_visits v
       LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
      WHERE v.id = $1 FOR UPDATE OF v`,
    [visitId],
  );
  const visit = rows[0];
  if (!visit) throw notAllowed(404, "Visit not found");
  if (isTerminalStatus(visit.current_status) || ABANDONED.includes(visit.current_status))
    throw notAllowed(409, "This visit has ended — its journey can no longer be changed");
  return visit;
}

async function hasTestsToPay(client, visitId) {
  const { rows } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM giniflow_lab_orders o
                     WHERE o.visit_id = v.id AND o.urgency = 'today'
                       AND o.sample_status <> 'cancelled') AS ordered,
            ${HR_LAB_EVIDENCE_SQL}
       FROM giniflow_visits v JOIN patients p ON p.id = v.patient_id
      WHERE v.id = $1`,
    [visitId],
  );
  return !!rows[0]?.ordered || rows[0]?.hr_cases > 0;
}

async function testHolding(client, visitId, step, machines) {
  const { catalogId } = step;
  if (!catalogId) return null;
  if (catalogId === "lab_billing")
    return (await hasTestsToPay(client, visitId))
      ? `${step.name} has tests waiting on it — cancel the tests before removing this step`
      : null;
  const machine = machineFor(machines, catalogId);
  if (!machine && catalogId !== "blood_sample" && !LAB_PIPELINE.includes(catalogId)) return null;
  return (await hasLiveOrder(client, visitId, machine))
    ? `${step.name} has a test order — cancel the order before removing this step`
    : null;
}

function assertStillExpected(visit, dropped, left) {
  const waitingFor = WAITING_FOR[visit.current_status];
  const stop = dropped.find((s) => s.chainStatus === waitingFor && s.status !== "skipped");
  if (!stop || hasStop(left, waitingFor)) return;
  if (waitingFor === "with_sd" && hasStop(left, "with_doctor")) return;
  throw notAllowed(409, `The patient is waiting for ${stop.name} now, so it can't be removed`);
}

async function nextQueue(client, visitId, status) {
  const beforeVitals = BEFORE_VITALS.includes(status);
  if (!beforeVitals && !["vitals_done", "sd_pending"].includes(status)) return null;
  if (beforeVitals && !(await planSkips(client, visitId, PLAN_STOP.vitals))) return null;
  if (!(await planSkips(client, visitId, PLAN_STOP.chief)))
    return beforeVitals ? "sd_pending" : null;
  return (await planSkips(client, visitId, PLAN_STOP.doctor)) ? null : "ready_for_doctor";
}

async function moveOn(client, visitId, status) {
  const toStatus = await nextQueue(client, visitId, status);
  if (!toStatus) return;
  await client.query("SAVEPOINT move_on");
  try {
    await advanceStatus(client, {
      visitId,
      toStatus,
      actorRole: "system",
      allowSkip: true,
      meta: { reason: "journey_edited", after: status },
    });
    await client.query("RELEASE SAVEPOINT move_on");
  } catch (e) {
    await client.query("ROLLBACK TO SAVEPOINT move_on");
    if (e.code) throw e;
  }
}

const savePlannedTotal = (client, visitId) =>
  client.query(
    `UPDATE giniflow_visits
        SET planned_total_min = (SELECT COALESCE(sum(planned_duration_min), 0)::int
                                   FROM giniflow_visit_steps WHERE visit_id = $1),
            updated_at = NOW()
      WHERE id = $1`,
    [visitId],
  );

const audit = (client, action, actorId, details) =>
  client.query(
    `INSERT INTO audit_log (doctor_id, action, entity_type, details)
     VALUES ($1, $2, 'giniflow_visit', $3)`,
    [actorId, action, JSON.stringify(details)],
  );

const deleteSteps = (client, steps) =>
  client.query(`DELETE FROM giniflow_visit_steps WHERE id = ANY($1::uuid[])`, [
    steps.map((s) => s.stepId),
  ]);

export async function removeStep(stepId, { actorId = null } = {}, db = pool) {
  const visitId = await inTransaction(async (client) => {
    const { rows } = await client.query(`SELECT visit_id FROM giniflow_visit_steps WHERE id = $1`, [
      stepId,
    ]);
    if (!rows.length) throw notAllowed(404, "Step not found");
    const visit = await lockVisit(client, rows[0].visit_id);
    const { steps } = await getJourney(visit.id, client);
    const step = steps.find((s) => s.stepId === stepId);
    if (!step) throw notAllowed(404, "Step not found");
    if (stepIsFinished(step))
      throw notAllowed(
        409,
        `${step.name} is already ${step.status === "done" ? "done" : "in progress"}, so it can't be removed`,
      );
    const left = steps.filter((s) => s !== step);
    if (!left.some((s) => !(s.source === "auto" && s.catalogId === "lab_billing")))
      throw notAllowed(409, "A journey needs at least one step — add another before removing this");
    const held = await testHolding(client, visit.id, step, await getMachines(client));
    if (held) throw notAllowed(409, held);
    if (visit.two_consults && DOCTOR_STOPS.includes(step.chainStatus) && step.status !== "skipped")
      throw notAllowed(
        409,
        "This patient is booked with the Chief and another consultant today, so both steps stay.",
      );
    assertStillExpected(visit, [step], left);

    await deleteSteps(client, [step]);
    await savePlannedTotal(client, visit.id);
    await moveOn(client, visit.id, visit.current_status);
    await audit(client, "giniflow_journey_step_removed", actorId, {
      visitId: visit.id,
      step: step.name,
      catalogId: step.catalogId,
    });
    return visit.id;
  }, db);
  await syncConsultsSafely({ visitId }, db);
  return getJourney(visitId, db);
}

async function visitTypeFor(client, visitTypeId) {
  const { rows } = await client.query(
    `SELECT t.id, t.label, COALESCE(t.for_online, FALSE) AS online, ${FOR_LAB_ONLY_SQL("t")} AS lab_only
       FROM flow_visit_types t WHERE t.id = $1 AND COALESCE(t.is_active, TRUE)`,
    [visitTypeId],
  );
  if (!rows.length) throw notAllowed(400, "Choose a visit type from the list.");
  if (rows[0].lab_only) throw notAllowed(400, "Use Lab only to change this visit to lab only.");
  return rows[0];
}

const choiceToKeep = (visit, type, steps) => {
  if (visit.two_consults) return "both";
  const current = consultChoiceOf(steps);
  return type.online || current === "consultant" ? null : current;
};

async function writePlan(client, visitId, next) {
  const added = next.filter((s) => !s.stepId);
  const reopened = next.filter((s) => s.stepId && s.status === "skipped" && s.reopen);
  if (reopened.length)
    await client.query(
      `UPDATE giniflow_visit_steps SET status = 'pending', started_at = NULL, completed_at = NULL
        WHERE id = ANY($1::uuid[])`,
      [reopened.map((s) => s.stepId)],
    );
  await insertSteps(client, visitId, added);
  const { rows } = await client.query(
    `SELECT id, step_catalog_id FROM giniflow_visit_steps WHERE visit_id = $1`,
    [visitId],
  );
  const idOf = (s) => s.stepId ?? rows.find((r) => r.step_catalog_id === s.catalogId).id;
  await client.query(`SET CONSTRAINTS giniflow_visit_steps_order DEFERRED`);
  await client.query(
    `UPDATE giniflow_visit_steps s SET step_order = o.n
       FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, n)
      WHERE s.id = o.id AND s.visit_id = $1`,
    [visitId, next.map(idOf)],
  );
  return added;
}

const startCurrentStop = (client, visitId, status) =>
  client.query(
    `UPDATE giniflow_visit_steps
        SET status = 'in_progress', started_at = COALESCE(started_at, NOW())
      WHERE id = (SELECT id FROM giniflow_visit_steps
                   WHERE visit_id = $1 AND chain_status = $2 AND status = 'pending'
                   ORDER BY step_order LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM giniflow_visit_steps
                         WHERE visit_id = $1 AND chain_status = $2
                           AND status IN ('in_progress', 'done'))`,
    [visitId, status],
  );

export async function changeVisitType(
  visitId,
  { visitTypeId, actorId = null, actorRole = "reception" },
  db = pool,
) {
  await inTransaction(async (client) => {
    const visit = await lockVisit(client, visitId);
    const status = visit.current_status;
    if (!isChainStatus(status) || chainIndex(status) < chainIndex("checked_in"))
      throw notAllowed(
        409,
        "The visit type can be changed only while the patient is checked in and on the floor.",
      );
    const type = await visitTypeFor(client, visitTypeId);
    const { steps } = await getJourney(visitId, client);
    const { plan, machines } = await planForType(client, visit, type.id, {
      keepChoice: choiceToKeep(visit, type, steps),
    });
    if (!plan.length)
      throw notAllowed(409, `${type.label} has no steps. Add them in Settings first.`);
    if (
      plan.some((s) => DOCTOR_STOPS.includes(s.chainStatus)) &&
      (!visit.assigned_doctor_id || isLabOnlyDoctor(visit.doctor_full_name))
    )
      throw notAllowed(
        409,
        "No consultant is chosen for this visit. Choose the consultant on the Bill tab first.",
      );

    const passed = (s) => s.chainStatus && chainIndex(s.chainStatus) < chainIndex(status);
    const existing = (p) => steps.find((s) => s.catalogId === p.catalogId);
    const wanted = plan.filter((p) => {
      const row = existing(p);
      return (row && row.status !== "skipped") || !passed(p);
    });
    const held = new Set();
    for (const step of steps)
      if (
        isTestStep(step.catalogId, !!machineFor(machines, step.catalogId)) ||
        LAB_PIPELINE.includes(step.catalogId)
      )
        if (await testHolding(client, visitId, step, machines)) held.add(step);
    const keeps = (s) =>
      s.source !== "template" || held.has(s) || (s.status === "skipped" && passed(s));
    const next = replanJourney(steps, wanted, keeps).map((s) =>
      s.stepId
        ? { ...s, reopen: wanted.some((p) => p.catalogId === s.catalogId) }
        : s.chainStatus === "with_doctor"
          ? { ...s, staffId: String(visit.assigned_doctor_id), staffName: visit.doctor_name }
          : s,
    );
    const dropped = steps.filter((s) => !next.some((n) => n.stepId === s.stepId));
    assertStillExpected(visit, dropped, next);

    if (dropped.length) await deleteSteps(client, dropped);
    const added = await writePlan(client, visitId, next);
    await client.query(`UPDATE giniflow_visits SET visit_type_id = $2 WHERE id = $1`, [
      visitId,
      type.id,
    ]);
    await matchBookingToVisitType(client, visitId, type.id, { actorId });
    await keepChiefOffConsultantStop(client, visitId);
    for (const step of added)
      if (step.catalogId && machineFor(machines, step.catalogId))
        await orderAddedTest(client, visitId, step, { actorId, actorRole });
    await placeTestsBeforeDoctors(client, visitId);
    await startCurrentStop(client, visitId, status);
    await syncLabStepsFromLab(client, visitId);
    await savePlannedTotal(client, visitId);
    await moveOn(client, visitId, status);
    await audit(client, "giniflow_visit_type_changed", actorId, {
      visitId,
      from: visit.visit_type_id,
      to: type.id,
      removed: dropped.map((s) => s.name),
      added: added.map((s) => s.name),
    });
  }, db);
  await syncConsultsSafely({ visitId }, db);
  return getJourney(visitId, db);
}
