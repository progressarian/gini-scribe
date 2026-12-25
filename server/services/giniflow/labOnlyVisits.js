import { CONSULT_STATUSES, LAB_ONLY_DOCTOR, isLabOnlyDoctor } from "../../../shared/labOnly.js";
import { CHAIN, chainIndex } from "../../../shared/giniflowStatus.js";
import { slotStartTime } from "../../../shared/slotHour.js";
import { IST_TODAY } from "./istDay.js";
import { LIVE_LAB_CASE_SQL } from "./testsHold.js";

export { LAB_ONLY_DOCTOR };

const CONSULT_STOPS_SQL = CONSULT_STATUSES.map((s) => `'${s}'`).join(", ");

const NO_CONSULT_STOP_SQL = (visit) => `NOT EXISTS (
  SELECT 1 FROM giniflow_visit_steps cs
   WHERE cs.visit_id = ${visit}.id AND cs.status <> 'skipped'
     AND cs.chain_status IN (${CONSULT_STOPS_SQL})
)`;

const CHECKED_IN_FOR_LAB_ONLY_SQL = (visit) => `(
  ${visit}.current_status NOT IN (${CONSULT_STOPS_SQL})
  AND EXISTS (SELECT 1 FROM giniflow_visit_steps pc
               WHERE pc.visit_id = ${visit}.id AND pc.step_catalog_id = 'check_in')
  AND EXISTS (SELECT 1 FROM giniflow_visit_steps pb
               WHERE pb.visit_id = ${visit}.id AND pb.step_catalog_id = 'blood_sample'
                 AND pb.status <> 'skipped')
  AND ${NO_CONSULT_STOP_SQL(visit)}
  AND (
    ${visit}.assigned_doctor_id IS NULL
    OR EXISTS (
      SELECT 1 FROM appointments pa
        JOIN doctors pd ON lower(btrim(pd.name)) = lower(btrim(pa.doctor_name))
       WHERE pa.id = ${visit}.appointment_id AND pd.id = ${visit}.assigned_doctor_id
    )
  )
)`;

const BOOKED_FOR_LAB_ONLY_SQL = (visit, param) => `(
  ${visit}.id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM appointments la
     WHERE la.patient_id = ${visit}.patient_id
       AND la.appointment_date = ${visit}.visit_date
       AND lower(btrim(la.doctor_name)) = lower(${param})
  )
  AND NOT EXISTS (
    SELECT 1 FROM appointments oa
     WHERE oa.patient_id = ${visit}.patient_id
       AND oa.appointment_date = ${visit}.visit_date
       AND lower(COALESCE(btrim(oa.doctor_name), '')) <> lower(${param})
  )
  AND (
    ${visit}.assigned_doctor_id IS NULL
    OR EXISTS (
      SELECT 1 FROM doctors lod
       WHERE lod.id = ${visit}.assigned_doctor_id
         AND lower(btrim(lod.name)) = lower(${param})
    )
  )
)`;

export const labOnlyPredicate = (visit, param) =>
  `(${BOOKED_FOR_LAB_ONLY_SQL(visit, param)} OR COALESCE(${CHECKED_IN_FOR_LAB_ONLY_SQL(visit)}, FALSE))`;

export const labOnlyHiddenPredicate = (visit, doctorParam, hideParam) =>
  `(${hideParam}::boolean AND ${labOnlyPredicate(visit, doctorParam)})`;

async function labMarks(db, { visitDate, patientId, fileNo }) {
  const { rows: lab } = await db.query(
    `SELECT min(COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'registered_at') AS registered,
            max(COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'reported_on')   AS reported,
            count(*)::int                                                          AS cases,
            count(*) FILTER (
              WHERE COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'reported_on' IS NULL
            )::int                                                                 AS pending
       FROM lab_cases lc
      WHERE lc.case_date = $1::date
        AND (lc.patient_id = $2
             OR (lc.patient_id IS NULL AND lc.raw_list_json->'patient'->>'healthray_uid' = $3))
        AND ${LIVE_LAB_CASE_SQL("lc")}`,
    [visitDate, patientId, fileNo],
  );

  const marks = [];
  if (lab[0]?.registered)
    marks.push({
      status: "lab_registered",
      label: "Lab registered",
      at: new Date(lab[0].registered),
    });
  if (lab[0]?.reported && lab[0].pending === 0)
    marks.push({ status: "lab_reported", label: "Reports ready", at: new Date(lab[0].reported) });
  return marks;
}

const shapeMarks = (marks, now, timestampOnly = false) =>
  [...marks]
    .sort((a, b) => a.at - b.at)
    .map((m, i, sorted) => {
      const next = sorted[i + 1];
      const ended = m.status === "lab_reported";
      const minutes = next ? Math.max(0, Math.round((next.at - m.at) / 60000)) : null;
      return {
        status: m.status,
        label: m.label,
        plain: true,
        enteredAt: m.at.toISOString(),
        leftAt: next ? next.at.toISOString() : null,
        waitMinutes: 0,
        waitBudget: null,
        stationMinutes: minutes ?? 0,
        stationBudget: null,
        totalMinutes: minutes,
        budgetMinutes: null,
        overBy: 0,
        colour: "neutral",
        isCurrent: !next && !ended,
        timestampOnly,
        meta: null,
      };
    });

export async function getLabOnlyTimeline(db, { visitId, visitDate, patientId, fileNo }, now) {
  const { rows: ev } = await db.query(
    `SELECT occurred_at FROM giniflow_visit_events
      WHERE visit_id = $1 AND status = 'checked_in' ORDER BY occurred_at LIMIT 1`,
    [visitId],
  );
  const marks = await labMarks(db, { visitDate, patientId, fileNo });
  if (ev[0]?.occurred_at)
    marks.push({ status: "checked_in", label: "Checked in", at: new Date(ev[0].occurred_at) });
  return shapeMarks(marks, now, true);
}

export async function getLabTrack(db, ids, now) {
  return shapeMarks(await labMarks(db, ids), now, true);
}

export const ARRIVED_FOR_APPOINTMENT = "arrived_for_appointment";

export const APPOINTMENT_ARRIVED_AT_SQL = (visit) => `(
  SELECT max(ae.occurred_at) FROM giniflow_visit_events ae
   WHERE ae.visit_id = ${visit}.id AND ae.status = 'checked_in'
     AND ae.meta->>'reason' = '${ARRIVED_FOR_APPOINTMENT}'
)`;

const BEFORE_ANY_DOCTOR = CHAIN.slice(0, chainIndex("with_sd"));

export async function followRebookingToLabOnly(db, { appointmentId, previousDoctor }) {
  if (!appointmentId || !previousDoctor || isLabOnlyDoctor(previousDoctor)) return null;
  const { rows } = await db.query(
    `SELECT v.id, a.time_slot
       FROM giniflow_visits v
       JOIN appointments a ON a.id = v.appointment_id AND a.appointment_date = v.visit_date
       JOIN doctors d ON d.id = v.assigned_doctor_id
      WHERE a.id = $1
        AND lower(btrim(a.doctor_name)) = lower($2)
        AND lower(btrim(d.name)) = lower(btrim($3))
        AND v.current_status = ANY($4)
        AND NOT EXISTS (
          SELECT 1 FROM appointments oa
           WHERE oa.patient_id = v.patient_id
             AND oa.appointment_date = v.visit_date
             AND lower(COALESCE(btrim(oa.doctor_name), '')) <> lower($2)
        )`,
    [appointmentId, LAB_ONLY_DOCTOR, previousDoctor, BEFORE_ANY_DOCTOR],
  );
  if (!rows.length) return null;
  await dropConsultPlan(db, rows[0].id, slotStartTime(rows[0].time_slot));
  return rows[0].id;
}

export async function dropConsultPlan(db, visitId, appointmentTime = null) {
  await db.query(
    `WITH dropped AS (
       DELETE FROM giniflow_visit_steps
        WHERE visit_id = $1 AND status = 'pending'
          AND (step_catalog_id = 'billing' OR chain_status = ANY($3))
       RETURNING planned_duration_min
     )
     UPDATE giniflow_visits v
        SET assigned_doctor_id = NULL,
            appointment_time = COALESCE($2::time, v.appointment_time),
            planned_total_min = v.planned_total_min
              - (SELECT COALESCE(sum(planned_duration_min), 0)::int FROM dropped),
            updated_at = NOW()
      WHERE v.id = $1`,
    [visitId, appointmentTime, CONSULT_STATUSES],
  );
}

const BEFORE_ANY_CONSULT = [
  "checked_in",
  "vitals_pending",
  "vitals_done",
  "sd_pending",
  "ready_for_doctor",
];

export const canBecomeLabOnlySql = (visit, param) => `(
  ${visit}.merged_into_visit_id IS NULL
  AND ${visit}.appointment_id IS NOT NULL
  AND ${visit}.current_status IN (${BEFORE_ANY_CONSULT.map((s) => `'${s}'`).join(", ")})
  AND EXISTS (SELECT 1 FROM giniflow_visit_events ce
               WHERE ce.visit_id = ${visit}.id AND ce.status = 'checked_in')
  AND NOT EXISTS (SELECT 1 FROM giniflow_visit_events se
                   WHERE se.visit_id = ${visit}.id
                     AND se.status IN ('with_sd', 'with_doctor', 'doctor_done'))
  AND NOT EXISTS (SELECT 1 FROM appointments oa
                   WHERE oa.patient_id = ${visit}.patient_id
                     AND oa.appointment_date = ${visit}.visit_date
                     AND oa.id <> ${visit}.appointment_id
                     AND oa.status NOT IN ('cancelled', 'no_show')
                     AND lower(COALESCE(btrim(oa.doctor_name), '')) <> lower(${param}))
  AND NOT ${labOnlyPredicate(visit, param)}
)`;

export const LAB_ONLY_JOURNEY_SQL = (visit) => `(
  EXISTS (SELECT 1 FROM giniflow_visit_steps ls
           WHERE ls.visit_id = ${visit}.id AND ls.step_catalog_id = 'blood_sample'
             AND ls.status IN ('pending', 'in_progress'))
  AND ${NO_CONSULT_STOP_SQL(visit)}
)`;

export const consultBookingSql = (visit, param) => `(
  SELECT ca.id FROM appointments ca
   WHERE ca.patient_id = ${visit}.patient_id
     AND ca.appointment_date = ${visit}.visit_date
     AND ca.status NOT IN ('cancelled', 'no_show')
     AND btrim(COALESCE(ca.doctor_name, '')) <> ''
     AND lower(btrim(ca.doctor_name)) <> lower(${param})
   ORDER BY ca.id DESC LIMIT 1
)`;

export const FINAL_CONSULT_LINES_SQL = (param) => `
  bills b
  JOIN bill_lines l ON l.bill_id = b.id AND l.is_live
  JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'consultation'
  JOIN doctors d ON d.id = COALESCE(l.doctor_id, i.doctor_id, b.consultant_id)
   AND d.role = 'consultant' AND COALESCE(d.is_active, TRUE)
   AND lower(btrim(d.name)) <> lower(${param})
   AND b.bill_type = 'invoice' AND b.status = 'final'
   AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)`;

export const billedConsultantSql = (visit, param) => `(
  SELECT d.id FROM ${FINAL_CONSULT_LINES_SQL(param)}
   WHERE b.visit_id = ${visit}.id AND ${visit}.visit_date = ${IST_TODAY}
   ORDER BY b.finalised_at DESC, l.line_no LIMIT 1
)`;

export const canAddConsultSql = (visit) => `(
  ${visit}.merged_into_visit_id IS NULL
  AND (
    ${visit}.current_status = 'checked_in'
    OR (${visit}.current_status = 'exited'
        AND EXISTS (SELECT 1 FROM giniflow_visit_events xe
                     WHERE xe.visit_id = ${visit}.id AND xe.status = 'exited'
                       AND xe.meta->>'reason' = 'lab_only_reports_complete'))
  )
  AND EXISTS (SELECT 1 FROM giniflow_visit_events ce
               WHERE ce.visit_id = ${visit}.id AND ce.status = 'checked_in')
  AND EXISTS (SELECT 1 FROM giniflow_visit_steps ls WHERE ls.visit_id = ${visit}.id)
  AND ${NO_CONSULT_STOP_SQL(visit)}
)`;

export const awaitsAppointmentArrivalSql = (visit, param) => `(
  ${canAddConsultSql(visit)}
  AND (${consultBookingSql(visit, param)} IS NOT NULL
       OR ${billedConsultantSql(visit, param)} IS NOT NULL)
)`;
