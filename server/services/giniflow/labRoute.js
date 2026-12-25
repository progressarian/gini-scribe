import pool from "../../config/db.js";
import { LAB_SIDE, LAB_SIDE_LABEL } from "../../../shared/labRoute.js";
import { LAB_ROOMS, SENT_OUTSIDE } from "../../../shared/labStages.js";
import { assertNotHeld } from "./cancelHold.js";
import { publish } from "./eventHub.js";
import { syncLabStepsFromLab } from "./journey.js";
import { completeOrderIfAllIn, getResults } from "./labResults.js";
import {
  applyOrderSides,
  inTransaction,
  isDrawn,
  lockLabOrder,
  writeRouteLog,
} from "./labRouteState.js";
import {
  advanceSample,
  caseIsOutsourced,
  outsideCaseRow,
  resolveVisitForCase,
} from "./labStation.js";
import { forgetOutsidePending } from "./outsidePending.js";
import { refreshOutsideStage } from "./outsideStage.js";

const fail = (status, message) => Object.assign(new Error(message), { status });

const ACTION_FOR = { [LAB_SIDE.OUTSIDE]: "to_outside", [LAB_SIDE.INHOUSE]: "to_inhouse" };

async function labOrderFor(client, orderId) {
  const order = await lockLabOrder(client, orderId);
  if (!order) throw fail(404, "Order not found");
  if (order.kind !== "lab") throw fail(409, "That order belongs to the machine room, not the lab");
  if (order.sample_status === "cancelled") throw fail(409, "This order was cancelled");
  await assertNotHeld(client, { orderId });
  return order;
}

const finishInHousePart = async (orderId, actorId, db) => {
  if (!(await getResults(orderId, db)).length) return false;
  return completeOrderIfAllIn(orderId, actorId, db);
};

async function switchOrder(orderId, { side, testIds, reason, actorId }, db) {
  const outcome = await inTransaction(db, async (client) => {
    const order = await labOrderFor(client, orderId);
    const wanted = new Set(testIds?.length ? testIds : order.tests.map((test) => test.id));
    if ([...wanted].some((id) => !order.tests.some((test) => test.id === id))) {
      throw fail(404, "That test is not on this order any more. Refresh and try again");
    }
    const moving = [];
    const applied = await applyOrderSides(client, order, (test) => {
      if (!wanted.has(test.id)) return null;
      if (test.side !== side) moving.push(test.name);
      return side;
    });
    if (!moving.length) throw fail(409, `Already with the ${LAB_SIDE_LABEL[side].toLowerCase()}`);
    await writeRouteLog(client, {
      kind: "order",
      ref: orderId,
      action: ACTION_FOR[side],
      tests: moving,
      side,
      reason,
      actorId,
    });
    if (order.visit_id) await syncLabStepsFromLab(client, order.visit_id);
    return { ...applied, visitId: order.visit_id, moving };
  });
  const finished =
    !outcome.whole && isDrawn(outcome.status) && outcome.status !== "uploaded"
      ? await finishInHousePart(orderId, actorId, db)
      : false;
  return {
    visitId: outcome.visitId,
    tests: outcome.moving,
    sampleStatus: finished ? "uploaded" : outcome.status,
    reopened: outcome.reopened && !finished,
  };
}

async function switchCase(caseNo, { side, reason, actorId }, db) {
  const c = await outsideCaseRow(db, caseNo);
  await assertNotHeld(db, { caseNo });
  if (c.reportedOn) throw fail(409, "The hospital lab has already reported this case");
  const from = (await caseIsOutsourced(db, c)) ? LAB_SIDE.OUTSIDE : LAB_SIDE.INHOUSE;
  if (from === side) throw fail(409, `Already with the ${LAB_SIDE_LABEL[side].toLowerCase()}`);
  const visitId = await resolveVisitForCase(db, caseNo);
  await inTransaction(db, async (client) => {
    await client.query(
      `UPDATE documents d SET lab_side = $2
         FROM lab_cases lc
        WHERE lc.case_no = $1 AND d.lab_side IS NULL
          AND (d.storage_path = lc.pdf_storage_path
               OR (d.patient_id = lc.patient_id AND d.notes = 'lab_case:' || lc.case_no))`,
      [caseNo, from],
    );
    await client.query(
      `UPDATE lab_cases SET lab_route = $2, pdf_storage_path = NULL WHERE case_no = $1`,
      [caseNo, side],
    );
    await client.query(
      `DELETE FROM giniflow_lab_case_actions
        WHERE case_no = $1 AND action IN ('results_ready', 'report_uploaded', '${SENT_OUTSIDE}')`,
      [caseNo],
    );
    await writeRouteLog(client, {
      kind: "case",
      ref: caseNo,
      action: ACTION_FOR[side],
      tests: c.test_names,
      side,
      reason,
      actorId,
    });
    await refreshOutsideStage(client, [caseNo]);
    if (visitId) {
      if (c.hasReport) {
        await client.query(
          `UPDATE giniflow_visits SET results_status = 'partial', updated_at = NOW()
            WHERE id = $1 AND results_status = 'ready'`,
          [visitId],
        );
      }
      await syncLabStepsFromLab(client, visitId);
    }
  });
  return { visitId, tests: c.test_names, reopened: c.hasReport };
}

export async function switchLabRoute({ kind, ref, ...input }, db = pool) {
  const result =
    kind === "case" ? await switchCase(ref, input, db) : await switchOrder(ref, input, db);
  forgetOutsidePending();
  if (result.visitId) {
    publish({ kind: "lab_order", visitId: result.visitId, status: ACTION_FOR[input.side] });
  }
  return { kind, ref, side: input.side, ...result };
}

export async function markTestsSentOutside(
  orderId,
  { actorId = null, room = null } = {},
  db = pool,
) {
  if (room === LAB_ROOMS.PROCESSING) {
    throw fail(403, "The collection room sends samples to the outside lab");
  }
  const { rows } = await db.query(`SELECT is_outsourced FROM giniflow_lab_orders WHERE id = $1`, [
    orderId,
  ]);
  if (!rows.length) throw fail(404, "Order not found");
  if (rows[0].is_outsourced) return advanceSample(orderId, { to: SENT_OUTSIDE, actorId, room }, db);
  const visitId = await inTransaction(db, async (client) => {
    const order = await labOrderFor(client, orderId);
    if (!isDrawn(order.sample_status)) throw fail(409, "Collect the sample first");
    const { rows: sent } = await client.query(
      `UPDATE giniflow_lab_order_tests SET outside_sent_at = NOW(), outside_sent_by = $2
        WHERE lab_order_id = $1 AND lab_route = 'outside' AND outside_sent_at IS NULL
        RETURNING test_name`,
      [orderId, actorId],
    );
    if (!sent.length) throw fail(409, "No test on this order is waiting to be sent outside");
    await writeRouteLog(client, {
      kind: "order",
      ref: orderId,
      action: SENT_OUTSIDE,
      tests: sent.map((row) => row.test_name),
      side: LAB_SIDE.OUTSIDE,
      actorId,
    });
    return order.visit_id;
  });
  forgetOutsidePending();
  if (visitId) publish({ kind: "lab_order", visitId, status: SENT_OUTSIDE });
  return { orderId, sent: true };
}
