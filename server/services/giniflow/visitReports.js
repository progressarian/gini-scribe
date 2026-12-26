import pool from "../../config/db.js";
import { reportDataFor } from "../lab/labReportData.js";
import { currentIssuedReport } from "../lab/labReportIssue.js";
import { assertOrderReportable, orderTestsWithoutResults } from "./labResults.js";
import { typedOrderReport } from "./labTypedReport.js";

const bad = (message, status = 409) => Object.assign(new Error(message), { status });

async function holdReason(orderId, db) {
  try {
    await assertOrderReportable(orderId, db);
    return null;
  } catch (e) {
    if (e.status === 409) return e.message;
    throw e;
  }
}

async function signedReport(orderId, db) {
  const { fingerprint } = await reportDataFor({ orderId }, db);
  return fingerprint ? currentIssuedReport({ orderId }, fingerprint, db) : null;
}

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
    const held = await holdReason(order.id, db);
    if (held) {
      notReady.push({ orderId: order.id, tests: order.tests, reason: held });
      continue;
    }
    const signed = order.kind === "lab" ? await signedReport(order.id, db) : null;
    if (signed) {
      reports.push({
        key: `signed:${order.id}`,
        orderId: order.id,
        title: order.tests.join(", "),
        at: signed.verified_at,
        pending: await orderTestsWithoutResults(order.id, db),
      });
    }
    const own = files.filter((file) => file.order_id === order.id);
    reports.push(
      ...own.map((file) => ({
        key: `file:${file.id}`,
        documentId: file.id,
        title: file.title,
        mimeType: file.mime_type,
        at: file.created_at,
        pending: [],
      })),
    );
    if (!signed && !own.length)
      notReady.push({ orderId: order.id, tests: order.tests, reason: "Report not ready yet" });
  }
  return { reports, notReady };
}

export async function visitSignedReport(visitId, orderId, db = pool) {
  const order = (await ordersOf(visitId, db)).find((item) => item.id === orderId);
  if (!order || order.kind !== "lab") throw bad("Report not found for this visit", 404);
  await assertOrderReportable(orderId, db);
  if (!(await signedReport(orderId, db)))
    throw bad("The lab has not issued this report yet. Ask the lab to approve it first");
  return typedOrderReport(orderId, { values: "approved" }, db);
}
