import pool from "../../config/db.js";

export async function appointmentOrderedTests(appointmentId, db = pool) {
  if (!appointmentId) return [];
  const { rows } = await db.query(
    `SELECT t.test_name AS name
       FROM giniflow_visits v
       JOIN giniflow_visits ov ON ov.patient_id = v.patient_id
       JOIN giniflow_lab_orders o ON o.visit_id = ov.id
       JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
      WHERE v.appointment_id = $1
        AND btrim(COALESCE(t.test_name, '')) <> ''
        AND (
          (ov.id = v.id AND o.urgency IS DISTINCT FROM 'next_visit')
          OR (o.urgency = 'tomorrow' AND ov.visit_date = v.visit_date - 1)
        )
      GROUP BY t.test_name
      ORDER BY MIN(o.created_at), t.test_name`,
    [appointmentId],
  );
  return rows.map((r) => ({ name: r.name, urgency: "today" }));
}
