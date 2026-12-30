import pool from "../../config/db.js";
import { REPORTED_LAB_STATUSES } from "../../../shared/labStages.js";
import { orderTestsWithoutResults } from "./labResults.js";
import {
  assertReportable,
  reportHoldReason,
  reportStateOf,
  signedReportOf,
} from "./reportAccess.js";
import { typedOrderReport } from "./labTypedReport.js";

const bad = (message, status = 409) => Object.assign(new Error(message), { status });

const NOT_ISSUED = { signed: null, approvedAt: null };

async function ordersOf(visitId, db) {
  const { rows } = await db.query(
    `SELECT o.id, o.kind,
            COALESCE((SELECT array_agg(t.test_name ORDER BY t.test_name)
                        FROM giniflow_lab_order_tests t WHERE t.lab_order_id = o.id), '{}') AS tests
       FROM giniflow_lab_orders o
      WHERE o.visit_id = $1 AND o.sample_status <> 'cancelled'
      ORDER BY o.created_at`,
    [visitId],
  );
  return rows;
}

async function filesOf(orderIds, db) {
  const { rows } = await db.query(
    `SELECT id, title, mime_type, created_at,
            COALESCE(giniflow_lab_order_id, giniflow_extra_report_of) AS order_id
       FROM documents
      WHERE (giniflow_lab_order_id = ANY($1::uuid[]) OR giniflow_extra_report_of = ANY($1::uuid[]))
        AND storage_path IS NOT NULL
      ORDER BY id`,
    [orderIds],
  );
  return rows;
}

export async function visitReports(visitId, db = pool) {
  const orders = await ordersOf(visitId, db);
  const files = orders.length
    ? await filesOf(
        orders.map((order) => order.id),
        db,
      )
    : [];
  const reports = [];
  const notReady = [];
  for (const order of orders) {
    const held = await reportHoldReason({ orderId: order.id }, db);
    if (held) {
      notReady.push({ orderId: order.id, tests: order.tests, reason: held });
      continue;
    }
    const { signed, approvedAt } =
      order.kind === "lab" ? await reportStateOf({ orderId: order.id }, db) : NOT_ISSUED;
    const own = files.filter((file) => file.order_id === order.id);
    const partial = !signed && !own.length && Boolean(approvedAt);
    if (signed || partial) {
      reports.push({
        key: `${signed ? "signed" : "partial"}:${order.id}`,
        orderId: order.id,
        partial,
        title: order.tests.join(", "),
        at: signed ? signed.verified_at : approvedAt,
        pending: await orderTestsWithoutResults(order.id, db),
      });
    }
    reports.push(
      ...own.map((file) => ({
        key: `file:${file.id}`,
        documentId: file.id,
        partial: false,
        title: file.title,
        mimeType: file.mime_type,
        at: file.created_at,
        pending: [],
      })),
    );
    if (!signed && !partial && !own.length)
      notReady.push({ orderId: order.id, tests: order.tests, reason: "Report not ready yet" });
  }
  return { reports, notReady };
}

async function reportableLabOrder(visitId, orderId, db) {
  const order = (await ordersOf(visitId, db)).find((item) => item.id === orderId);
  if (!order || order.kind !== "lab") throw bad("Report not found for this visit", 404);
  await assertReportable({ orderId }, db);
}

export async function visitSignedReport(visitId, orderId, db = pool) {
  await reportableLabOrder(visitId, orderId, db);
  if (!(await signedReportOf({ orderId }, db)))
    throw bad("The lab has not issued this report yet. Ask the lab to approve it first");
  return typedOrderReport(orderId, { values: "approved" }, db);
}

export async function visitApprovedValuesReport(
  visitId,
  orderId,
  { printedBy = null } = {},
  db = pool,
) {
  await reportableLabOrder(visitId, orderId, db);
  return typedOrderReport(orderId, { values: "approved", printedBy }, db);
}

export async function finishedOrderReport(orderId, db = pool) {
  const { rows } = await db.query(
    `SELECT sample_status FROM giniflow_lab_orders WHERE id = $1 AND kind = 'lab'`,
    [orderId],
  );
  if (!rows.length) throw bad("Order not found", 404);
  if (!REPORTED_LAB_STATUSES.includes(rows[0].sample_status))
    throw bad("The lab has not finished this report yet");
  await assertReportable({ orderId }, db);
  return typedOrderReport(orderId, { values: "approved" }, db);
}
