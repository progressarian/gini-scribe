import pool from "../../config/db.js";
import { moveVisitToChiefIn } from "../giniflow/reassign.js";
import { syncConsultsSafely } from "../giniflow/visitConsults.js";
import { setConsultant } from "./bills.js";
import { inTransaction } from "./transaction.js";

export async function changeBillConsultant(billId, input, ctx, db = pool) {
  const bill = await inTransaction(async (client) => {
    await client.query(
      `SELECT v.id FROM giniflow_visits v JOIN bills b ON b.visit_id = v.id
        WHERE b.id::text = $1 FOR UPDATE OF v`,
      [String(billId)],
    );
    const changed = await setConsultant(billId, input, ctx, client);
    const moved = changed.visit_id
      ? await moveVisitToChiefIn(client, changed.visit_id, Number(input.consultant_id), ctx)
      : false;
    return { ...changed, visit_moved_to_chief: moved };
  }, db);
  if (bill.visit_moved_to_chief) await syncConsultsSafely({ visitId: bill.visit_id }, db);
  return bill;
}
