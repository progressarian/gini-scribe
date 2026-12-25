import { test, expect, request } from "@playwright/test";
import crypto from "node:crypto";
import { one, query } from "../helpers/db.mjs";
import { anonymousApi, apiAs } from "../helpers/auth.mjs";
import { PIN, USERS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const ECHO_CONSULTANT_ID = 3;
const tag = crypto.randomBytes(3).toString("hex");
const orders = {};
let patientId;
let addedDoctor = false;
let addedXray = false;

async function machineOrder(visitId, testName) {
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, ordered_by, payment_status, sample_status, kind)
     VALUES ($1, $2, 'paid', 'in_progress', 'machine') RETURNING id`,
    [visitId, USERS.admin.id],
  );
  await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
    id,
    testName,
  ]);
  return id;
}

async function apiAsEchoConsultant() {
  const anonymous = await anonymousApi();
  const login = await anonymous.post("/api/auth/login", {
    data: { doctor_id: ECHO_CONSULTANT_ID, pin: PIN },
  });
  expect(login.status()).toBe(200);
  const { access_token: token } = await login.json();
  await anonymous.dispose();
  return request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Authorization: `Bearer ${token}` },
  });
}

const resultsUrl = (station) => `/api/giniflow/lab/${orders[station]}/results`;

test.describe.serial("G203 everyone who opens a machine station can record its results", () => {
  test.beforeAll(async () => {
    const doctor = await query(
      `INSERT INTO doctors (id, name, short_name, role, pin, is_active)
       VALUES ($1, 'E2E Echo Consultant', 'EchoConsultant', 'consultant', $2, TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [ECHO_CONSULTANT_ID, PIN],
    );
    addedDoctor = doctor.rowCount === 1;
    const xray = await query(
      `INSERT INTO flow_step_catalog
         (id, name, default_duration_min, station, assigned_role, display_order, machine,
          machine_short_name, machine_icon, order_test_name, bill_names, report_doc_types,
          machine_station)
       VALUES ('x_ray', 'X-Ray', 10, 'Lab', 'xray_tech', 9, TRUE, 'X-Ray', '🩻', 'X-Ray',
               '{X-Ray}', '{xray}', 'xray')
       ON CONFLICT (id) DO NOTHING`,
    );
    addedXray = xray.rowCount === 1;
    const admin = await apiAs("admin");
    const saved = await admin.patch("/api/flow/step-catalog/x_ray", { data: { name: "X-Ray" } });
    expect(saved.status()).toBe(200);
    await admin.dispose();

    ({ id: patientId } = await one(
      `INSERT INTO patients (name, file_no, phone, age, sex)
       VALUES ($1, $2, '9800000203', 55, 'Male') RETURNING id`,
      [`G203 ${tag}`, `G203${tag}`],
    ));
    const { id: visitId } = await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in') RETURNING id`,
      [patientId],
    );
    orders.machine = await machineOrder(visitId, "ABI");
    orders.echo = await machineOrder(visitId, "2D Echo");
    orders.xray = await machineOrder(visitId, "X-Ray");
  });

  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE patient_id = $1`, [patientId]);
    await query(`DELETE FROM giniflow_visits WHERE patient_id = $1`, [patientId]);
    await query(`DELETE FROM patients WHERE id = $1`, [patientId]);
    if (addedXray) await query(`DELETE FROM flow_step_catalog WHERE id = 'x_ray'`);
    if (addedDoctor) {
      await query(`DELETE FROM auth_sessions WHERE doctor_id = $1`, [ECHO_CONSULTANT_ID]);
      await query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [ECHO_CONSULTANT_ID]);
    }
  });

  test("1. the consultant granted Echo loads and saves echo results", async () => {
    const api = await apiAsEchoConsultant();
    expect((await api.get(resultsUrl("echo"))).status()).toBe(200);
    const saved = await api.post(resultsUrl("echo"), {
      data: { rows: [{ testName: "LVEF", value: 60, unit: "%" }] },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    const { results } = await (await api.get(resultsUrl("echo"))).json();
    expect(results.map((r) => r.testName)).toContain("LVEF");
    expect((await api.get(`${resultsUrl("echo")}/report.pdf`)).status()).toBe(200);
    await api.dispose();
  });

  test("2. that grant does not open the machine room or X-ray", async () => {
    const api = await apiAsEchoConsultant();
    for (const station of ["machine", "xray"]) {
      expect((await api.get(resultsUrl(station))).status(), station).toBe(403);
    }
    await api.dispose();
  });

  for (const station of ["machine", "echo", "xray"]) {
    test(`3. ${station} technician reaches only the ${station} results`, async () => {
      const api = await apiAs(`${station}_tech`);
      for (const other of ["machine", "echo", "xray"]) {
        expect((await api.get(resultsUrl(other))).status(), other).toBe(
          other === station ? 200 : 403,
        );
      }
      await api.dispose();
    });
  }

  test("4. admin reaches all three, another consultant none", async () => {
    const admin = await apiAs("admin");
    const consultant = await apiAs("beant");
    for (const station of ["machine", "echo", "xray"]) {
      expect((await admin.get(resultsUrl(station))).status(), station).toBe(200);
      expect((await consultant.get(resultsUrl(station))).status(), station).toBe(403);
    }
    await admin.dispose();
    await consultant.dispose();
  });
});
