import {
  FINAL_CONSULT_LINES_SQL,
  LAB_ONLY_DOCTOR,
  canAddConsultSql,
  consultBookingSql,
} from "../giniflow/labOnlyVisits.js";
import {
  beforeDoctorsFinish,
  consultPair,
  consultsReady,
  syncConsults,
} from "../giniflow/visitConsults.js";
import { IST_TODAY } from "../giniflow/istDay.js";
import { isTestStep } from "../../../shared/journeyOrder.js";
import { machineFor } from "../../../shared/machineStages.js";
import { httpError, inTransaction } from "./transaction.js";

const LAB_PIPELINE = ["lab_processing_2", "report_upload"];
const DOCTOR_STOPS = ["with_sd", "with_doctor"];
const ALREADY_SEEN = ["seen", "completed"];

const BILLED_CONSULT_SQL = `
  SELECT d.id AS doctor_id, COALESCE(d.short_name, d.name) AS doctor_name,
         i.visit_type <> 'New' AS follow_up
    FROM ${FINAL_CONSULT_LINES_SQL("$2")}
   WHERE b.id = $1
     AND ($3::text[] IS NULL OR l.id::text = ANY($3::text[]))
   ORDER BY COALESCE(d.is_chief, FALSE) DESC, l.line_no LIMIT 1`;

const LAB_VISIT_SQL = `
  SELECT v.id, v.current_status, v.patient_id, v.visit_date, v.echo_referral,
         ba.id AS booking_id, ba.status AS booking_status,
         COALESCE(ba.visit_type ~* '(tele|online|video)', FALSE) AS online,
         array(SELECT s.step_catalog_id FROM giniflow_visit_steps s
                WHERE s.visit_id = v.id AND s.step_catalog_id IS NOT NULL) AS have
    FROM giniflow_visits v
    LEFT JOIN appointments ba ON ba.id = ${consultBookingSql("v", "$2")}
   WHERE v.id = $1 AND v.visit_date = ${IST_TODAY} AND ${canAddConsultSql("v")}`;

async function planConsult(client, visit, consult, journey) {
  const { rows } = await client.query(
    `UPDATE giniflow_visits v SET assigned_doctor_id = $2, updated_at = NOW()
      WHERE v.id = $1
      RETURNING v.id`,
    [visit.id, consult.doctor_id],
  );
  const { rows: route } = await client.query(
    `SELECT ${journey.VISIT_DIRECT_CONSULT_SQL} AS direct_consult
       FROM giniflow_visits v WHERE v.id = $1`,
    [rows[0].id],
  );
  const visitTypeId = await journey.suggestVisitType(
    { isFollowUp: consult.follow_up, isWalkIn: !visit.booking_id, isOnline: visit.online },
    client,
  );
  const { plan, bill, machines } = await journey.planForType(
    client,
    { ...visit, direct_consult: route[0].direct_consult },
    visitTypeId,
  );
  const steps = plan
    .filter(
      (s) =>
        !visit.have.includes(s.catalogId) &&
        !LAB_PIPELINE.includes(s.catalogId) &&
        !isTestStep(s.catalogId, !!machineFor(machines, s.catalogId)),
    )
    .map((s) =>
      s.chainStatus === "with_doctor"
        ? { ...s, staffId: String(consult.doctor_id), staffName: consult.doctor_name }
        : s,
    );
  if (!steps.some((s) => DOCTOR_STOPS.includes(s.chainStatus)))
    throw httpError(409, `Visit type ${visitTypeId ?? "none"} has no doctor stop`);
  return { visitTypeId, steps, bill, machines };
}

export async function addBilledConsult(client, bill, ctx, { lineIds = null } = {}) {
  if (!bill.visit_id) return false;
  try {
    return await inTransaction(async (tx) => {
      const { rows: billed } = await tx.query(BILLED_CONSULT_SQL, [
        bill.id,
        LAB_ONLY_DOCTOR,
        lineIds?.map(String) ?? null,
      ]);
      if (!billed.length) return false;
      await tx.query(`SELECT id FROM giniflow_visits WHERE id = $1 FOR NO KEY UPDATE`, [
        bill.visit_id,
      ]);
      const { rows } = await tx.query(LAB_VISIT_SQL, [bill.visit_id, LAB_ONLY_DOCTOR]);
      const visit = rows[0];
      if (!visit || ALREADY_SEEN.includes(visit.booking_status)) return false;
      const journey = await import("../giniflow/journey.js");
      const plan = await planConsult(tx, visit, billed[0], journey);
      await journey.addConsultSteps(tx, visit.id, {
        ...plan,
        askedSteps: plan.steps,
        from: visit.current_status,
        appointmentId: visit.booking_id,
        actorId: ctx?.actorId ?? null,
        actorRole: ctx?.role || "reception",
        meta: { source: "consultation_billed", bill_id: bill.id },
      });
      return true;
    }, client);
  } catch (error) {
    console.error(`[billing] consultation steps for visit ${bill.visit_id}: ${error.message}`);
    return false;
  }
}

export async function showToPaidDoctors(client, bill, ctx) {
  if (!bill.visit_id) return false;
  try {
    return await inTransaction(async (tx) => {
      if (!(await consultsReady(tx)) || !(await beforeDoctorsFinish(tx, bill.visit_id)))
        return false;
      if (!(await consultPair(tx, bill.visit_id))) return false;
      const { keepBothConsultStops } = await import("../giniflow/consultChoice.js");
      const stopsAdded = await keepBothConsultStops(tx, bill.visit_id, {
        actorId: ctx?.actorId ?? null,
      });
      const { saved } = await syncConsults({ visitId: bill.visit_id }, tx);
      return stopsAdded || saved > 0;
    }, client);
  } catch (error) {
    console.error(`[billing] both doctors for visit ${bill.visit_id}: ${error.message}`);
    return false;
  }
}
