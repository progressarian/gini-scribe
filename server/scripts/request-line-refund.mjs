import "../loadEnv.js";
import pool from "../config/db.js";
import { requestLineRefund } from "../services/billing/billingRequests.js";

const APPLY = process.argv.includes("--apply");
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const lineIds = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const reasonCode = option("reason") || "billed_by_mistake";
const note = option("note") || null;
if (!lineIds.length) {
  console.error(
    "Usage: node scripts/request-line-refund.mjs <bill_line_id>... [--reason=billed_by_mistake] [--note=...] [--apply]",
  );
  process.exit(1);
}

const client = await pool.connect();
try {
  await client.query("BEGIN");
  const request = await requestLineRefund(
    { line_ids: lineIds, reason_code: reasonCode, note },
    { system: true, actorId: null, role: "admin" },
    client,
  );
  console.log("Refund request:", {
    id: request.id,
    status: request.status,
    bill_no: request.bill_no,
    lines: request.refund_lines,
    message: request.message,
  });
  if (APPLY) {
    await client.query("COMMIT");
    console.log("Saved — waiting for admin approval.");
  } else {
    await client.query("ROLLBACK");
    console.log("Dry run — nothing saved. Add --apply to save.");
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
