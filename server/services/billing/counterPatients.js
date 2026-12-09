import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { COUNTER_BILL_STATE as STATE } from "../../../shared/billingVocab.js";
import { CHAIN, chainIndex } from "../../../shared/giniflowStatus.js";
import {
  ARRIVAL_SELECT,
  EXPECTED_STATUSES,
  FINISHED_STATUSES,
  NOT_COMING_STATUSES,
  shapeArrival,
} from "../giniflow/receptionStation.js";
import { LAB_ONLY_DOCTOR, labOnlyPredicate } from "../giniflow/labOnlyVisits.js";
import { searchDayVisits } from "../giniflow/board.js";
import { IST_TODAY } from "../giniflow/statusEngine.js";
import { TEST_MATCHES_SQL } from "./testMatch.js";
import {
  ON_PATIENT_DAY_BILL_SQL,
  PAID_DRAFT_SQL,
  REFUNDED_IN_HEALTHRAY_SQL,
  VISIT_LAB_CASE_TESTS_SQL,
} from "./labCaseLines.js";
import { REMOVED_BY_DESK_SQL } from "./visitLines.js";
import { LIVE_BILL_ITEM_SQL } from "../giniflow/testsHold.js";
import { httpError } from "./transaction.js";
import { HELD_AT_RECEPTION, RECEPTION_MONEY_SQL, SETTLED_AT_RECEPTION } from "./orderLinks.js";
import { LINE_ORDERED_AT_SQL, ORDERED_AFTER_CONSULT_SQL } from "./afterConsult.js";

const ONLINE_BOOKING = "(tele|online|video)";

const SEEN_BY_DOCTOR = CHAIN.slice(chainIndex("doctor_done"), chainIndex("dispensed") + 1);
const sqlList = (values) => values.map((value) => `'${value}'`).join(", ");
const SETTLED_ORDER = sqlList(["paid", "claim_approved", "insurance_claim"]);
const LEFT_WITHOUT_CONSULTATION = `(e.meta ->> 'source' IS NOT DISTINCT FROM 'counter_end_visit'
  OR e.meta ->> 'reason' IS NOT DISTINCT FROM 'lab_only_reports_complete')`;

export const COUNTER_GROUP = { TO_BILL: "toBill", BILLED: "billed", WAITING: "waiting" };

const DAY_TESTS = `ARRAY(SELECT dt.test_name
                           FROM giniflow_lab_order_tests dt
                           JOIN giniflow_lab_orders dlo ON dlo.id = dt.lab_order_id
                           JOIN giniflow_visits dv ON dv.id = dlo.visit_id
                          WHERE dv.visit_date = $1::date
                         UNION
                         SELECT btrim(dn.test_name)
                           FROM (SELECT dlc.test_names FROM lab_cases dlc
                                  WHERE dlc.case_date = $1::date
                                 UNION ALL
                                 SELECT dlc.test_names FROM lab_cases dlc
                                   JOIN giniflow_visits dav ON dav.appointment_id = dlc.appointment_id
                                  WHERE dav.visit_date = $1::date) dlc
                           CROSS JOIN LATERAL unnest(COALESCE(dlc.test_names, '{}'::text[]))
                             AS dn(test_name))`;

const COUNTER_SELECT = `
  WITH day_tests AS MATERIALIZED (${TEST_MATCHES_SQL(DAY_TESTS)})
  SELECT a.*,
         ${labOnlyPredicate("gv", "$2")} AS samples_only,
         COALESCE(a.booking_type ~* '${ONLINE_BOOKING}', FALSE) AS online,
         bs.drafts, bs.paid_drafts, bs.finals, bs.pending_claims, bs.cleared_claims, bs.due,
         bs.draft_due, bs.open_drafts, bs.pay_back, bs.refunds_pending, bs.paid_back,
         cs.seen, cs.consultation_billed, cs.healthray_consultation,
         EXISTS (SELECT 1 FROM consultant_changes cc
                  WHERE cc.visit_id = a.id AND cc.status = 'pending') AS consultant_changed,
         (SELECT COUNT(*)::int FROM billing_requests rr
           WHERE rr.visit_id = a.id AND rr.kind = 'repeat_item'
             AND rr.status IN ('pending', 'approved')
             AND NOT EXISTS (SELECT 1 FROM bill_lines rl WHERE rl.repeat_request_id = rr.id))
           AS repeats_waiting,
         ts.tests_owed, ts.not_priced, ts.settled_orders, lcs.case_tests_owed,
         ts.new_tests_owed, nl.new_lines_owed
    FROM (${ARRIVAL_SELECT}) a
    JOIN giniflow_visits gv ON gv.id = a.id
    LEFT JOIN LATERAL (
      SELECT COUNT(*) FILTER (WHERE b.status = 'draft' AND NOT ${PAID_DRAFT_SQL("b")})::int
               AS drafts,
             COUNT(*) FILTER (WHERE ${PAID_DRAFT_SQL("b")})::int AS paid_drafts,
             COUNT(*) FILTER (WHERE b.status = 'final')::int AS finals,
             COUNT(*) FILTER (WHERE b.status = 'final' AND b.claim_status = 'pending')::int
               AS pending_claims,
             COUNT(*) FILTER (WHERE b.status = 'final' AND b.claim_status = 'cleared')::int
               AS cleared_claims,
             COALESCE(SUM(GREATEST(GREATEST(b.patient_payable - m.credited, 0)
                                   - (b.paid_amount - m.refunded), 0))
                        FILTER (WHERE b.status = 'final'), 0) AS due,
             COALESCE(SUM(LEAST(GREATEST((b.paid_amount - m.refunded)
                                         - GREATEST(b.patient_payable - m.credited, 0), 0),
                                m.credited - m.refunded))
                        FILTER (WHERE b.status = 'final'), 0) AS pay_back,
             COALESCE(SUM(m.refunded) FILTER (WHERE b.status = 'final'), 0) AS paid_back,
             COUNT(*) FILTER (WHERE b.status = 'final' AND EXISTS (
               SELECT 1 FROM billing_requests rr
                WHERE rr.bill_id = b.id AND rr.kind = 'refund' AND rr.status = 'pending'))::int
               AS refunds_pending,
             COALESCE(SUM(GREATEST(b.patient_payable - b.paid_amount, 0))
                        FILTER (WHERE b.status = 'draft'), 0) AS draft_due,
             COUNT(*) FILTER (WHERE b.status = 'draft' AND NOT ${PAID_DRAFT_SQL("b")} AND EXISTS (
               SELECT 1 FROM bill_lines dl WHERE dl.bill_id = b.id AND dl.is_live))::int
               AS open_drafts
        FROM bills b
        CROSS JOIN LATERAL (
          SELECT COALESCE((SELECT SUM(c.patient_payable) FROM bills c
                            WHERE c.original_bill_id = b.id), 0) AS credited,
                 COALESCE((SELECT SUM(x.amount) FROM payments x JOIN bills c ON c.id = x.bill_id
                            WHERE c.original_bill_id = b.id), 0) AS refunded
        ) m
       WHERE b.visit_id = a.id AND b.bill_type = 'invoice'
         AND (b.status <> 'draft' OR b.saved_at IS NOT NULL)
    ) bs ON TRUE
    LEFT JOIN LATERAL (
      SELECT (a.current_status = ANY(ARRAY[${sqlList(SEEN_BY_DOCTOR)}])
              OR EXISTS (SELECT 1 FROM giniflow_visit_events e
                          WHERE e.visit_id = a.id
                            AND (e.status = ANY(ARRAY[${sqlList(SEEN_BY_DOCTOR)}])
                                 OR (e.status = 'exited' AND NOT ${LEFT_WITHOUT_CONSULTATION}))))
               AS seen,
             EXISTS (SELECT 1 FROM bill_lines l
                       JOIN bills b ON b.id = l.bill_id
                       JOIN service_items si ON si.id = l.service_item_id
                      WHERE l.visit_id = a.id AND l.is_live AND si.kind = 'consultation'
                        AND b.bill_type = 'invoice'
                        AND (b.status = 'final' OR ${PAID_DRAFT_SQL("b")}))
               AS consultation_billed,
             EXISTS (SELECT 1 FROM giniflow_patient_bills hb
                      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(hb.items, '[]'::jsonb)) hi
                      WHERE hb.patient_id = gv.patient_id AND hb.bill_date = gv.visit_date
                        AND hb.status = 'billed' AND hi->>'category' = 'consultation'
                        AND ${LIVE_BILL_ITEM_SQL("hi")})
               AS healthray_consultation
    ) cs ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(t.id) FILTER (WHERE NOT o.settled AND NOT t.on_final)::int AS tests_owed,
             COUNT(t.id) FILTER (WHERE NOT o.settled AND NOT t.on_final
                                   AND NOT t.priced)::int AS not_priced,
             COUNT(DISTINCT o.id) FILTER (WHERE o.settled)::int AS settled_orders,
             COUNT(t.id) FILTER (WHERE NOT o.settled AND NOT t.on_final
                                   AND o.after_consult)::int AS new_tests_owed
        FROM (SELECT o.id,
                     ${ORDERED_AFTER_CONSULT_SQL("o.visit_id", "o.created_at")} AS after_consult,
                     (o.payment_status IN (${SETTLED_ORDER}) AND o.amount_total > 0)
                     OR (${SETTLED_AT_RECEPTION} AND ${HELD_AT_RECEPTION("rm")}) AS settled
                FROM giniflow_lab_orders o
                CROSS JOIN LATERAL ${RECEPTION_MONEY_SQL("o")} rm
               WHERE o.visit_id = a.id AND o.urgency = 'today') o
        JOIN LATERAL (
          SELECT ot.id,
                 EXISTS (SELECT 1 FROM service_items si
                          WHERE si.test_catalog_id = dm.catalog_id AND si.is_active) AS priced,
                 EXISTS (SELECT 1 FROM bill_lines bl
                           JOIN bills fb ON fb.id = bl.bill_id
                                AND (fb.status = 'final' OR ${PAID_DRAFT_SQL("fb")})
                           JOIN service_items si ON si.id = bl.service_item_id
                          WHERE (bl.lab_order_id = o.id OR bl.visit_id = a.id) AND bl.is_live
                            AND si.test_catalog_id = dm.catalog_id) AS on_final
            FROM giniflow_lab_order_tests ot
            LEFT JOIN day_tests dm ON dm.test_name = ot.test_name
           WHERE ot.lab_order_id = o.id
        ) t ON TRUE
    ) ts ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::int AS new_lines_owed
        FROM bill_lines l
        JOIN bills b ON b.id = l.bill_id
        JOIN service_items si ON si.id = l.service_item_id
        CROSS JOIN (SELECT gv.id, gv.patient_id, gv.visit_date, gv.appointment_id, np.file_no
                      FROM patients np WHERE np.id = gv.patient_id) nv
       WHERE l.visit_id = a.id AND l.is_live AND si.kind = 'test' AND l.lab_order_id IS NULL
         AND b.status = 'draft' AND b.bill_type = 'invoice' AND NOT ${PAID_DRAFT_SQL("b")}
         AND ${ORDERED_AFTER_CONSULT_SQL(
           "a.id",
           LINE_ORDERED_AT_SQL({
             line: "l",
             visit: "nv",
             catalog: "si.test_catalog_id",
             matches: "day_tests",
           }),
         )}
    ) nl ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(DISTINCT cm.catalog_id)::int AS case_tests_owed
        FROM (SELECT gv.id, gv.patient_id, gv.visit_date, gv.appointment_id, cp.file_no
                FROM patients cp WHERE cp.id = gv.patient_id) cv
        CROSS JOIN LATERAL (
          SELECT COALESCE(array_agg(refunded.catalog_id), '{}') AS ids
            FROM (WITH rv AS (SELECT cv.patient_id, cv.visit_date)
                  SELECT * FROM (${REFUNDED_IN_HEALTHRAY_SQL("rv")}) q) refunded
           WHERE EXISTS (SELECT 1 FROM giniflow_patient_bills rpb
                          CROSS JOIN LATERAL jsonb_array_elements(COALESCE(rpb.items, '[]'::jsonb)) rbi
                         WHERE rpb.patient_id = cv.patient_id AND rpb.bill_date = cv.visit_date
                           AND rpb.status = 'billed' AND rbi->>'category' = 'lab'
                           AND NOT ${LIVE_BILL_ITEM_SQL("rbi")})
        ) rf
        CROSS JOIN LATERAL (${VISIT_LAB_CASE_TESTS_SQL("cv")}) ct
        JOIN day_tests cm ON cm.test_name = ct.test_name
        JOIN LATERAL (SELECT ci.id FROM service_items ci
                       WHERE ci.test_catalog_id = cm.catalog_id AND ci.is_active
                       ORDER BY ci.id LIMIT 1) ci ON TRUE
       WHERE NOT ${ON_PATIENT_DAY_BILL_SQL("cv", "cm.catalog_id", ["final"], { paidDrafts: true })}
         AND NOT EXISTS (SELECT 1 FROM giniflow_lab_orders co
                           JOIN giniflow_lab_order_tests cot ON cot.lab_order_id = co.id
                           JOIN day_tests com ON com.test_name = cot.test_name
                          WHERE co.visit_id = cv.id AND com.catalog_id = cm.catalog_id)
         AND NOT ${REMOVED_BY_DESK_SQL("cv.id", "ci.id")}
         AND NOT (cm.catalog_id = ANY(rf.ids))
    ) lcs ON TRUE`;

function billState(r) {
  const due = paise(r.due);
  if (due > 0) return { state: STATE.DUE, due };
  if (r.drafts > 0) return { state: STATE.DRAFT, due: 0 };
  if (r.pending_claims > 0) return { state: STATE.CLAIM_PENDING, due: 0 };
  if (r.paid_drafts > 0) return { state: STATE.PAID_DRAFT, due: 0 };
  if (r.cleared_claims > 0) return { state: STATE.CLAIM_CLEARED, due: 0 };
  if (r.finals > 0 || r.paid_drafts > 0) return { state: STATE.PAID, due: 0 };
  return { state: STATE.NONE, due: 0 };
}

function billHints(r, arrived) {
  return {
    consultation: Boolean(r.seen) && !r.samples_only && !r.consultation_billed,
    healthrayConsultation:
      arrived &&
      !r.seen &&
      !r.samples_only &&
      !r.consultation_billed &&
      Boolean(r.healthray_consultation),
    tests: (r.tests_owed || 0) + (r.case_tests_owed || 0),
    notPriced: r.not_priced || 0,
    due: paise(r.due) + paise(r.draft_due),
    consultantChanged: Boolean(r.consultant_changed),
    newTests: (r.new_tests_owed || 0) + (r.new_lines_owed || 0),
    repeats: r.repeats_waiting || 0,
  };
}

function groupOf(r, hints, status) {
  if (FINISHED_STATUSES.includes(status)) return COUNTER_GROUP.BILLED;
  if (
    hints.consultation ||
    hints.healthrayConsultation ||
    hints.consultantChanged ||
    hints.tests > 0 ||
    hints.newTests > 0 ||
    hints.repeats > 0 ||
    hints.due > 0 ||
    r.open_drafts > 0
  ) {
    return COUNTER_GROUP.TO_BILL;
  }
  if (r.finals > 0 || r.paid_drafts > 0 || r.settled_orders > 0) return COUNTER_GROUP.BILLED;
  return COUNTER_GROUP.WAITING;
}

const OPEN_BILL_STATES = [STATE.DUE, STATE.DRAFT, STATE.CLAIM_PENDING, STATE.PAID_DRAFT];

const notArrived = (row) => EXPECTED_STATUSES.includes(row.status);
const notComing = (row) => NOT_COMING_STATUSES.includes(row.status);
const leftToday = (row) => FINISHED_STATUSES.includes(row.status);

const byArrival = (a, b) =>
  (a.checkedInAt || "").localeCompare(b.checkedInAt || "") ||
  (a.slot || "").localeCompare(b.slot || "");

const arrivedFirst = (a, b) => Number(!a.checkedInAt) - Number(!b.checkedInAt) || byArrival(a, b);

async function istToday(db) {
  const { rows } = await db.query(`SELECT ${IST_TODAY}::text AS d`);
  return rows[0].d;
}

let billingWrites = 0;
const running = new Map();

export const billingChanged = () => {
  billingWrites += 1;
};

const dayRows = (date, db) =>
  db.query(COUNTER_SELECT, [date, LAB_ONLY_DOCTOR]).then((result) => result.rows);

function sharedDayRows(date, db) {
  if (db !== pool) return dayRows(date, db);
  const current = running.get(date);
  if (current && current.writes === billingWrites) return current.rows;
  const run = { writes: billingWrites };
  run.rows = dayRows(date, db).finally(() => {
    if (running.get(date) === run) running.delete(date);
  });
  running.set(date, run);
  return run.rows;
}

const FIRST_DAY_TTL_MS = 60 * 60_000;
let firstDayCache = null;

async function firstBilledDay(db) {
  if (db === pool && firstDayCache && Date.now() - firstDayCache.at < FIRST_DAY_TTL_MS) {
    return firstDayCache.day;
  }
  const { rows } = await db.query(`SELECT MIN(bill_date)::text AS day FROM bills`);
  const day = rows[0]?.day ?? null;
  if (db === pool) firstDayCache = { at: Date.now(), day };
  return day;
}

export async function counterPatients(visitDate, q = "", now = new Date(), db = pool) {
  const today = await istToday(db);
  const date = visitDate || today;
  if (date > today) throw httpError(400, "The counter can't show a future date");
  const isToday = date === today;
  const [rows, firstDay] = await Promise.all([sharedDayRows(date, db), firstBilledDay(db)]);

  let visible = rows;
  const query = String(q || "").trim();
  if (query.length >= 2) {
    const hits = new Set((await searchDayVisits(date, query, db)).map((r) => r.visitId));
    visible = rows.filter((r) => hits.has(r.id));
  }

  const shaped = visible.map((r) => {
    const arrival = shapeArrival(r, now);
    const hints = billHints(r, !notArrived(arrival));
    return {
      ...arrival,
      online: Boolean(r.online),
      samplesOnly: Boolean(r.samples_only),
      bill: billState(r),
      hints,
      payBack: paise(r.pay_back),
      refundPending: r.refunds_pending > 0,
      refunded: paise(r.paid_back),
      group: groupOf(r, hints, arrival.status),
    };
  });

  const patients = shaped.filter(
    (row) => !notComing(row) || OPEN_BILL_STATES.includes(row.bill.state),
  );
  const listed = shaped
    .filter((row) => !notComing(row) || row.group === COUNTER_GROUP.TO_BILL)
    .sort(arrivedFirst);
  const inGroup = (group) => listed.filter((row) => row.group === group);

  return {
    date,
    today,
    isToday,
    firstDay,
    toBill: inGroup(COUNTER_GROUP.TO_BILL),
    billed: inGroup(COUNTER_GROUP.BILLED),
    waiting: inGroup(COUNTER_GROUP.WAITING),
    onFloor: patients
      .filter((row) => !notArrived(row) && !notComing(row) && !leftToday(row))
      .sort(byArrival),
    left: [
      ...patients.filter(leftToday).sort(byArrival),
      ...patients.filter(notComing).sort(byArrival),
    ],
    notArrived: patients.filter(notArrived),
    query,
  };
}
