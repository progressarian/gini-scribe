import { test, expect } from "@playwright/test";
import { PATIENTS, PIN } from "../fixtures/data.mjs";
import { anonymousApi, apiAs, userFor } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";

const patient = PATIENTS.senior;

const entries = async (doctorId, section) =>
  (
    await query(
      `SELECT * FROM patient_access_log
        WHERE doctor_id = $1 AND patient_id = $2 AND section = $3 ORDER BY id`,
      [doctorId, patient.id, section],
    )
  ).rows;

test("opening a chart is logged once, with who, whom and when but no clinical content", async () => {
  const api = await apiAs("admin");
  const admin = userFor("admin");
  expect((await api.get(`/api/patients/${patient.id}`)).ok()).toBe(true);
  expect((await api.get(`/api/patients/${patient.id}`)).ok()).toBe(true);
  expect((await api.get(`/api/patients/${patient.id}/labs`)).ok()).toBe(true);

  await expect.poll(async () => (await entries(admin.id, "labs")).length).toBe(1);
  const [chart, ...repeats] = await entries(admin.id, "chart");
  expect(repeats).toHaveLength(0);
  expect(chart.role).toBe(admin.role);
  expect(chart.ip).toBeTruthy();
  expect(chart.detail).toBeNull();
  expect(Object.keys(chart).sort()).toEqual(
    ["at", "detail", "doctor_id", "id", "ip", "patient_id", "role", "section"].sort(),
  );
});

test("a refused read is not logged as an access", async () => {
  const before = await one("SELECT COUNT(*)::int AS n FROM patient_access_log");
  const anonymous = await anonymousApi();
  expect((await anonymous.get(`/api/patients/${patient.id}`)).status()).toBe(401);
  await new Promise((resolve) => setTimeout(resolve, 6000));
  const after = await one("SELECT COUNT(*)::int AS n FROM patient_access_log");
  expect(after.n).toBe(before.n);
});

test("log rows can't be changed, and can be removed only after a year", async () => {
  const add = (age) =>
    one(
      `INSERT INTO patient_access_log (at, doctor_id, patient_id, section)
       VALUES (NOW() - $1::interval, 1, $2, 'chart') RETURNING id`,
      [age, patient.id],
    );
  const fresh = await add("11 months");
  const old = await add("13 months");
  await expect(
    query("UPDATE patient_access_log SET section = 'labs' WHERE id = $1", [fresh.id]),
  ).rejects.toThrow(/append-only/);
  await expect(query("DELETE FROM patient_access_log WHERE id = $1", [fresh.id])).rejects.toThrow(
    /append-only/,
  );
  expect((await query("DELETE FROM patient_access_log WHERE id = $1", [old.id])).rowCount).toBe(1);
});

test("a wrong PIN is kept in the audit log without the PIN", async () => {
  const user = userFor("reception");
  const api = await anonymousApi();
  const wrong = PIN === "0000" ? "1111" : "0000";
  const response = await api.post("/api/auth/login", { data: { doctor_id: user.id, pin: wrong } });
  expect(response.status()).toBe(401);
  const row = await one(
    `SELECT details FROM audit_log WHERE doctor_id = $1 AND action = 'login_failed'
      ORDER BY id DESC LIMIT 1`,
    [user.id],
  );
  expect(Object.keys(row.details)).toEqual(["ip"]);
});
