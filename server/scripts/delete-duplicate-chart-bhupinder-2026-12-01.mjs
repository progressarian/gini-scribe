import "../loadEnv.js";
import pool from "../config/db.js";
import { writeAudit } from "../services/billing/audit.js";

const APPLY = process.argv.includes("--apply");

const DUPLICATE = { patientId: 54079, fileNo: "1", appointmentId: 114741 };
const DUPLICATE_VISIT = "85644289-fd01-42bd-99c1-346f81f20a65";
const REAL = { patientId: 60129, fileNo: "P_182661" };

const fail = (message) => {
  throw new Error(message);
};

const client = await pool.connect();
try {
  await client.query("BEGIN");

  const { rows: charts } = await client.query(
    `SELECT id, name, file_no, health_id, right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) AS phone10
       FROM patients WHERE id = ANY($1) FOR UPDATE`,
    [[DUPLICATE.patientId, REAL.patientId]],
  );
  const dup = charts.find((c) => c.id === DUPLICATE.patientId);
  const real = charts.find((c) => c.id === REAL.patientId);
  if (!dup) fail("duplicate chart is already gone");
  if (!real || real.file_no !== REAL.fileNo) fail("real chart not found");
  if (dup.file_no !== DUPLICATE.fileNo || dup.health_id) fail("duplicate chart changed; stopping");
  if (dup.phone10 !== real.phone10) fail("phone numbers differ; stopping");

  const { rows: bills } = await client.query(
    `SELECT b.*, (SELECT count(*)::int FROM bill_lines l WHERE l.bill_id = b.id) AS lines,
            (SELECT count(*)::int FROM payments p WHERE p.bill_id = b.id) AS pays
       FROM bills b WHERE b.patient_id = $1 FOR UPDATE`,
    [dup.id],
  );
  if (bills.some((b) => b.status !== "draft" || b.lines || b.pays || Number(b.paid_amount) > 0)) {
    fail("duplicate chart has a real bill or payment; stopping");
  }
  const { rows: orders } = await client.query(
    `SELECT id FROM giniflow_lab_orders
      WHERE visit_id = $1 AND (amount_paid > 0 OR payment_status <> 'pending')`,
    [DUPLICATE_VISIT],
  );
  if (orders.length) fail("duplicate visit has a paid lab order; stopping");

  for (const bill of bills) {
    await client.query(`DELETE FROM bills WHERE id = $1`, [bill.id]);
    await writeAudit(client, {
      entity: "bills",
      entityId: bill.id,
      action: "delete",
      before: bill,
      after: {
        removed: true,
        reason: `duplicate chart ${dup.file_no} merged into ${real.file_no}`,
      },
    });
  }

  const counts = { "draft bills": bills.length };
  const remove = async (label, sql, params) => {
    counts[label] = (await client.query(sql, params)).rowCount;
  };
  await remove("giniflow vitals", `DELETE FROM giniflow_vitals WHERE patient_id = $1`, [dup.id]);
  await remove("floor visit", `DELETE FROM giniflow_visits WHERE patient_id = $1`, [dup.id]);
  await remove("vitals", `DELETE FROM vitals WHERE patient_id = $1`, [dup.id]);
  await remove("appointment", `DELETE FROM appointments WHERE patient_id = $1`, [dup.id]);
  await remove("patient chart", `DELETE FROM patients WHERE id = $1`, [dup.id]);

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} — ${dup.name} UHID ${dup.file_no} (#${dup.id})`);
  console.table(counts);

  if (APPLY) {
    await client.query("COMMIT");
    console.log("Deleted.");
  } else {
    await client.query("ROLLBACK");
    console.log("Rolled back. Re-run with --apply to delete.");
  }
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Stopped:", error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
