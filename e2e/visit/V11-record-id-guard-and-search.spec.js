import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { query } from "../helpers/db.mjs";

const STAMP = String(Date.now()).slice(-8);
const NAME = `Zsearch${STAMP} Kaur`;
const FILE_NO = `ZS_${STAMP}`;
const PHONE = `91${STAMP}`;
const ALT_PHONE = `82${STAMP}`;
const BOOKED_AS = `Zalias${STAMP}`;
let api;
let patientId;

test.beforeAll(async () => {
  api = await apiAs("admin");
  const { rows } = await query(
    `INSERT INTO patients (name, file_no, phone, alt_phone, sex, age)
     VALUES ($1, $2, $3, $4, 'Female', 40) RETURNING id`,
    [NAME, FILE_NO, PHONE, [`73${STAMP}`, ALT_PHONE]],
  );
  patientId = rows[0].id;
  await query(
    `INSERT INTO appointments (patient_id, patient_name, file_no, phone, appointment_date, status)
     VALUES ($1, $2, $3, $4, CURRENT_DATE - 5, 'completed')`,
    [patientId, BOOKED_AS, FILE_NO, PHONE],
  );
});

test.afterAll(async () => {
  await query(`DELETE FROM appointments WHERE patient_id = $1`, [patientId]);
  await query(`DELETE FROM patients WHERE id = $1`, [patientId]);
  await api?.dispose();
});

test("patients are found by part of any name, file number or phone", async () => {
  const parts = {
    name: NAME.toLowerCase().slice(1, 14),
    "file number": FILE_NO.toLowerCase().slice(0, 9),
    phone: PHONE.slice(1, 9),
    "alternate phone": ALT_PHONE.slice(1, 9),
    "name used on a booking": BOOKED_AS.slice(1, 13),
    "full alternate phone": ALT_PHONE,
  };
  for (const [label, q] of Object.entries(parts)) {
    const response = await api.get("/api/patients", { params: { q } });
    expect(response.status(), label).toBe(200);
    const { data } = await response.json();
    expect(
      data.map((row) => row.id),
      label,
    ).toEqual([patientId]);
  }
});

test("two alternate phones are never read as one number", async () => {
  const { data } = await (await api.get("/api/patients", { params: { q: `${STAMP}82` } })).json();
  expect(data).toEqual([]);
});

test("a broken record number gets a clear message, not a server error", async () => {
  const uuid = "3f2a1b4c-1111-4222-8333-444455556666";
  for (const bad of ["NaN", "undefined", "null", uuid, "99999999999", "0", "-4", "1.5"]) {
    for (const url of [`/api/patients/${bad}`, `/api/visit/${bad}`, `/api/appointments/${bad}`]) {
      const response = await api.get(url);
      expect(response.status(), url).toBe(400);
      expect((await response.json()).code, url).toBe("invalid_record_id");
    }
  }
});

test("real records and named addresses still open", async () => {
  expect((await api.get(`/api/patients/${patientId}`)).status()).toBe(200);
  expect((await api.get(`/api/visit/${patientId}`)).status()).toBe(200);
  expect((await api.get("/api/appointments/conflicts")).status()).toBe(200);
  const reassign = await api.post("/api/appointments/reassign", { data: {} });
  expect((await reassign.json()).code).not.toBe("invalid_record_id");
});

test("the dashboard counts keep their shape", async () => {
  const body = await (await api.get("/api/stats")).json();
  expect(Array.isArray(body.doctors)).toBe(true);
  for (const row of body.doctors) {
    expect(Object.keys(row).sort()).toEqual(["doctor_name", "patient_count"]);
  }
});
