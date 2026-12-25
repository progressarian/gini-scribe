import pool from "../../config/db.js";
import { refundBoard } from "../billing/refundBoard.js";
import { testCancelReasonLabel } from "../../../shared/testCancelReasons.js";
import { CANCEL_MONEY } from "../../../shared/cancelMoney.js";

const BOARD_ROWS = 200;

const CANCELS_SQL = `
  SELECT min(c.id::text) AS id, c.visit_id, c.kind, c.order_id, c.case_no, c.cancelled_at,
         string_agg(c.test_name, ', ' ORDER BY c.test_name) AS tests,
         max(c.amount_paid)::float AS amount_paid,
         min(c.reason) AS reason, min(c.note) AS note,
         min(c.snapshot->>'stage') AS stage,
         bool_or(COALESCE((c.snapshot->>'outputsHidden')::boolean, FALSE)) AS results_hidden,
         (array_agg(c.snapshot->'refundRequests')
            FILTER (WHERE c.snapshot ? 'refundRequests'))[1] AS refund_requests,
         min(d.name) AS cancelled_by, bool_or(c.restored_at IS NOT NULL) AS restored,
         p.id AS patient_id, p.name AS patient_name, p.file_no
    FROM giniflow_test_cancellations c
    JOIN patients p ON p.id = c.patient_id
    LEFT JOIN doctors d ON d.id = c.actor_id
   WHERE (c.cancelled_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
     AND c.source IN ('station', 'reception') AND c.kind <> 'charge' AND c.visit_id IS NOT NULL
   GROUP BY c.visit_id, c.kind, c.order_id, c.case_no, c.cancelled_at, p.id, p.name, p.file_no
   ORDER BY c.cancelled_at DESC`;

function moneyOf(row, refunds) {
  if (!row.refund_requests?.length) {
    return {
      state: row.amount_paid > 0 ? CANCEL_MONEY.CHECK_BILL : CANCEL_MONEY.NOT_PAID,
      amount: 0,
    };
  }
  if (!refunds.length) return { state: CANCEL_MONEY.CHECK_BILL, amount: 0 };
  const sum = (field) => refunds.reduce((total, refund) => total + refund.amounts[field], 0);
  if (refunds.some((refund) => refund.group === "waiting")) {
    return { state: CANCEL_MONEY.WAITING, amount: sum("to_pay") };
  }
  if (sum("to_pay") > 0) return { state: CANCEL_MONEY.TO_PAY, amount: sum("to_pay") };
  if (sum("paid_back") > 0) return { state: CANCEL_MONEY.PAID_BACK, amount: sum("paid_back") };
  return { state: CANCEL_MONEY.OFF_BALANCE, amount: sum("credited") };
}

export async function receptionCancels(db = pool) {
  const { rows } = await db.query(CANCELS_SQL);
  const board = rows.some((row) => row.refund_requests?.length)
    ? await refundBoard({ limit: BOARD_ROWS }, db)
    : null;
  const refundOf = new Map(
    Object.values(board?.groups ?? {})
      .flat()
      .map((refund) => [refund.request_id, refund]),
  );
  return rows.map((row) => {
    const refunds = (row.refund_requests || []).map((id) => refundOf.get(id)).filter(Boolean);
    return {
      id: row.id,
      visit_id: row.visit_id,
      bill_id: refunds[0]?.bill_id ?? null,
      kind: row.kind,
      tests: row.tests,
      stage: row.stage,
      results_hidden: row.results_hidden,
      reason: testCancelReasonLabel(row.reason),
      note: row.note,
      cancelled_at: row.cancelled_at,
      cancelled_by: row.cancelled_by,
      restored: row.restored,
      patient: { id: row.patient_id, name: row.patient_name, file_no: row.file_no },
      money: moneyOf(row, refunds),
    };
  });
}
