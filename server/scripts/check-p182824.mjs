import "../loadEnv.js";
const { default: pool } = await import("../config/db.js");
const client = await pool.connect();
const show = async (label, sql, params) => {
  const { rows } = await client.query(sql, params);
  console.log(`\n## ${label} (${rows.length})`);
  for (const row of rows) console.log(JSON.stringify(row));
  return rows;
};
try {
  await client.query("BEGIN READ ONLY");
  const patients = await show(
    "patients",
    `SELECT id, name, file_no, health_id, phone, age, sex, dob, created_at FROM patients
      WHERE file_no = 'P_182824' OR phone LIKE '%9779139141'`,
  );
  const ids = patients.map((p) => p.id);
  await show("doctors", `SELECT id, name, role, is_active FROM doctors WHERE name ILIKE '%beant%'`);
  await show(
    "appointments",
    `SELECT * FROM appointments WHERE patient_id = ANY($1) OR file_no = 'P_182824' ORDER BY appointment_date`,
    [ids],
  );
  await show("consultations", `SELECT * FROM consultations WHERE patient_id = ANY($1)`, [ids]);
  await show("diagnoses", `SELECT * FROM diagnoses WHERE patient_id = ANY($1)`, [ids]);
  await show(
    "medications",
    `SELECT id, name, dose, frequency, timing, is_active, source, started_date, consultation_id, appointment_id FROM medications WHERE patient_id = ANY($1)`,
    [ids],
  );
  await show("giniflow_visits", `SELECT * FROM giniflow_visits WHERE patient_id = ANY($1)`, [ids]);
} finally {
  await client.query("ROLLBACK").catch(() => {});
  client.release();
  await pool.end();
}
