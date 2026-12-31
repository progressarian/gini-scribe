import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../server/services/billing/bills.js");
const { patientAgeSql } = await import("../../server/services/patientAgeSql.js");

const db = getPool();
const tag = newTag();
const STALE_AGE = 68;
let ids;
let made;
let draft;

const agesOf = (rows) =>
  rows.filter((row) => row.patient_id === made.patient).map((row) => Number(row.age));

async function call(method, path, data) {
  const api = await apiAs("admin");
  const response = await api[method](path, data ? { data } : undefined);
  const body = await response.json();
  await api.dispose();
  expect(response.ok(), JSON.stringify(body)).toBe(true);
  return body;
}

const shownAge = async () =>
  (await one(`SELECT ${patientAgeSql("p")} AS age FROM patients p WHERE p.id = $1`, [made.patient]))
    .age;

test.describe.serial("V18 a patient has one age on every screen", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Age");
    draft = await bills.openDraft(made.visit, desk, db);
    await query(
      `UPDATE patients
          SET age = $2, dob = ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - INTERVAL '38 years 3 months')::date
        WHERE id = $1`,
      [made.patient, STALE_AGE],
    );
    await query(`UPDATE bills SET patient_age = $2 WHERE id = $1`, [draft.id, STALE_AGE]);
    await query(`UPDATE appointments SET age = $2 WHERE id = $1`, [made.appointment, STALE_AGE]);
  });

  test.afterAll(async () => tearDown(ids));

  test("1. the date of birth decides the age, not an old saved number", async () => {
    expect(await shownAge()).toBe(38);
  });

  test("2. a bill opened before the correction shows the corrected age", async () => {
    expect((await bills.readBill(draft.id, db)).patient_age).toBe(38);
  });

  test("3. the patient record and day list show the same age", async () => {
    expect(Number((await call("get", `/api/patients/${made.patient}`)).age)).toBe(38);
    const list = await call("get", `/api/opd/appointments?date=${ids.day}`);
    expect(agesOf(Array.isArray(list) ? list : list.appointments || list.data)).toEqual([38]);
  });

  test("4. typing a new age on the desk form replaces a wrong date of birth", async () => {
    const saved = await call("put", `/api/patients/${made.patient}`, {
      name: `P4 Age ${tag}`,
      age: 52,
      registration: "desk",
    });
    expect(Number(saved.age)).toBe(52);
    expect(saved.dob).toBeNull();
    expect((await bills.readBill(draft.id, db)).patient_age).toBe(52);
  });

  test("5. an age saved outside the desk form never removes a date of birth", async () => {
    await call("put", `/api/patients/${made.patient}`, {
      name: `P4 Age ${tag}`,
      dob: "1988-09-02",
    });
    const saved = await call("put", `/api/patients/${made.patient}`, {
      name: `P4 Age ${tag}`,
      age: 70,
    });
    expect(saved.dob).toBe("1988-09-02");
    expect(Number(saved.age)).toBe(await shownAge());
    expect(Number(saved.age)).toBeLessThan(70);
  });
});
