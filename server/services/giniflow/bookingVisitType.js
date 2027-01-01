import { billingVisitType } from "../../../shared/billingVisitType.js";
import { FOLLOW_UP } from "../../../shared/visitTypeName.js";
import { logFieldChanges } from "../appointmentHistory.js";
import { actorFor } from "./reassign.js";

const NEW_PATIENT = "New Patient";

export async function matchBookingToVisitType(client, visitId, visitTypeId, ctx) {
  if (!visitTypeId) return;
  const { rows } = await client.query(
    `SELECT a.id, a.visit_type, t.for_followup, COALESCE(t.for_tests, FALSE) AS for_tests
       FROM giniflow_visits v
       JOIN appointments a ON a.id = v.appointment_id
       JOIN flow_visit_types t ON t.id = $2
      WHERE v.id = $1 AND t.for_followup IS NOT NULL
        AND NOT COALESCE(t.for_online, FALSE) AND NOT COALESCE(t.for_lab_only, FALSE)
      FOR UPDATE OF a`,
    [visitId, visitTypeId],
  );
  const booking = rows[0];
  if (!booking) return;
  const booked = billingVisitType(booking.visit_type);
  const visitType = booking.for_followup ? FOLLOW_UP : NEW_PATIENT;
  const testsOnly = booked === null && booking.for_tests;
  if (testsOnly || booked === billingVisitType(visitType)) return;
  await client.query(`UPDATE appointments SET visit_type = $2, updated_at = NOW() WHERE id = $1`, [
    booking.id,
    visitType,
  ]);
  await logFieldChanges(
    client,
    booking.id,
    { visit_type: booking.visit_type },
    { visit_type: visitType },
    { visit_type: "Visit type" },
    await actorFor(client, ctx),
  );
}
