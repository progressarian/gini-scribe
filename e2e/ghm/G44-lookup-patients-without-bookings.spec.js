import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { query } from "../helpers/db.mjs";

const stamp = String(Date.now()).slice(-6);
const NAME = `Qorvash Lookup ${stamp}`;
const FIRST_ALT = `71${stamp}01`;
const SECOND_ALT = `72${stamp}02`;

let unbooked;
let blocked;
let booked;
let api;

const search = async (q) => {
  const res = await api.get(
    `/api/ghm-appointments?mode=lookup&q=${encodeURIComponent(q)}&page=1&limit=20`,
  );
  expect(res.status()).toBe(200);
  return (await res.json()).data;
};

const fileNumbers = async (q) => (await search(q)).map((row) => row.file_no);

test.describe.serial("G44 patient lookup lists patients who never had a booking", () => {
  test.beforeAll(async () => {
    unbooked = await buildPatient({ name: NAME, alt_phone: [FIRST_ALT, SECOND_ALT] });
    blocked = await buildPatient({
      name: `${NAME} Blocked`,
      alt_phone: [`73${stamp}03`],
      is_blocked: true,
    });
    booked = await buildPatient({ name: `${NAME} Booked`, alt_phone: [`74${stamp}04`] });
    await insertRow("appointments", {
      patient_id: booked.id,
      file_no: booked.file_no,
      patient_name: booked.name,
      phone: booked.phone,
      doctor_name: "Dr E2E Banshali",
      appointment_date: "2026-01-05",
      status: "completed",
      visit_type: "OPD",
    });
    api = await apiAs("reception_admin");
  });

  test.afterAll(async () => {
    await api.dispose();
    const ids = [unbooked.id, blocked.id, booked.id];
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
    await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
  });

  test("1. name, file number and phone each find the patient", async () => {
    for (const q of [NAME, unbooked.file_no, unbooked.phone]) {
      expect(await fileNumbers(q)).toContain(unbooked.file_no);
    }
  });

  test("2. any alternate number finds the patient, whole or in part", async () => {
    for (const q of [FIRST_ALT, SECOND_ALT, SECOND_ALT.slice(2), FIRST_ALT.slice(0, 6)]) {
      expect(await fileNumbers(q)).toContain(unbooked.file_no);
    }
  });

  test("3. the row carries the patient and no booking", async () => {
    const row = (await search(FIRST_ALT)).find((r) => r.file_no === unbooked.file_no);
    expect(row).toMatchObject({
      id: -unbooked.id,
      patient_id: unbooked.id,
      patient_name: NAME,
      appointment_date: null,
    });
    expect(row.alt_phone).toEqual([FIRST_ALT, SECOND_ALT]);
  });

  test("4. every word has to match", async () => {
    expect(await fileNumbers(`Qorvash ${FIRST_ALT}`)).toContain(unbooked.file_no);
    expect(await fileNumbers(`Qorvash 79${stamp}99`)).not.toContain(unbooked.file_no);
  });

  test("5. a blocked patient stays hidden", async () => {
    expect(await fileNumbers(`73${stamp}03`)).not.toContain(blocked.file_no);
    expect(await fileNumbers(NAME)).not.toContain(blocked.file_no);
  });

  test("6. a patient with a booking is listed once, as a booking", async () => {
    const rows = (await search(`${NAME} Booked`)).filter((r) => r.file_no === booked.file_no);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBeGreaterThan(0);
  });

  test("7. the list is in name order", async () => {
    const names = (await search(NAME)).filter((r) => r.id < 0).map((r) => r.patient_name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });
});
