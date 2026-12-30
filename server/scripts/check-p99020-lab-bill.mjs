import "../loadEnv.js";
const { default: pool } = await import("../config/db.js");
const { getLabQueue } = await import("../services/giniflow/labStation.js");
const { LAB_ONLY_DOCTOR, LAB_ONLY_JOURNEY_SQL, labOnlyPredicate } =
  await import("../services/giniflow/labOnlyVisits.js");
const { CHECKED_IN_SQL } = await import("../services/giniflow/stepSql.js");

const FILE_NO = process.argv[2] || "P_99020";
const BILL_NO = process.argv[3] || "OPD/2627-22431";

const client = await pool.connect();
const show = async (label, sql, params) => {
  const { rows } = await client.query(sql, params);
  console.log(`\n## ${label} (${rows.length})`);
  for (const row of rows) console.log(JSON.stringify(row));
  return rows;
};
try {
  await client.query("BEGIN READ ONLY");
  await show("now", `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::text AS ist_now`);
  const patients = await show(
    "patients",
    `SELECT id, name, file_no, health_id, is_blocked FROM patients WHERE file_no = $1`,
    [FILE_NO],
  );
  const bills = await show(
    "bills",
    `SELECT b.id, b.bill_no, b.bill_type, b.status, b.patient_id, b.visit_id, b.appointment_id,
            b.bill_date::text, b.scheme_code, b.pay_later, b.actual_amount, b.discount_amount,
            b.patient_payable, b.claim_amount, b.paid_amount, b.finalised_at, b.created_at,
            b.original_bill_id
       FROM bills b
      WHERE b.bill_no = $1 OR b.patient_id = ANY($2::int[])
      ORDER BY b.created_at`,
    [BILL_NO, patients.map((p) => p.id)],
  );
  const bill = bills.find((b) => b.bill_no === BILL_NO);
  if (!bill) {
    console.log(`\nBill ${BILL_NO} not found`);
  } else {
    await show(
      "bill lines",
      `SELECT l.line_no, l.bill_name, l.source, l.is_live, l.lab_order_id, l.group_code,
              l.subgroup_code, l.item_code, l.quantity, l.rate, l.patient_payable, l.claim_amount,
              i.kind AS item_kind, i.is_outsourced, t.test_name AS catalog_test,
              t.category AS catalog_category,
              EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id) AS credited
         FROM bill_lines l
         LEFT JOIN service_items i ON i.id = l.service_item_id
         LEFT JOIN giniflow_test_catalog t ON t.id = i.test_catalog_id
        WHERE l.bill_id = $1
        ORDER BY l.line_no`,
      [bill.id],
    );
    await show(
      "payments",
      `SELECT to_jsonb(pm) - 'reference_enc' AS payment FROM payments pm WHERE pm.bill_id = $1
        ORDER BY pm.created_at`,
      [bill.id],
    );
    await show(
      "visit",
      `SELECT v.id, v.visit_date::text, v.current_status, v.assigned_doctor_id, v.appointment_id,
              v.created_at, d.name AS assigned_doctor,
              ${CHECKED_IN_SQL("v")} AS checked_in,
              ${labOnlyPredicate("v", "$2")} AS lab_only_booking,
              ${LAB_ONLY_JOURNEY_SQL("v")} AS lab_only_journey
         FROM giniflow_visits v
         LEFT JOIN doctors d ON d.id = v.assigned_doctor_id
        WHERE v.id = $1`,
      [bill.visit_id, LAB_ONLY_DOCTOR],
    );
    await show(
      "visit steps",
      `SELECT s.step_order, s.step_catalog_id, s.status, s.started_at, s.completed_at
         FROM giniflow_visit_steps s WHERE s.visit_id = $1 ORDER BY s.step_order`,
      [bill.visit_id],
    );
    await show(
      "visit events",
      `SELECT e.status, e.occurred_at, e.actor_role, e.meta
         FROM giniflow_visit_events e WHERE e.visit_id = $1 ORDER BY e.occurred_at`,
      [bill.visit_id],
    );
    const orders = await show(
      "lab orders on the visit",
      `SELECT o.id, o.case_no, o.kind, o.urgency, o.sample_status, o.payment_status,
              o.amount_total, o.amount_paid, o.is_outsourced, o.created_at, o.updated_at
         FROM giniflow_lab_orders o WHERE o.visit_id = $1 ORDER BY o.created_at`,
      [bill.visit_id],
    );
    await show(
      "lab order tests",
      `SELECT lt.lab_order_id, lt.test_name, lt.status, lt.price, lt.lab_route
         FROM giniflow_lab_order_tests lt WHERE lt.lab_order_id = ANY($1::uuid[])
        ORDER BY lt.lab_order_id, lt.test_name`,
      [orders.map((o) => o.id)],
    );
    await show(
      "lab order events",
      `SELECT e.lab_order_id, e.track, e.status, e.occurred_at, e.actor_role, e.meta
         FROM giniflow_lab_order_events e WHERE e.lab_order_id = ANY($1::uuid[])
        ORDER BY e.occurred_at`,
      [orders.map((o) => o.id)],
    );
    await show(
      "appointments that day",
      `SELECT a.id, a.appointment_date::text, a.doctor_name, a.status, a.visit_type
         FROM appointments a
        WHERE a.patient_id = $1 AND a.appointment_date = $2::date`,
      [bill.patient_id, bill.bill_date],
    );
    await show(
      "lab cases that day",
      `SELECT lc.case_no, lc.case_date::text, lc.patient_id, lc.test_names,
              to_jsonb(lc) - 'raw_list_json' - 'raw_detail_json' - 'test_names' AS rest
         FROM lab_cases lc
         JOIN giniflow_visits v ON v.id = $1
         JOIN patients p ON p.id = v.patient_id
        WHERE lc.case_date = v.visit_date
          AND (lc.patient_id = v.patient_id
               OR (lc.patient_id IS NULL
                   AND lc.raw_list_json->'patient'->>'healthray_uid' = p.file_no))`,
      [bill.visit_id],
    );
    const { rows: day } = await client.query(
      `SELECT visit_date::text AS day FROM giniflow_visits WHERE id = $1`,
      [bill.visit_id],
    );
    const queue = await getLabQueue(day[0].day, FILE_NO, client);
    console.log(`\n## lab queue for ${day[0].day} searched by ${FILE_NO}`);
    for (const [key, value] of Object.entries(queue)) {
      if (Array.isArray(value)) {
        console.log(`${key}: ${value.length}`);
        for (const row of value)
          console.log(
            "  ",
            JSON.stringify({
              source: row.source,
              name: row.name,
              stage: row.stage?.label ?? row.stage,
              sampleStatus: row.sampleStatus,
              blockedReason: row.blockedReason,
              tests: (row.tests || []).map((t) => t.name ?? t),
            }),
          );
      }
    }
  }
} finally {
  await client.query("ROLLBACK").catch(() => {});
  client.release();
  await pool.end();
}
