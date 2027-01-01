import pool from "../../config/db.js";
import { chainIndex, consultStarted, isChainStatus } from "../../../shared/giniflowStatus.js";
import { consultSide, sqlKey } from "../../../shared/directConsult.js";
import { isLabOnlyDoctor, LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { logFieldChanges } from "../appointmentHistory.js";
import { IST_TODAY } from "./istDay.js";
import { advanceStatus, isLabOnlyVisit } from "./statusEngine.js";
import { keepChiefStop, routeToConsultantIn } from "./consultChoice.js";
import { consultPair, consultsOf, syncConsultsSafely, twoConsultSql } from "./visitConsults.js";
import { consultantChangedIn, consultFeeDifference } from "../billing/consultantChange.js";
import { httpError, inTransaction } from "../billing/transaction.js";

const VISIT_SQL = `
  SELECT v.id, v.patient_id, v.current_status, v.assigned_doctor_id, v.appointment_id,
         a.doctor_name AS appointment_doctor_name,
         COALESCE(a.doctor_id,
                  (SELECT d.id FROM doctors d
                    WHERE lower(btrim(d.name)) = lower(btrim(a.doctor_name))
                    ORDER BY d.is_active IS NOT FALSE DESC, d.id LIMIT 1)) AS appointment_doctor_id,
         COALESCE(cur.short_name, cur.name) AS current_name
    FROM giniflow_visits v
    LEFT JOIN appointments a ON a.id = v.appointment_id
    LEFT JOIN doctors cur ON cur.id = v.assigned_doctor_id
   WHERE v.id = $1
   FOR NO KEY UPDATE OF v`;

async function consultantFor(client, doctorId) {
  const { rows } = await client.query(
    `SELECT id, name, COALESCE(short_name, name) AS short_name, is_active, chief_step
       FROM doctors WHERE id = $1`,
    [doctorId],
  );
  if (!rows.length) throw httpError(400, "That consultant doesn't exist");
  if (rows[0].is_active === false) {
    throw httpError(409, `${rows[0].short_name} was removed, so patients can't be moved to them`);
  }
  return rows[0];
}

export async function actorFor(client, ctx) {
  if (!ctx?.actorId) return {};
  const { rows } = await client.query(
    `SELECT COALESCE(short_name, name) AS name FROM doctors WHERE id = $1`,
    [ctx.actorId],
  );
  return { id: ctx.actorId, name: rows[0]?.name ?? null };
}

const WAITING_FOR_CHIEF = ["vitals_done", "sd_pending"];

async function skipChiefStepsIn(client, visit) {
  if (
    isChainStatus(visit.current_status) &&
    chainIndex(visit.current_status) >= chainIndex("with_sd")
  )
    return;
  const { rows } = await client.query(
    `SELECT id, step_catalog_id, assigned_role FROM giniflow_visit_steps
      WHERE visit_id = $1 AND status = 'pending'`,
    [visit.id],
  );
  const chief = rows
    .filter(
      (row) => consultSide({ catalogId: row.step_catalog_id, role: row.assigned_role }) === "chief",
    )
    .map((row) => row.id);
  if (chief.length)
    await client.query(`UPDATE giniflow_visit_steps SET status = 'skipped' WHERE id = ANY($1)`, [
      chief,
    ]);
  if (!WAITING_FOR_CHIEF.includes(visit.current_status)) return;
  await client.query("SAVEPOINT straight_to_consultant");
  try {
    await advanceStatus(client, {
      visitId: visit.id,
      toStatus: "ready_for_doctor",
      actorRole: "system",
      allowSkip: true,
      meta: { reason: "consultant_has_no_chief_step", after: visit.current_status },
    });
    await client.query("RELEASE SAVEPOINT straight_to_consultant");
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT straight_to_consultant");
  }
}

async function reassignInPair(client, visit, pair, to, ctx) {
  const inPair = [pair.chief_id, pair.sd_id].includes(to.id);
  if (!inPair) {
    if (!pair.sd_appointment_id)
      throw httpError(
        409,
        `${pair.sd_name}'s consultation is already paid today — change the consultant on that bill instead`,
      );
    await refuseFinished(client, visit.id, pair.sd_appointment_id);
    if (to.chief_step)
      throw httpError(409, `This patient is already booked with ${pair.chief_name} today`);
    if (await bookedToday(client, visit.id, to.id))
      throw httpError(409, `This patient is already booked with ${to.short_name} today`);
    await moveAppointmentIn(client, pair.sd_appointment_id, to.id, ctx);
  }
  if (inPair || visit.assigned_doctor_id === pair.sd_id) {
    await client.query(
      `UPDATE giniflow_visits SET assigned_doctor_id = $2, updated_at = NOW() WHERE id = $1`,
      [visit.id, to.id],
    );
  }
  await routeToConsultantIn(client, visit.id, { actorId: ctx?.actorId ?? null });
}

async function refuseFinished(client, visitId, appointmentId) {
  const consults = await consultsOf(client, visitId);
  const done = Object.values(consults ?? {}).find(
    (c) => c.appointment_id === appointmentId && c.status === "done",
  );
  if (done) throw httpError(409, `${done.doctor_name} has already finished with this patient`);
}

async function bookedToday(client, visitId, doctorId) {
  const { rows } = await client.query(
    `SELECT EXISTS (
       SELECT 1 FROM giniflow_visits v
         JOIN appointments a ON a.patient_id = v.patient_id AND a.appointment_date = v.visit_date
          AND a.status NOT IN ('cancelled', 'no_show')
         JOIN doctors d ON d.id = $2 AND ${sqlKey("d.name")} = ${sqlKey("a.doctor_name")}
        WHERE v.id = $1) AS booked`,
    [visitId, doctorId],
  );
  return rows[0].booked;
}

export async function reassignConsultantIn(client, visitId, doctorId, ctx) {
  const { rows } = await client.query(VISIT_SQL, [visitId]);
  if (!rows.length) throw httpError(404, "No such visit");
  const visit = rows[0];
  const to = await consultantFor(client, doctorId);
  const fromId = visit.assigned_doctor_id ?? visit.appointment_doctor_id ?? null;
  if (fromId !== to.id && consultStarted(visit.current_status)) {
    throw httpError(
      409,
      `${visit.current_name || "The consultant"} has already started this consult, so the patient can't be moved`,
    );
  }
  const pair = await consultPair(client, visit.id);
  if (pair) {
    await reassignInPair(client, visit, pair, to, ctx);
    return { visitId: visit.id, fromDoctorId: fromId, doctorId: to.id, billing: null };
  }
  await client.query(
    `UPDATE giniflow_visits SET assigned_doctor_id = $2, updated_at = NOW() WHERE id = $1`,
    [visit.id, to.id],
  );
  if (isLabOnlyDoctor(visit.appointment_doctor_name)) {
    if (to.chief_step === false) await skipChiefStepsIn(client, visit);
    else await keepChiefStop(client, visit.id, { actorId: ctx?.actorId ?? null });
    return { visitId: visit.id, fromDoctorId: fromId, doctorId: to.id, billing: null };
  }
  if (visit.appointment_id && visit.appointment_doctor_id !== to.id) {
    await client.query(
      `UPDATE appointments
          SET doctor_id = $2, doctor_name = $3, doctor_set_manually_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [visit.appointment_id, to.id, to.name],
    );
    await logFieldChanges(
      client,
      visit.appointment_id,
      { doctor_name: visit.appointment_doctor_name },
      { doctor_name: to.name },
      { doctor_name: "Consultant" },
      await actorFor(client, ctx),
    );
  }
  await routeToConsultantIn(client, visit.id, { actorId: ctx?.actorId ?? null });
  const billing =
    fromId && fromId !== to.id && !ctx?.feesOnBill
      ? await consultantChangedIn(client, visit.id, to.id, ctx)
      : null;
  return { visitId: visit.id, fromDoctorId: fromId, doctorId: to.id, billing };
}

const CHIEF_JOURNEY_SQL = "d.chief_step AND NOT COALESCE(d.direct_consult, FALSE)";
const SEES_PATIENTS_SQL = `d.role = 'consultant' AND ${sqlKey("d.name")} <> ${sqlKey(`'${LAB_ONLY_DOCTOR}'`)}`;

async function moveVisitIn(client, visitId, doctorId, ctx, doctorSql) {
  const { rows } = await client.query(
    `SELECT v.assigned_doctor_id, v.current_status
       FROM giniflow_visits v
       JOIN doctors d ON d.id = $2 AND ${doctorSql}
      WHERE v.id = $1 AND v.visit_date >= ${IST_TODAY} AND NOT ${twoConsultSql("v")}`,
    [visitId, doctorId],
  );
  const visit = rows[0];
  if (
    !visit ||
    !isChainStatus(visit.current_status) ||
    chainIndex(visit.current_status) > chainIndex("ready_for_doctor") ||
    (await isLabOnlyVisit(client, visitId))
  )
    return false;
  if (visit.assigned_doctor_id === doctorId)
    return Boolean(await keepChiefStop(client, visitId, { actorId: ctx?.actorId ?? null }));
  await reassignConsultantIn(client, visitId, doctorId, ctx);
  return true;
}

export const moveVisitToChiefIn = (client, visitId, doctorId, ctx) =>
  moveVisitIn(client, visitId, doctorId, ctx, CHIEF_JOURNEY_SQL);

export const moveVisitToConsultantIn = (client, visitId, doctorId, ctx) =>
  moveVisitIn(client, visitId, doctorId, ctx, SEES_PATIENTS_SQL);

export async function reassignConsultant(visitId, doctorId, ctx, db = pool) {
  const moved = await inTransaction(
    (client) => reassignConsultantIn(client, visitId, doctorId, ctx),
    db,
  );
  await syncConsultsSafely({ visitId }, db);
  return moved;
}

async function movePairAppointmentIn(client, visitId, appointmentId, doctorId, ctx) {
  const { rows } = await client.query(
    `SELECT v.assigned_doctor_id, v.current_status, d.id AS booked_doctor_id
       FROM giniflow_visits v
       JOIN appointments a ON a.id = $2
       LEFT JOIN doctors d ON ${sqlKey("d.name")} = ${sqlKey("a.doctor_name")}
      WHERE v.id = $1`,
    [visitId, appointmentId],
  );
  const { assigned_doctor_id: assigned, booked_doctor_id: booked, current_status } = rows[0];
  if (consultStarted(current_status))
    throw httpError(409, "A doctor has already started seeing this patient");
  await refuseFinished(client, visitId, appointmentId);
  if (booked !== doctorId && (await bookedToday(client, visitId, doctorId)))
    throw httpError(409, "This patient already has a booking with that consultant today");
  await moveAppointmentIn(client, appointmentId, doctorId, ctx);
  if (assigned && assigned === booked)
    await client.query(
      `UPDATE giniflow_visits SET assigned_doctor_id = $2, updated_at = NOW() WHERE id = $1`,
      [visitId, doctorId],
    );
  await routeToConsultantIn(client, visitId, { actorId: ctx?.actorId ?? null });
  return { billing: null };
}

async function visitOfAppointment(db, appointmentId) {
  const { rows } = await db.query(
    `SELECT id FROM giniflow_visits WHERE appointment_id = $1 ORDER BY visit_date DESC LIMIT 1`,
    [appointmentId],
  );
  return rows[0]?.id ?? null;
}

async function moveAppointmentIn(client, appointmentId, doctorId, ctx) {
  const { rows } = await client.query(
    `SELECT id, doctor_id, doctor_name FROM appointments WHERE id = $1 FOR UPDATE`,
    [appointmentId],
  );
  if (!rows.length) throw httpError(404, "Appointment not found");
  const to = await consultantFor(client, doctorId);
  if (rows[0].doctor_id === to.id && rows[0].doctor_name === to.name) return;
  await client.query(
    `UPDATE appointments
        SET doctor_id = $2, doctor_name = $3, doctor_set_manually_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [appointmentId, to.id, to.name],
  );
  await logFieldChanges(
    client,
    appointmentId,
    { doctor_name: rows[0].doctor_name },
    { doctor_name: to.name },
    { doctor_name: "Consultant" },
    await actorFor(client, ctx),
  );
}

export async function reassignAppointment(appointmentId, doctorId, ctx, db = pool) {
  const result = await inTransaction(async (client) => {
    const visitId = await visitOfAppointment(client, appointmentId);
    const pair = visitId ? await consultPair(client, visitId) : null;
    const moved = visitId
      ? pair
        ? await movePairAppointmentIn(client, visitId, appointmentId, doctorId, ctx)
        : await reassignConsultantIn(client, visitId, doctorId, ctx)
      : (await moveAppointmentIn(client, appointmentId, doctorId, ctx), { billing: null });
    const { rows } = await client.query(`SELECT * FROM appointments WHERE id = $1`, [
      appointmentId,
    ]);
    return { appointment: rows[0], visitId, billing: moved.billing };
  }, db);
  if (result.visitId) await syncConsultsSafely({ visitId: result.visitId }, db);
  return result;
}

export async function appointmentConsultFee(appointmentId, doctorId, ctx, db = pool) {
  const visitId = await visitOfAppointment(db, appointmentId);
  if (!visitId) return { bill_state: "none", visit: false };
  if (await consultPair(db, visitId)) return { bill_state: "none", visit: true };
  return { ...(await consultFeeDifference(visitId, doctorId, ctx, db)), visit: true };
}
