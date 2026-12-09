import pool from "../../config/db.js";
import { cancelTestIn } from "../giniflow/testCancel.js";
import { announceRequest } from "./billingRequests.js";
import { assertEditable, billCodes, lineOf, lockBill, removeLine, withLines } from "./bills.js";
import { liveOrderTestsOfLine } from "./orderLinks.js";
import { inTransaction } from "./transaction.js";

const COUNTER_LABEL = "billing counter";

export async function removeOrderedLine(billId, lineId, input, ctx, db = pool) {
  const refunds = [];
  const saved = await inTransaction(async (client) => {
    await client.query(
      `SELECT v.id FROM giniflow_visits v JOIN bills b ON b.visit_id = v.id
        WHERE b.id = $1 FOR NO KEY UPDATE OF v`,
      [billId],
    );
    const bill = assertEditable(await lockBill(client, billId));
    if (bill.status !== "draft") return null;
    const line = await lineOf(client, bill, lineId);
    const tests = await liveOrderTestsOfLine(client, line);
    if (!tests.length) return null;
    for (const test of tests) {
      const result = await cancelTestIn(client, {
        target: { orderId: line.lab_order_id, testId: test.id },
        reason: input.cancel_reason,
        note: input.reason,
        source: "reception",
        stationLabel: COUNTER_LABEL,
        actorId: ctx?.actorId ?? null,
        actorRole: ctx?.role ?? null,
      });
      refunds.push(...(result.refunds || []));
    }
    const after = await lockBill(client, bill.id);
    return withLines(client, after, { codes: await billCodes(client, after.id) });
  }, db);
  if (!saved) return removeLine(billId, lineId, input, ctx, db);
  for (const refund of refunds) {
    if (refund.status === "raised") await announceRequest("created", refund.request_id, db);
  }
  return saved;
}
