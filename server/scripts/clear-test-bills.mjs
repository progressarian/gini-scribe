import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../loadEnv.js";
import pg from "pg";

const MODE = process.argv[2];
const BATCH = 100;
const PAUSE_MS = 400;
const BACKUP_DIR = path.join(
  os.homedir(),
  "gini-backups",
  `bills-${new Date().toISOString().slice(0, 10)}`,
);

if (!["backup", "dry-run", "run"].includes(MODE)) {
  console.log("Usage: node server/scripts/clear-test-bills.mjs backup | dry-run | run");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ids = async (sql, params) => (await client.query(sql, params)).rows.map((row) => row.id);

const BACKUP_TABLES = [
  ["bills", `SELECT * FROM bills`],
  ["bill_lines", `SELECT * FROM bill_lines`],
  ["bill_line_discounts", `SELECT * FROM bill_line_discounts`],
  ["payments", `SELECT * FROM payments WHERE bill_id IS NOT NULL`],
  [
    "billing_requests",
    `SELECT * FROM billing_requests WHERE bill_id IS NOT NULL OR credit_note_id IS NOT NULL`,
  ],
  ["membership_card_uses", `SELECT * FROM membership_card_uses`],
  ["consultant_changes", `SELECT * FROM consultant_changes`],
  ["deposit_entries", `SELECT * FROM deposit_entries`],
];

async function backup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  await client.query("BEGIN READ ONLY");
  for (const [name, sql] of BACKUP_TABLES) {
    const { rows } = await client.query(sql);
    const file = path.join(BACKUP_DIR, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(rows), { mode: 0o600 });
    console.log(`backed up ${String(rows.length).padStart(6)} ${name} → ${file}`);
  }
  await client.query("ROLLBACK");
}

async function nextBatch() {
  const roots = await ids(
    `SELECT id FROM bills WHERE original_bill_id IS NULL ORDER BY created_at, id LIMIT $1`,
    [BATCH],
  );
  if (!roots.length) {
    return ids(`SELECT id FROM bills ORDER BY created_at, id LIMIT $1`, [BATCH]);
  }
  const notes = await ids(`SELECT id FROM bills WHERE original_bill_id = ANY($1::uuid[])`, [roots]);
  return [...notes, ...roots];
}

async function deleteBatch(bills) {
  const counts = {};
  const run = async (label, sql, params) => {
    const { rowCount } = await client.query(sql, params);
    counts[label] = (counts[label] ?? 0) + rowCount;
  };
  await client.query("SET LOCAL statement_timeout = '20s'");
  const payments = await ids(`SELECT id FROM payments WHERE bill_id = ANY($1::uuid[])`, [bills]);
  const requests = await ids(
    `SELECT id FROM billing_requests
      WHERE bill_id = ANY($1::uuid[]) OR credit_note_id = ANY($1::uuid[])`,
    [bills],
  );
  let entries = await ids(
    `SELECT id FROM deposit_entries
      WHERE bill_id = ANY($1::uuid[]) OR payment_id = ANY($2::uuid[]) OR request_id = ANY($3::uuid[])`,
    [bills, payments, requests],
  );
  if (entries.length) {
    entries = await ids(
      `SELECT id FROM deposit_entries WHERE id = ANY($1::uuid[]) OR counter_entry_id = ANY($1::uuid[])`,
      [entries],
    );
    await client.query(`ALTER TABLE deposit_entries DISABLE TRIGGER deposit_entries_append_only`);
    await run(
      "deposit_entries",
      `DELETE FROM deposit_entries WHERE id = ANY($1::uuid[]) AND counter_entry_id IS NOT NULL`,
      [entries],
    );
    await run("deposit_entries", `DELETE FROM deposit_entries WHERE id = ANY($1::uuid[])`, [
      entries,
    ]);
    await client.query(`ALTER TABLE deposit_entries ENABLE TRIGGER deposit_entries_append_only`);
  }
  await run(
    "consultant_changes",
    `DELETE FROM consultant_changes
      WHERE new_bill_id = ANY($1::uuid[]) OR credit_note_id = ANY($1::uuid[])
         OR refund_request_id = ANY($2::uuid[])`,
    [bills, requests],
  );
  await run(
    "membership_card_uses",
    `DELETE FROM membership_card_uses WHERE bill_id = ANY($1::uuid[])`,
    [bills],
  );
  await run("payments", `DELETE FROM payments WHERE id = ANY($1::uuid[])`, [payments]);
  await run(
    "bill_line_discounts",
    `DELETE FROM bill_line_discounts
      WHERE bill_line_id IN (SELECT id FROM bill_lines WHERE bill_id = ANY($1::uuid[]))`,
    [bills],
  );
  await run(
    "bill_lines",
    `DELETE FROM bill_lines WHERE bill_id = ANY($1::uuid[]) AND credited_line_id IS NOT NULL`,
    [bills],
  );
  await run("bill_lines", `DELETE FROM bill_lines WHERE bill_id = ANY($1::uuid[])`, [bills]);
  await client.query(
    `UPDATE bill_lines SET repeat_request_id = NULL WHERE repeat_request_id = ANY($1::uuid[])`,
    [requests],
  );
  await run("billing_requests", `DELETE FROM billing_requests WHERE id = ANY($1::uuid[])`, [
    requests,
  ]);
  await client.query(
    `UPDATE bills SET replaced_by_bill_id = NULL WHERE replaced_by_bill_id = ANY($1::uuid[])`,
    [bills],
  );
  await run(
    "bills",
    `DELETE FROM bills WHERE id = ANY($1::uuid[]) AND original_bill_id IS NOT NULL`,
    [bills],
  );
  await run("bills", `DELETE FROM bills WHERE id = ANY($1::uuid[])`, [bills]);
  return counts;
}

async function clear(dryRun) {
  const total = Number((await client.query(`SELECT count(*) FROM bills`)).rows[0].count);
  console.log(`${total} bills to delete${dryRun ? " (dry run: one batch, rolled back)" : ""}`);
  const done = {};
  let batchNo = 0;
  for (;;) {
    await client.query("BEGIN");
    try {
      const bills = await nextBatch();
      if (!bills.length) {
        await client.query("ROLLBACK");
        break;
      }
      const counts = await deleteBatch(bills);
      if (dryRun) {
        await client.query("ROLLBACK");
        console.log("dry run batch would delete", JSON.stringify(counts));
        return;
      }
      await client.query("COMMIT");
      batchNo += 1;
      for (const [key, value] of Object.entries(counts)) done[key] = (done[key] ?? 0) + value;
      console.log(
        `batch ${batchNo}: ${JSON.stringify(counts)} — bills deleted so far ${done.bills}`,
      );
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`stopped on batch ${batchNo + 1}: ${error.message}`);
      process.exitCode = 1;
      break;
    }
    await sleep(PAUSE_MS);
  }
  console.log("totals", JSON.stringify(done));
  const left = Number((await client.query(`SELECT count(*) FROM bills`)).rows[0].count);
  console.log(`bills left: ${left}`);
}

await client.connect();
try {
  if (MODE === "backup") await backup();
  else await clear(MODE === "dry-run");
} finally {
  await client.end();
}
