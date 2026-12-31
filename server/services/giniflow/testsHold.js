import { CANCELLABLE_ORDER_STATUSES } from "../../../shared/testCancelReasons.js";
import pool from "../../config/db.js";
import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { labOnlyPredicate } from "./labOnlyVisits.js";
import { NURSE_RAPID_TESTS } from "../../../shared/nurseTests.js";
import { CASE_ACTION_VERBS } from "../../../shared/labStages.js";
import { directConsultSql, sqlKey } from "../../../shared/directConsult.js";

export const LAB_RESULT_FOLLOW_UP_DAYS = 30;

const SEEN_BY_DOCTOR_STATUSES = [
  "doctor_done",
  "rx_pending",
  "with_rx",
  "pharmacy_pending",
  "dispensed",
];

const VISIT_DOCTOR_NAME_SQL = (v) =>
  `COALESCE((SELECT od.name FROM doctors od WHERE od.id = ${v}.assigned_doctor_id),
            (SELECT oa.doctor_name FROM appointments oa WHERE oa.id = ${v}.appointment_id))`;

export const TESTS_OPTIONAL_SQL = (v = "v") =>
  `(${directConsultSql(VISIT_DOCTOR_NAME_SQL(v))}
    OR ${sqlKey(VISIT_DOCTOR_NAME_SQL(v))} <> ALL(ARRAY(SELECT ${sqlKey("tod.name")}
                                                          FROM doctors tod
                                                         WHERE NOT tod.tests_optional)))`;

export async function testsOptional(db, visitId) {
  const { rows } = await db.query(
    `SELECT ${TESTS_OPTIONAL_SQL("v")} AS tests_optional
       FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  return !!rows[0]?.tests_optional;
}

export const testsNoLongerHold = (row) =>
  !!row.tests_optional && SEEN_BY_DOCTOR_STATUSES.includes(row.current_status);

const SCRIBE_FINALIZED_SQL = (v) =>
  `EXISTS (SELECT 1 FROM giniflow_visit_events fe
            WHERE fe.visit_id = ${v}.id AND fe.meta->>'source' = 'consult_finalize'
              AND fe.meta ? 'consultation_id')`;

export const CARRIED_ORDER_SQL = (o, day) =>
  `(${o}.sample_status NOT IN ('uploaded', 'reported', 'sent_outside', 'cancelled')
    OR (${o}.updated_at AT TIME ZONE 'Asia/Kolkata')::date = ${day}::date)`;

export const ORDER_RESULT_DATE_SQL = (o, v) =>
  `(CASE WHEN ${TESTS_OPTIONAL_SQL(v)}
         THEN COALESCE(
                (SELECT (min(se.occurred_at) AT TIME ZONE 'Asia/Kolkata')::date
                   FROM giniflow_lab_order_events se
                  WHERE se.lab_order_id = ${o}.id AND se.track = 'sample'
                    AND se.status IN ('sample_collected', 'in_progress', 'uploaded', 'reported')),
                GREATEST(${v}.visit_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date))
         ELSE ${v}.visit_date END)::text`;

export async function openTestVisitIds(db, day) {
  const { rows } = await db.query(
    `WITH carried AS MATERIALIZED (
       SELECT DISTINCT v.id, v.assigned_doctor_id, v.appointment_id
         FROM giniflow_lab_orders o
         JOIN giniflow_visits v ON v.id = o.visit_id
        WHERE o.urgency = 'today'
          AND ${CARRIED_ORDER_SQL("o", "$1")}
          AND $1::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          AND v.visit_date < $1::date
          AND v.current_status NOT IN ('no_show', 'cancelled')
          AND ${SCRIBE_FINALIZED_SQL("v")})
     SELECT v.id
       FROM carried v
      WHERE ${TESTS_OPTIONAL_SQL("v")}`,
    [day],
  );
  return rows.map((row) => row.id);
}

const LAB_PAYMENT_CLEARED_SQL = (o) => `${o}.payment_status IN ('paid', 'claim_approved')`;

export const PAID_LATER_ORDER_SQL = (o) =>
  `(${o}.urgency <> 'today' AND ${o}.sample_status IN ('paid', 'drawing')
    AND ${LAB_PAYMENT_CLEARED_SQL(o)})`;

export async function unfinishedPaidLabOrderIds(db, day) {
  const { rows } = await db.query(
    `SELECT o.id
       FROM giniflow_visits v
       JOIN giniflow_lab_orders o ON o.visit_id = v.id
      WHERE $1::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        AND v.visit_date < $1::date
        AND v.visit_date >= $1::date - $2::int
        AND v.current_status NOT IN ('no_show', 'cancelled')
        AND o.kind = 'lab'
        AND ${LAB_PAYMENT_CLEARED_SQL("o")}
        AND (o.urgency = 'today' OR ${PAID_LATER_ORDER_SQL("o")})
        AND ${CARRIED_ORDER_SQL("o", "$1")}`,
    [day, LAB_RESULT_FOLLOW_UP_DAYS],
  );
  return rows.map((row) => row.id);
}

export async function mayLeaveWithTestsOpen(db, visitId) {
  const { rows } = await db.query(
    `SELECT ${TESTS_OPTIONAL_SQL("v")} AND ${SCRIBE_FINALIZED_SQL("v")} AS may_leave
       FROM giniflow_visits v WHERE v.id = $1`,
    [visitId],
  );
  return !!rows[0]?.may_leave;
}

export const DOCTOR_LEG_STATUSES = [
  "vitals_done",
  "sd_pending",
  "with_sd",
  "ready_for_doctor",
  "with_doctor",
];

export const NOT_NURSE_RAPID_TEST_SQL = (i) =>
  `lower(regexp_replace(btrim(COALESCE(${i}->>'desc', '')), '\\s+', ' ', 'g'))
     <> ALL (ARRAY[${NURSE_RAPID_TESTS.map((t) => `'${t}'`).join(", ")}]::text[])`;

export const LIVE_BILL_ITEM_SQL = (i) =>
  `(NOT COALESCE((${i}->>'cancelled')::boolean, FALSE)
    AND NOT COALESCE((${i}->>'removed')::boolean, FALSE)
    AND NOT (COALESCE((${i}->>'amount')::numeric, 0) > 0
             AND COALESCE((${i}->>'refunded')::numeric, 0) >= (${i}->>'amount')::numeric))`;

const CASE_NOT_ON_BILL_SQL = (lc) =>
  `(NOT ${CASE_STARTED_SQL(lc)}
    AND NOT EXISTS (SELECT 1 FROM giniflow_visits vx
                      JOIN giniflow_visit_steps sx ON sx.visit_id = vx.id
                     WHERE vx.patient_id = ${lc}.patient_id
                       AND vx.visit_date = ${lc}.case_date
                       AND sx.step_catalog_id = 'lab_billing'
                       AND sx.status = 'done')
    AND EXISTS (SELECT 1 FROM giniflow_patient_bills bx
                 WHERE bx.patient_id = ${lc}.patient_id
                   AND bx.bill_date = ${lc}.case_date
                   AND bx.status = 'billed'
                   AND bx.read_at > (COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'registered_at')::timestamptz
                   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(bx.items, '[]'::jsonb)) bi
                                    WHERE bi->>'category' = 'lab' AND ${LIVE_BILL_ITEM_SQL("bi")}
                                      AND ${NOT_NURSE_RAPID_TEST_SQL("bi")})))`;

export const CASE_NOT_CANCELLED_SQL = (lc = "lc") =>
  `(NOT EXISTS (SELECT 1 FROM giniflow_lab_case_actions cx
                 WHERE cx.case_no = ${lc}.case_no AND cx.action = 'cancelled')
    AND lower(COALESCE(${lc}.case_status, ${lc}.raw_list_json->>'case_status', '')) <> 'cancelled')`;

export const NOT_OUTSIDE_REMOVED_SQL = (kind, ref) =>
  `NOT EXISTS (SELECT 1 FROM giniflow_outside_removals rx
                WHERE rx.kind = '${kind}' AND rx.ref = ${ref})`;

export const LIVE_LAB_CASE_SQL = (lc = "lc") =>
  `(${CASE_NOT_CANCELLED_SQL(lc)} AND NOT ${CASE_NOT_ON_BILL_SQL(lc)}
    AND ${NOT_OUTSIDE_REMOVED_SQL("case", `${lc}.case_no`)})`;

const CASE_STARTED_ACTIONS = [
  "drawing_started",
  "sample_taken",
  "sample_sent",
  "sample_received",
  "processing",
  "results_ready",
  "report_uploaded",
  "sent_outside",
];

export const ORDER_OUTPUT_SQL = (o) => `(
  ${o}.report_file_url IS NOT NULL
  OR EXISTS (SELECT 1 FROM documents d WHERE d.giniflow_lab_order_id = ${o}.id)
  OR EXISTS (SELECT 1 FROM documents d WHERE d.giniflow_extra_report_of = ${o}.id)
  OR EXISTS (SELECT 1 FROM lab_results r WHERE r.lab_order_id = ${o}.id))`;

export const CASE_STARTED_SQL = (lc) => `COALESCE((
  EXISTS (SELECT 1 FROM giniflow_lab_case_actions a
           WHERE a.case_no = ${lc}.case_no
             AND a.action = ANY(ARRAY[${CASE_STARTED_ACTIONS.map((a) => `'${a}'`).join(", ")}]))
  OR ${lc}.raw_list_json->>'phlebotomy_status' = 'Completed'
  OR COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'collected_on' IS NOT NULL
  OR COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'received_on' IS NOT NULL
  OR COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'reported_on' IS NOT NULL
  OR COALESCE(${lc}.results_synced, FALSE)
  OR EXISTS (SELECT 1 FROM lab_results r WHERE r.lab_case_no = ${lc}.case_no)), FALSE)`;

export const ORDER_CANCELLABLE_SQL = (o, statuses = CANCELLABLE_ORDER_STATUSES) =>
  `(${o}.sample_status = ANY(ARRAY[${statuses.map((s) => `'${s}'`).join(", ")}])
    AND NOT ${ORDER_OUTPUT_SQL(o)})`;

export const CASE_CANCELLABLE_SQL = (lc) =>
  `(${LIVE_LAB_CASE_SQL(lc)} AND NOT ${CASE_STARTED_SQL(lc)})`;

export const CASE_HAS_RESULT_SQL = (lc) => `COALESCE((
  COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'reported_on' IS NOT NULL
  OR COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'result_saved_on' IS NOT NULL
  OR COALESCE(${lc}.results_synced, FALSE)
  OR ${lc}.pdf_storage_path IS NOT NULL
  OR EXISTS (SELECT 1 FROM lab_results r WHERE r.lab_case_no = ${lc}.case_no)
  OR EXISTS (SELECT 1 FROM giniflow_lab_case_actions a
              WHERE a.case_no = ${lc}.case_no
                AND a.action IN ('results_ready', 'report_uploaded'))), FALSE)`;

const CASE_SAMPLE_TAKEN_SQL = (lc) => `COALESCE((
  EXISTS (SELECT 1 FROM giniflow_lab_case_actions a
           WHERE a.case_no = ${lc}.case_no
             AND a.action IN ('sample_taken', 'sample_sent', 'sample_received', 'processing'))
  OR ${lc}.raw_list_json->>'phlebotomy_status' = 'Completed'
  OR COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'collected_on' IS NOT NULL
  OR COALESCE(${lc}.raw_detail_json, ${lc}.raw_list_json)->>'received_on' IS NOT NULL), FALSE)`;

export const CASE_BENCH_CANCELLABLE_SQL = (lc) =>
  `(${LIVE_LAB_CASE_SQL(lc)} AND NOT ${CASE_HAS_RESULT_SQL(lc)}
    AND (NOT ${CASE_STARTED_SQL(lc)} OR ${CASE_SAMPLE_TAKEN_SQL(lc)}))`;

const caseMatches = (v, p) =>
  `lc.case_date = ${v}.visit_date
     AND (lc.patient_id = ${v}.patient_id
          OR (lc.patient_id IS NULL
              AND lc.raw_list_json->'patient'->>'healthray_uid' = ${p}.file_no))`;

const caseDoneAt = `(SELECT min(a.created_at) FROM giniflow_lab_case_actions a
                      WHERE a.case_no = lc.case_no
                        AND a.action IN ('report_uploaded', 'sent_outside'))`;

const caseTime = (field) =>
  `(COALESCE(lc.raw_detail_json, lc.raw_list_json)->>'${field}')::timestamptz`;

const visitArrival = (v) =>
  `COALESCE((SELECT min(fe.occurred_at) FROM giniflow_visit_events fe
              WHERE fe.visit_id = ${v}.id), NOW())`;

const SAMPLED_CASE_ACTIONS = CASE_ACTION_VERBS.slice(CASE_ACTION_VERBS.indexOf("sample_taken"));

const caseActionAt = (actions) =>
  `(SELECT min(COALESCE(ca.collected_at, ca.created_at)) FROM giniflow_lab_case_actions ca
     WHERE ca.case_no = lc.case_no
       AND ca.action IN (${actions.map((a) => `'${a}'`).join(", ")}))`;

export const CASE_REPORTED_IN_SCRIBE_SQL = `EXISTS (
  SELECT 1 FROM giniflow_lab_case_actions ra
   WHERE ra.case_no = lc.case_no AND ra.action = 'report_uploaded')`;

export const caseReportedBeforeVisit = (v) =>
  `COALESCE(${caseActionAt(["report_uploaded"])} < ${visitArrival(v)}, FALSE)`;

const visitCheckedInAt = (v) =>
  `COALESCE((SELECT min(ce.occurred_at) FROM giniflow_visit_events ce
              WHERE ce.visit_id = ${v}.id AND ce.status = 'checked_in'), NOW())`;

export const caseFromEarlierLabOnlyVisit = (v) =>
  `(NOT ${labOnlyPredicate(v, `'${LAB_ONLY_DOCTOR}'`)}
    AND EXISTS (SELECT 1 FROM appointments la
             WHERE la.patient_id = ${v}.patient_id
               AND la.appointment_date = ${v}.visit_date
               AND lower(btrim(la.doctor_name)) = lower('${LAB_ONLY_DOCTOR}'))
    AND COALESCE(${caseTime("registered_at")} < ${visitCheckedInAt(v)}, FALSE))`;

export const caseSampledBeforeVisit = (v) =>
  `COALESCE(${caseActionAt(SAMPLED_CASE_ACTIONS)} < ${visitArrival(v)}, FALSE)`;

const caseWorkedAsOrder = (v) =>
  `EXISTS (SELECT 1 FROM giniflow_lab_orders lo
            WHERE lo.visit_id = ${v}.id AND lo.urgency = 'today' AND lo.kind = 'lab')`;

export const TESTS_HOLD_SQL = (v = "v", p = "p") => `
  SELECT
    (SELECT count(*)::int FROM giniflow_lab_orders o
      WHERE o.visit_id = ${v}.id AND o.urgency = 'today'
        AND o.sample_status NOT IN ('uploaded', 'reported', 'sent_outside'))
    + (SELECT count(*)::int FROM lab_cases lc
        WHERE ${caseMatches(v, p)}
          AND NOT ${caseWorkedAsOrder(v)}
          AND NOT ${caseReportedBeforeVisit(v)}
          AND NOT ${caseFromEarlierLabOnlyVisit(v)}
          AND ${LIVE_LAB_CASE_SQL("lc")}
          AND ${caseDoneAt} IS NULL) AS tests_pending,
    GREATEST(
      (SELECT max(e.occurred_at) FROM giniflow_lab_order_events e
         JOIN giniflow_lab_orders o ON o.id = e.lab_order_id
        WHERE o.visit_id = ${v}.id AND o.urgency = 'today'
          AND e.track = 'sample' AND e.status IN ('uploaded', 'reported', 'sent_outside')),
      (SELECT max(${caseDoneAt}) FROM lab_cases lc
        WHERE ${caseMatches(v, p)} AND NOT ${caseWorkedAsOrder(v)}
          AND NOT ${caseFromEarlierLabOnlyVisit(v)}
          AND ${LIVE_LAB_CASE_SQL("lc")})
    ) AS tests_ready_at`;

const WAITS_FOR_TESTS_STATUSES = [...DOCTOR_LEG_STATUSES, "rx_pending"];

export const chiefWaitClock = (row) => {
  if (!WAITS_FOR_TESTS_STATUSES.includes(row.current_status) || row.tests_optional) {
    return { heldForTests: false, since: row.status_since };
  }
  const heldForTests = row.tests_pending > 0;
  const readyLater =
    !heldForTests &&
    row.tests_ready_at &&
    row.status_since &&
    new Date(row.tests_ready_at) > new Date(row.status_since);
  return { heldForTests, since: readyLater ? row.tests_ready_at : row.status_since };
};

export async function getTestsHold(visitId, db = pool) {
  const { rows } = await db.query(
    `SELECT h.tests_pending, h.tests_ready_at
       FROM giniflow_visits v
       JOIN patients p ON p.id = v.patient_id
       CROSS JOIN LATERAL (${TESTS_HOLD_SQL()}) h
      WHERE v.id = $1`,
    [visitId],
  );
  const row = rows[0];
  return {
    pending: row?.tests_pending > 0,
    count: row?.tests_pending ?? 0,
    readyAt: row?.tests_ready_at ? new Date(row.tests_ready_at) : null,
  };
}

export async function testsOpenInScribe(db, visitId) {
  return (await getTestsHold(visitId, db)).count;
}
