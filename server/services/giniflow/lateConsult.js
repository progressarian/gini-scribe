import { finishConsultIn } from "./consultFinish.js";
import { keepBothConsultStops } from "./consultChoice.js";
import { signedChartItems } from "./consultEdit.js";
import { saveConsultMedicines, startFromBefore } from "./consultMedicines.js";
import { IST_TODAY } from "./istDay.js";
import {
  SIDE_STATUSES,
  adoptAllDrafts,
  consultPair,
  consultsOf,
  consultsReady,
  openConsults,
  otherSide,
  twoConsultSql,
} from "./visitConsults.js";
import { CHAIN, TERMINAL_STATUSES } from "../../../shared/giniflowStatus.js";

const AFTER_DOCTOR = CHAIN.slice(CHAIN.indexOf("doctor_done"));
const RETURNS_FROM = AFTER_DOCTOR.filter((status) => status !== "with_rx");
const SEEN_IN_HEALTHRAY = ["seen", "completed"];
const ARRIVED = ["checkedin", "in_visit"];

async function lateBookedVisits(db, day) {
  const { rows } = await db.query(
    `SELECT v.id FROM giniflow_visits v
      WHERE v.visit_date = $1::date AND v.visit_date = ${IST_TODAY}
        AND v.current_status = ANY($2::text[])
        AND v.merged_into_visit_id IS NULL AND v.editing_by IS NULL
        AND (SELECT count(*) FROM giniflow_visit_consults c WHERE c.visit_id = v.id) < 2
        AND ${twoConsultSql("v")}`,
    [day, RETURNS_FROM],
  );
  return rows.map((r) => r.id);
}

async function lockFinished(client, visitId) {
  const { rows } = await client.query(
    `SELECT v.patient_id, v.visit_date::text AS visit_date, v.current_status, v.editing_by,
            done.actor_id, done.consultation_id,
            (SELECT c.con_doctor_id FROM consultations c WHERE c.id = done.consultation_id)
              AS doctor_id
       FROM giniflow_visits v
       LEFT JOIN LATERAL (
         SELECT e.actor_id, (e.meta->>'consultation_id')::int AS consultation_id
           FROM giniflow_visit_events e
          WHERE e.visit_id = v.id AND e.meta->>'source' = 'consult_finalize'
            AND e.meta ? 'consultation_id'
          ORDER BY e.occurred_at DESC LIMIT 1) done ON TRUE
      WHERE v.id = $1 FOR UPDATE OF v`,
    [visitId],
  );
  const visit = rows[0];
  return visit && visit.editing_by == null && RETURNS_FROM.includes(visit.current_status)
    ? visit
    : null;
}

const ROOM_OF = { chief: "with_sd", sd: "with_doctor" };

async function beenInRoom(client, visitId, side) {
  const { rows } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM giniflow_visit_events
                     WHERE visit_id = $1 AND status = $2) AS been`,
    [visitId, ROOM_OF[side]],
  );
  return rows[0].been;
}

async function finishedSide(client, visitId, visit, pair) {
  const { rows } = await client.query(
    `SELECT id, status FROM appointments WHERE id = ANY($1::int[])`,
    [[pair.chief_appointment_id, pair.sd_appointment_id]],
  );
  const booking = (side) => rows.find((r) => r.id === pair[`${side}_appointment_id`])?.status;
  const finished = ["chief", "sd"].find((side) =>
    visit.consultation_id
      ? pair[`${side}_id`] === visit.doctor_id
      : SEEN_IN_HEALTHRAY.includes(booking(side)),
  );
  if (!finished) return null;
  const other = otherSide(finished);
  const waiting = pair[`${other}_appointment_id`]
    ? ARRIVED.includes(booking(other))
    : !(await beenInRoom(client, visitId, other));
  return waiting ? finished : null;
}

async function reopenStops(client, visitId, side, leftAlready) {
  await keepBothConsultStops(client, visitId);
  await client.query(
    `UPDATE giniflow_visit_steps
        SET status = 'pending', started_at = NULL, completed_at = NULL
      WHERE visit_id = $1
        AND ((chain_status = ANY($2::text[]) AND status <> 'pending')
          OR (chain_status = ANY($3::text[]) AND status = ANY($4::text[])))`,
    [
      visitId,
      SIDE_STATUSES[side],
      AFTER_DOCTOR,
      leftAlready ? ["done", "in_progress", "skipped"] : ["done", "in_progress"],
    ],
  );
  await client.query(`UPDATE giniflow_visits SET card_sent_at = NULL WHERE id = $1`, [visitId]);
}

async function bringBack(client, visitId) {
  const visit = await lockFinished(client, visitId);
  const pair = visit && (await consultPair(client, visitId));
  const side = pair && (await finishedSide(client, visitId, visit, pair));
  if (!side) return false;

  await openConsults(client, visitId, pair);
  const consult = (await consultsOf(client, visitId))[side];
  if (consult.status !== "done") {
    await startFromBefore(client, visitId, visit);
    await adoptAllDrafts(client, consult);
    await saveConsultMedicines(client, {
      visitId,
      consultId: consult.id,
      items: await signedChartItems(client, visit.patient_id, visit.consultation_id),
    });
  }
  await reopenStops(
    client,
    visitId,
    otherSide(side),
    TERMINAL_STATUSES.includes(visit.current_status),
  );
  await finishConsultIn(client, {
    visitId,
    side,
    source: visit.consultation_id ? "scribe" : "healthray",
    actorId: visit.actor_id,
    consultationId: visit.consultation_id,
    bringBack: true,
  });
  return true;
}

export async function bringBackForSecondDoctor(client, day) {
  if (!(await consultsReady(client))) return 0;
  let returned = 0;
  for (const visitId of await lateBookedVisits(client, day)) {
    try {
      await client.query("BEGIN");
      if (await bringBack(client, visitId)) returned++;
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      console.error(`giniflow late second doctor ${visitId}: ${e.message}`);
    }
  }
  return returned;
}
