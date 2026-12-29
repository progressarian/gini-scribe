import pool from "../../config/db.js";
import { consultsOf } from "./visitConsults.js";
import { announceFollowUp, followLatestPlanSafely } from "./ghmFollowUp.js";
import { consultKey, consultKeyToWrite, visitForAppointment } from "./consultScope.js";
import { assertOnlineRoom, withFollowUpRoom } from "./followUpLoad.js";
import { skipOffDaysForVisit } from "../slots/profileRules.js";
import { savePrescriptionForVisit, buildVisitPayloadFromDb } from "../prescriptionAutoSave.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

export const ONLINE_CONSULT_SQL = (alias) =>
  `${alias}.online_consult_date::text AS online_consult_date, ${alias}.online_consult_note`;

export const ONLINE_CONSULT_COL = (appointment) => `(
  SELECT jsonb_build_object('date', cp.online_consult_date::text, 'note', cp.online_consult_note)
    FROM giniflow_visits gv
    LEFT JOIN giniflow_care_plans cp ON cp.visit_id = gv.id
   WHERE gv.appointment_id = ${appointment}.id
   ORDER BY gv.visit_date DESC, gv.created_at DESC, cp.online_consult_date NULLS LAST
   LIMIT 1)`;

export const GIVEN_LAB_DATE_COL = (appointment) => `(
  SELECT plan.lab_date
    FROM (
      SELECT gv.visit_date,
             COALESCE(cp.lab_at_gini, (s.value->>'labAtGini')::boolean) AS lab_at_gini,
             COALESCE(cp.lab_test_date::text, NULLIF(s.value->>'labTestDate', '')) AS lab_date
        FROM giniflow_visits gv
        LEFT JOIN giniflow_care_plans cp ON cp.visit_id = gv.id
        LEFT JOIN LATERAL (
          SELECT ps.value FROM giniflow_plan_suggestions ps
           WHERE ps.visit_id = gv.id AND ps.field = 'next_visit' AND ps.status = 'proposed'
           ORDER BY ps.updated_at DESC LIMIT 1
        ) s ON TRUE
       WHERE gv.patient_id = ${appointment}.patient_id
         AND gv.visit_date <= ${appointment}.appointment_date
    ) plan
   WHERE plan.lab_at_gini IS TRUE
     AND plan.lab_date IS NOT NULL
     AND (plan.visit_date = ${appointment}.appointment_date
          OR plan.lab_date >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text)
   ORDER BY plan.visit_date DESC, plan.lab_date
   LIMIT 1)`;

export function onlineConsultOf({ onlineConsultDate, onlineConsultNote } = {}) {
  if (onlineConsultDate === undefined) return null;
  const date = onlineConsultDate || null;
  const note = date ? String(onlineConsultNote || "").trim() || null : null;
  return { date, note };
}

export const onlineConsultView = (row) => ({
  date: row?.online_consult_date || "",
  note: row?.online_consult_note || "",
});

export async function assertOnlineConsultRoom(db, visitId, date) {
  if (!date) return;
  const key = await consultKey(db, visitId);
  const { rows } = await db.query(
    `SELECT v.patient_id, cp.online_consult_date::text AS saved
       FROM giniflow_visits v
       LEFT JOIN giniflow_care_plans cp ON cp.visit_id = v.id${key.only("cp")}
      WHERE v.id = $1`,
    [visitId],
  );
  if (rows[0]?.saved === date) return;
  await assertOnlineRoom(db, { date, patientId: rows[0]?.patient_id ?? null });
}

export async function writeVisitDates(client, visitId, body = {}, actorId = null) {
  const nextSent = body.nextVisitDate !== undefined;
  const labSent = body.labAtGini !== undefined;
  const online = onlineConsultOf(body);
  const nextDate = nextSent
    ? (await skipOffDaysForVisit(body.nextVisitDate || null, visitId, client)) || null
    : null;
  if (nextSent) await withFollowUpRoom(client, { visitId, date: nextDate }, () => null);
  if (online) await assertOnlineConsultRoom(client, visitId, online.date);
  const key = await consultKeyToWrite(client, visitId);
  const { rows } = await client.query(
    `INSERT INTO giniflow_care_plans
       (visit_id${key.column}, next_visit_date, next_visit_interval, authored_by, lab_at_gini, lab_test_date,
        online_consult_date, online_consult_note)
     VALUES ($1${key.value}, $2, $3, $4, $5::boolean, $6::date, $8::date, $9)
     ON CONFLICT (visit_id${key.column}) DO UPDATE
        SET next_visit_date = CASE WHEN $10::boolean THEN EXCLUDED.next_visit_date
                                   ELSE giniflow_care_plans.next_visit_date END,
            next_visit_interval = CASE WHEN $10::boolean THEN EXCLUDED.next_visit_interval
                                       ELSE giniflow_care_plans.next_visit_interval END,
            lab_at_gini = CASE WHEN $7::boolean THEN EXCLUDED.lab_at_gini
                               ELSE giniflow_care_plans.lab_at_gini END,
            lab_test_date = CASE WHEN $7::boolean THEN EXCLUDED.lab_test_date
                                 ELSE giniflow_care_plans.lab_test_date END,
            online_consult_date = CASE WHEN $11::boolean THEN EXCLUDED.online_consult_date
                                       ELSE giniflow_care_plans.online_consult_date END,
            online_consult_note = CASE WHEN $11::boolean THEN EXCLUDED.online_consult_note
                                       ELSE giniflow_care_plans.online_consult_note END,
            authored_by = COALESCE(EXCLUDED.authored_by, giniflow_care_plans.authored_by),
            updated_at = NOW()
     RETURNING next_visit_date::text AS next_visit_date, next_visit_interval, lab_at_gini,
               lab_test_date::text AS lab_test_date, ${ONLINE_CONSULT_SQL("giniflow_care_plans")}`,
    [
      visitId,
      nextDate,
      nextDate ? body.nextVisitInterval || null : null,
      actorId,
      labSent ? body.labAtGini : null,
      body.labAtGini === true ? body.labTestDate || null : null,
      labSent,
      online?.date ?? null,
      online?.note ?? null,
      nextSent,
      !!online,
    ],
  );
  return rows[0];
}

async function finalizedVisit(db, visitId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(visitId || ""))) throw fail(404, "Visit not found");
  const { rows } = await db.query(
    `SELECT v.patient_id, v.appointment_id, v.visit_date::text AS visit_date,
            (SELECT (e.meta->>'consultation_id')::int FROM giniflow_visit_events e
              WHERE e.visit_id = v.id AND e.meta ? 'consultation_id'
              ORDER BY e.occurred_at DESC LIMIT 1) AS consultation_id
       FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  if (!rows.length) throw fail(404, "Visit not found");
  const key = await consultKeyToWrite(db, visitId);
  const consult = (await consultsOf(db, visitId))?.[key.side];
  if (!consult) return rows[0];
  return {
    ...rows[0],
    appointment_id: consult.appointment_id ?? rows[0].appointment_id,
    consultation_id: consult.consultation_id,
  };
}

function reissuePrescription(visitId, visit) {
  if (!visit.consultation_id) return;
  buildVisitPayloadFromDb(visit.patient_id, { appointmentId: visit.appointment_id, visitId })
    .then((payload) =>
      payload
        ? savePrescriptionForVisit(visit.patient_id, payload, {
            appointmentId: visit.appointment_id,
            visitId,
            consultationId: visit.consultation_id,
            source: "visit",
            editedVisitDate: visit.visit_date,
          })
        : null,
    )
    .catch((e) => console.warn("[giniflow visit dates] Rx re-issue failed:", e?.message));
}

export async function saveVisitDates(visitId, body, { actorId = null } = {}, db = pool) {
  const visit = await finalizedVisit(db, visitId);
  const client = await db.connect();
  let saved;
  let followed = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT 1 FROM giniflow_visits WHERE id = $1 FOR UPDATE`, [visitId]);
    saved = await writeVisitDates(client, visitId, body, actorId);
    if (body.nextVisitDate !== undefined) followed = await followLatestPlanSafely(client, visitId);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await announceFollowUp(followed);
  reissuePrescription(visitId, visit);
  return {
    nextVisitDate: saved.next_visit_date || null,
    nextVisitInterval: saved.next_visit_interval || null,
    labAtGini: saved.lab_at_gini ?? null,
    labTestDate: saved.lab_test_date || null,
    onlineConsult: onlineConsultView(saved),
  };
}

export const visitOfAppointment = (appointmentId, db = pool) =>
  visitForAppointment(db, appointmentId);
