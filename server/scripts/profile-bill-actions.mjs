import "../loadEnv.js";
import pool from "../config/db.js";
import { closePool, dryRunPool, printRun } from "./dryRunPool.mjs";
import * as bills from "../services/billing/bills.js";
import { addBillLine, removeBillLine } from "../services/billing/billConsultantVisit.js";

const billId = process.argv[2];
const actorId = Number(process.argv[3]) || null;
const only = process.argv[4] || "";
if (!billId) {
  console.error("usage: node scripts/profile-bill-actions.mjs <draftBillId> [actorId] [action]");
  process.exit(1);
}

const ctx = { actorId, role: "admin" };

async function inputs() {
  const { rows: lines } = await pool.query(
    `SELECT l.id, COALESCE(i.allow_quantity, FALSE) AS allow_quantity, l.quantity, i.kind
       FROM bill_lines l LEFT JOIN service_items i ON i.id = l.service_item_id
      WHERE l.bill_id = $1 AND l.is_live ORDER BY l.line_no`,
    [billId],
  );
  const { rows: items } = await pool.query(
    `SELECT i.id FROM service_items i
      WHERE i.is_active AND i.kind = 'procedure' AND i.base_price > 0
        AND NOT EXISTS (SELECT 1 FROM bill_lines l
                         WHERE l.bill_id = $1 AND l.is_live AND l.service_item_id = i.id)
      ORDER BY i.id LIMIT 1`,
    [billId],
  );
  const plain = lines.filter((line) => line.kind !== "consultation");
  return {
    item: items[0]?.id ?? null,
    countable: lines.find((line) => line.allow_quantity) ?? null,
    removable: plain[plain.length - 1] ?? null,
  };
}

async function profile(name, action) {
  if (only && only !== name) return;
  for (const run of [1, 2]) {
    const log = [];
    const startedAt = performance.now();
    let failure = "";
    try {
      await action(dryRunPool(log));
    } catch (error) {
      failure = ` (refused: ${error.message})`;
    }
    if (run === 2) printRun(`${name}${failure}`, log, performance.now() - startedAt);
  }
}

try {
  const found = await inputs();
  if (found.item) {
    await profile("add-line", (db) => addBillLine(billId, { item_id: found.item }, ctx, db));
  }
  if (found.countable) {
    await profile("change-quantity", (db) =>
      bills.changeQuantity(
        billId,
        found.countable.id,
        { quantity: Number(found.countable.quantity) + 1 },
        ctx,
        db,
      ),
    );
  }
  if (found.removable) {
    await profile("remove-line", (db) =>
      removeBillLine(billId, found.removable.id, { reason: "Profiling dry run" }, ctx, db),
    );
  }
  await profile("save-draft", (db) => bills.saveDraft(billId, ctx, db));
} finally {
  await closePool();
}
