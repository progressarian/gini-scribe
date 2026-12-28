import "../loadEnv.js";
const { default: pool } = await import("../config/db.js");
const { restoreTest } = await import("../services/giniflow/testRestore.js");

const APPLY = process.argv.includes("--apply");
const TARGETS = [
  { fileNo: "P_183077", test: "Fundus", orderId: "88582805-11d1-4dbe-9f1e-9305e0ea9eed" },
  { fileNo: "P_183077", test: "VPT", orderId: "ed8e0e42-672a-43a7-9e45-a4b22ce5a75f" },
  { fileNo: "P_182812", test: "Fundus", orderId: "048f04d6-8dd4-435e-9fd6-841b69fd98e7" },
  { fileNo: "P_182812", test: "VPT", orderId: "24c5a98f-bb30-492e-b470-6904b3cd1221" },
];

const CHECK_SQL = `
  SELECT p.file_no, c.test_name, c.restored_at, c.price::int AS price, c.payment_status,
         v.current_status,
         EXISTS (SELECT 1 FROM giniflow_lab_orders o
                   JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
                  WHERE o.visit_id = c.visit_id AND t.test_name = c.test_name
                    AND o.sample_status <> 'cancelled' AND t.status <> 'cancelled') AS already_active
    FROM giniflow_test_cancellations c
    JOIN patients p ON p.id = c.patient_id
    JOIN giniflow_visits v ON v.id = c.visit_id
   WHERE c.order_id = $1`;

const STATE_SQL = `
  SELECT o.sample_status, o.payment_status, o.amount_total, v.current_status,
         (SELECT string_agg(s.status, ',') FROM giniflow_visit_steps s
           WHERE s.visit_id = v.id AND s.step_catalog_id = $2) AS step
    FROM giniflow_lab_orders o JOIN giniflow_visits v ON v.id = o.visit_id
   WHERE o.id = $1`;

let failed = false;
for (const target of TARGETS) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '15s'");
    const { rows } = await client.query(CHECK_SQL, [target.orderId]);
    const [row] = rows;
    if (rows.length !== 1 || row.file_no !== target.fileNo || row.test_name !== target.test)
      throw new Error(`${target.orderId} is not ${target.fileNo} ${target.test}`);
    if (row.price !== 0 || row.payment_status !== "paid") throw new Error("not a paid combo test");
    if (row.restored_at || row.already_active) {
      console.log(`skip ${target.fileNo} ${target.test}: already active`);
      await client.query("ROLLBACK");
      continue;
    }
    const done = await restoreTest(
      { orderId: target.orderId, station: "machine_room", actorId: null, actorRole: "system" },
      client,
    );
    const { rows: state } = await client.query(STATE_SQL, [
      target.orderId,
      target.test.toLowerCase(),
    ]);
    await client.query(APPLY ? "COMMIT" : "ROLLBACK");
    console.log(APPLY ? "restored" : "dry run", target.fileNo, target.test, {
      visitWas: row.current_status,
      ...state[0],
      billLines: done.billLines,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(`stopped at ${target.fileNo} ${target.test}: ${error.message}`);
    failed = true;
    break;
  } finally {
    client.release();
  }
}
await pool.end();
process.exit(failed ? 1 : 0);
