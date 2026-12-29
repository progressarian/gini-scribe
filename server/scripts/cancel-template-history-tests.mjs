import "../loadEnv.js";
import pool from "../config/db.js";
import { cancelTest } from "../services/giniflow/testCancel.js";

const commit = process.argv.includes("--commit");
const fileNos = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const NOTE = "Added automatically by the New Appt template — not ordered by a doctor, no history";

const FIND_SQL = `
  SELECT p.file_no, v.id AS visit_id, v.current_status, o.id AS order_id, t.test_name
    FROM giniflow_visits v
    JOIN patients p ON p.id = v.patient_id
    JOIN giniflow_lab_orders o ON o.visit_id = v.id
    JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
    JOIN giniflow_visit_steps s
      ON s.visit_id = v.id AND s.source = 'template' AND s.created_at = o.created_at
     AND s.step_catalog_id = lower(t.test_name)
   WHERE p.file_no = ANY($1)
     AND v.visit_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
     AND s.step_catalog_id IN ('abi', 'vpt', 'fundus')
     AND o.kind = 'machine' AND o.payment_status = 'pending' AND o.amount_paid = 0
     AND o.sample_status = 'payment_pending' AND t.status = 'ordered'
     AND NOT EXISTS (SELECT 1 FROM bill_lines l WHERE l.lab_order_id = o.id AND l.is_live)
     AND NOT EXISTS (SELECT 1 FROM documents d
                      WHERE d.patient_id = p.id AND d.doc_type IN ('abi', 'vpt', 'eye'))
     AND NOT EXISTS (SELECT 1 FROM lab_results r
                      WHERE r.patient_id = p.id
                        AND COALESCE(r.canonical_name, r.test_name) ~* '^(abi|vpt|fundus)')
   ORDER BY p.file_no, t.test_name`;

async function cancelForVisit(rows) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '15s'");
    for (const row of rows) {
      const result = await cancelTest(
        {
          target: { orderId: row.order_id },
          reason: "billed_by_mistake",
          note: NOTE,
          source: "reception",
          stationLabel: "reception",
          expectKind: "machine",
          actorId: null,
          actorRole: "system",
        },
        client,
      );
      if (result.refunds?.length || result.billedLines?.length)
        throw new Error(`${row.file_no} ${row.test_name} touches a bill — stopped`);
    }
    const { rows: after } = await client.query(
      `SELECT v.current_status,
              (SELECT count(*)::int FROM giniflow_lab_orders o
                WHERE o.visit_id = v.id AND o.kind = 'machine'
                  AND o.sample_status <> 'cancelled') AS machine_orders,
              (SELECT string_agg(s.step_catalog_id || ':' || s.status, ', ' ORDER BY s.step_order)
                 FROM giniflow_visit_steps s WHERE s.visit_id = v.id) AS steps
         FROM giniflow_visits v WHERE v.id = $1`,
      [rows[0].visit_id],
    );
    await client.query(commit ? "COMMIT" : "ROLLBACK");
    console.log(
      `${commit ? "cancelled" : "would cancel"} ${rows[0].file_no}: ${rows.map((r) => r.test_name).join(", ")}`,
    );
    console.log(`  status ${rows[0].current_status} → ${after[0].current_status}`);
    console.log(`  machine orders left ${after[0].machine_orders}; steps ${after[0].steps}`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

try {
  if (!fileNos.length) throw new Error("Give the patient file numbers");
  const { rows } = await pool.query(FIND_SQL, [fileNos]);
  console.log(`${rows.length} order(s) found`);
  for (const visitId of new Set(rows.map((r) => r.visit_id)))
    await cancelForVisit(rows.filter((r) => r.visit_id === visitId));
} catch (error) {
  console.error(`stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
