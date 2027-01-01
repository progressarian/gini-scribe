import pool from "../../config/db.js";
import { UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import { HELD_ORDER_SQL } from "../giniflow/cancelHold.js";
import { IST_TODAY } from "../giniflow/istDay.js";
import { cancelTest } from "../giniflow/testCancel.js";
import { lockVisitOfOrder } from "../giniflow/visitGate.js";
import { writeAudit } from "./audit.js";
import { auditFields } from "./common.js";
import { updateItem } from "./serviceItems.js";
import { catalogTestsFor } from "./testMatch.js";
import { inTransaction } from "./transaction.js";

const MOVED_NOTE = "Moved out of the lab in Settings → Services; the charge stays on the bill";

const OPEN_TESTS_SQL = `
  SELECT t.id AS test_id, t.test_name, o.id AS order_id, o.case_no,
         o.sample_status = ANY($1::text[]) AND o.sample_status <> 'drawing'
           AND NOT ${HELD_ORDER_SQL("o")} AS removable
    FROM giniflow_lab_orders o
    JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
    JOIN giniflow_visits v ON v.id = o.visit_id
   WHERE o.kind = 'lab' AND o.urgency = 'today' AND v.visit_date = ${IST_TODAY}
     AND o.sample_status NOT IN ('cancelled', 'results_ready', 'uploaded')
   ORDER BY o.created_at, t.test_name`;

async function linkedLabTest(db, itemId) {
  const { rows } = await db.query(
    `SELECT c.id FROM service_items i
       JOIN giniflow_test_catalog c ON c.id = i.test_catalog_id AND c.category = 'lab'
      WHERE i.id = $1 AND i.kind = 'test'`,
    [itemId],
  );
  return rows[0]?.id ?? null;
}

async function openTestsOf(db, catalogId) {
  const { rows } = await db.query(OPEN_TESTS_SQL, [UNDRAWN_SAMPLE_STATUSES]);
  const catalogOf = await catalogTestsFor(
    db,
    rows.map((row) => row.test_name),
  );
  return rows.filter((row) => catalogOf.get(row.test_name) === catalogId);
}

async function keepCharge(client, orderId, itemId, ctx) {
  const { rows } = await client.query(
    `UPDATE bill_lines l
        SET lab_order_id = NULL, source = 'added', updated_at = NOW(), updated_by = $3
       FROM bills b
      WHERE b.id = l.bill_id AND b.status IN ('draft', 'final') AND l.is_live
        AND l.lab_order_id = $1 AND l.service_item_id = $2
      RETURNING l.id`,
    [orderId, itemId, ctx?.actorId ?? null],
  );
  for (const { id } of rows) {
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: id,
      action: "update",
      before: { lab_order_id: orderId },
      after: { lab_order_id: null, source: "added", reason: MOVED_NOTE },
      ...auditFields(ctx),
    });
  }
}

const takeOffLab = (test, itemId, ctx, db) =>
  inTransaction(async (client) => {
    await lockVisitOfOrder(client, test.order_id);
    await keepCharge(client, test.order_id, itemId, ctx);
    await cancelTest(
      {
        target: { orderId: test.order_id, testId: test.test_id },
        reason: "other",
        note: MOVED_NOTE,
        source: "reception",
        skipRefund: true,
        actorId: ctx?.actorId ?? null,
        actorRole: ctx?.role ?? null,
      },
      client,
    );
  }, db);

export async function updateItemAndLab(id, input, ctx, db = pool) {
  const catalogId = input?.kind && input.kind !== "test" ? await linkedLabTest(db, id) : null;
  const open = catalogId ? await openTestsOf(db, catalogId) : [];
  const item = await updateItem(id, input, ctx, db);
  if (!catalogId) return item;
  const lab = { removed: 0, kept: 0 };
  for (const test of open) {
    if (!test.removable) {
      lab.kept += 1;
      continue;
    }
    try {
      await takeOffLab(test, id, ctx, db);
      lab.removed += 1;
    } catch (error) {
      console.warn(`[item lab move] order ${test.order_id} kept in the lab:`, error.message);
      lab.kept += 1;
    }
  }
  return { ...item, lab };
}
