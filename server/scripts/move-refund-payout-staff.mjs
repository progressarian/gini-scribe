import "../loadEnv.js";
import pool from "../config/db.js";
import { writeAudit } from "../services/billing/audit.js";
import { SHIFT_SQL, shape } from "../services/billing/cashShifts.js";

const option = (name) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const creditNoteNo = option("credit-note");
const amount = Number(option("amount"));
const from = Number(option("from"));
const to = Number(option("to"));
const apply = process.argv.includes("--apply");
const REASON = "Cash refund paid out under the wrong login, moved to the right receptionist";

if (!creditNoteNo || !(amount > 0) || !Number.isInteger(from) || !Number.isInteger(to)) {
  console.error(
    "Usage: --credit-note=<no> --amount=<rupees> --from=<staff id> --to=<staff id> [--apply]",
  );
  process.exit(1);
}

const only = (rows, what) => {
  if (rows.length !== 1) throw new Error(`Expected one ${what}, found ${rows.length}`);
  return rows[0];
};

const client = await pool.connect();

const drawer = async (shiftId) => {
  const { rows } = await client.query(`${SHIFT_SQL} WHERE s.id = $1`, [shiftId]);
  return shape(rows[0]).expected_cash;
};

try {
  await client.query("BEGIN");
  await client.query("SET LOCAL statement_timeout = '15s'");
  const staff = only(
    (await client.query("SELECT id, name FROM doctors WHERE id = $1 AND is_active", [to])).rows,
    "active staff account",
  );
  const before = only(
    (
      await client.query(
        `SELECT p.id, p.received_by, p.shift_id, p.received_at
           FROM payments p JOIN bills b ON b.id = p.bill_id
          WHERE b.bill_no = $1 AND b.bill_type = 'credit_note' AND p.direction = 'out'
            AND p.mode = 'cash' AND p.voided_at IS NULL AND p.shift_id IS NULL
            AND p.received_by = $2 AND p.amount = $3
          FOR UPDATE OF p`,
        [creditNoteNo, from, amount],
      )
    ).rows,
    "matching cash refund",
  );
  const shift = only(
    (
      await client.query(
        `SELECT id FROM cash_shifts
          WHERE user_id = $1 AND closed_at IS NULL AND opened_at <= $2 FOR UPDATE`,
        [to, before.received_at],
      )
    ).rows,
    "open shift",
  );
  const cashBefore = await drawer(shift.id);
  const { rows } = await client.query(
    `UPDATE payments SET received_by = $2, shift_id = $3, updated_at = NOW()
      WHERE id = $1 RETURNING received_by, shift_id`,
    [before.id, to, shift.id],
  );
  await writeAudit(client, {
    entity: "payments",
    entityId: before.id,
    action: "update",
    before: { received_by: before.received_by, shift_id: before.shift_id },
    after: { ...rows[0], reason: REASON },
  });
  const cashAfter = await drawer(shift.id);
  if (cashAfter < 0) throw new Error(`${staff.name}'s drawer would go below zero`);
  await client.query(apply ? "COMMIT" : "ROLLBACK");
  console.log(
    `${apply ? "moved" : "would move"} ${creditNoteNo} ₹${amount} to ${staff.name}; expected cash ₹${cashBefore} → ₹${cashAfter}`,
  );
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
