import "../loadEnv.js";
import pool from "../config/db.js";
import { writeAudit } from "../services/billing/audit.js";

const [paymentId, fromId, toId, mode] = process.argv.slice(2);
const commit = mode === "--commit";
const from = Number(fromId);
const to = Number(toId);

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const { rows } = await client.query(
    `UPDATE payments SET received_by = $3, updated_at = NOW()
      WHERE id = $1 AND received_by = $2 AND direction = 'out' AND voided_at IS NULL
      RETURNING id, bill_id, direction, mode, amount, received_by, shift_id`,
    [paymentId, from, to],
  );
  if (rows.length !== 1) throw new Error(`Expected 1 payout to change, matched ${rows.length}`);
  await writeAudit(client, {
    entity: "payments",
    entityId: paymentId,
    action: "update",
    before: { received_by: from },
    after: {
      received_by: to,
      reason: "Payout was handed over by this person, recorded from another login",
    },
  });
  console.log(commit ? "COMMITTED" : "DRY RUN (rolled back)", rows[0]);
  await client.query(commit ? "COMMIT" : "ROLLBACK");
} catch (error) {
  await client.query("ROLLBACK");
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
