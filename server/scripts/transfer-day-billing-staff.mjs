import "../loadEnv.js";
import pool from "../config/db.js";
import { TAKE_MODES } from "../services/billing/cashShifts.js";
import { writeAuditMany } from "../services/billing/audit.js";

const option = (name) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const from = Number(option("from"));
const to = Number(option("to"));
const day = option("day");
const apply = process.argv.includes("--apply");
const BATCH = 100;
const SHIFT_MODES = TAKE_MODES.map((mode) => `'${mode}'`).join(", ");
const REASON = "Billed under the wrong login, moved to the right receptionist";

if (!Number.isInteger(from) || !Number.isInteger(to) || !/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) {
  console.error("Usage: --from=<staff id> --to=<staff id> --day=YYYY-MM-DD [--apply]");
  process.exit(1);
}

const onDay = (column) =>
  `${column} >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
   AND ${column} < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;

const TABLES = [
  {
    entity: "payments",
    where: `received_by = $1 AND ${onDay("received_at")}`,
    fields: ["received_by", "shift_id"],
    set: `received_by = $2, shift_id = CASE WHEN t.mode IN (${SHIFT_MODES}) THEN COALESCE(t.shift_id, (
            SELECT s.id FROM cash_shifts s
             WHERE s.user_id = $2 AND s.closed_at IS NULL AND s.opened_at <= t.received_at)) END`,
  },
  {
    entity: "bills",
    where: `(finalised_by = $1 AND ${onDay("finalised_at")})
            OR (created_by = $1 AND ${onDay("created_at")})`,
    fields: ["created_by", "finalised_by"],
    set: `created_by = CASE WHEN t.created_by = $3 THEN $2 ELSE t.created_by END,
          finalised_by = CASE WHEN t.finalised_by = $3 THEN $2 ELSE t.finalised_by END`,
    usesFrom: true,
  },
];

const pick = (row, fields) => Object.fromEntries(fields.map((field) => [field, row[field]]));

async function moveBatch(client, table) {
  const columns = ["id", ...table.fields].join(", ");
  const { rows: before } = await client.query(
    `SELECT ${columns} FROM ${table.entity} WHERE ${table.where} ORDER BY id LIMIT ${BATCH} FOR UPDATE`,
    [from, day],
  );
  if (!before.length) return 0;
  const params = [before.map((row) => row.id), to];
  if (table.usesFrom) params.push(from);
  const { rows: after } = await client.query(
    `UPDATE ${table.entity} t SET ${table.set} WHERE t.id = ANY($1)
     RETURNING ${columns}`,
    params,
  );
  const previous = new Map(before.map((row) => [row.id, row]));
  await writeAuditMany(
    client,
    after.map((row) => ({
      entity: table.entity,
      entityId: String(row.id),
      action: "update",
      before: pick(previous.get(row.id), table.fields),
      after: { ...pick(row, table.fields), reason: REASON },
    })),
  );
  return after.length;
}

const client = await pool.connect();
try {
  const { rows: staff } = await client.query(
    "SELECT id, name, role FROM doctors WHERE id = ANY($1) AND is_active",
    [[from, to]],
  );
  if (staff.length !== 2) throw new Error("Both staff accounts must exist and be active");
  console.table(staff);
  for (const table of TABLES) {
    let moved;
    do {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '15s'");
      moved = await moveBatch(client, table);
      await client.query(apply ? "COMMIT" : "ROLLBACK");
      console.log(`${apply ? "moved" : "would move"} ${moved} ${table.entity}`);
    } while (apply && moved === BATCH);
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
