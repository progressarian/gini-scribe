import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { sharesGivenName, upsertPatient } = await import("../../server/services/healthray/db.js");

const tag = crypto.randomBytes(3).toString("hex");
const digits = String(parseInt(tag, 16)).padStart(8, "0").slice(-7);
const made = [];

async function bookedPatient(n, name, copy = name) {
  const phone = `97${digits}${n}`;
  const fileNo = `GNI-8${digits}${n}`;
  const { id } = await one(
    `INSERT INTO patients (name, phone, file_no, sex) VALUES ($1, $2, $3, 'Male') RETURNING id`,
    [name, phone, fileNo],
  );
  made.push(id);
  const { id: appointmentId } = await one(
    `INSERT INTO appointments (patient_id, patient_name, file_no, phone, appointment_date,
                               visit_type, status, doctor_name)
     VALUES ($1, $2, $3, $4, CURRENT_DATE + 1, 'New', 'scheduled', 'Dr. G35') RETURNING id`,
    [id, copy, fileNo, phone],
  );
  return { id, phone, fileNo, appointmentId };
}

const bookingOf = (p) =>
  one(`SELECT patient_id, patient_name, file_no FROM appointments WHERE id = $1`, [
    p.appointmentId,
  ]);
const rename = (p, name) => query(`UPDATE patients SET name = $2 WHERE id = $1`, [p.id, name]);
const nameLog = async (p) =>
  (
    await query(
      `SELECT old_value, new_value, changed_by FROM appointment_change_log
        WHERE appointment_id = $1 AND field = 'patient_name'`,
      [p.appointmentId],
    )
  ).rows;

test.describe.serial("G35 a corrected patient name reaches every copy", () => {
  test.afterAll(async () => {
    if (!made.length) return;
    await query(
      `DELETE FROM appointment_change_log WHERE appointment_id IN (SELECT id FROM appointments WHERE patient_id = ANY($1))`,
      [made],
    );
    await query(`DELETE FROM flow_visits WHERE patient_db_id = ANY($1)`, [made]);
    await query(`DELETE FROM patient_special_alerts WHERE patient_id = ANY($1)`, [made]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [made]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [made]);
  });

  test("1. renaming the patient renames bookings, flow visits and alerts, with history", async () => {
    const p = await bookedPatient(1, "Ravinder Singh", "Mr. RAVINDER SINGH");
    await query(
      `INSERT INTO flow_visits (patient_id, patient_db_id, patient_name, visit_token, max_time_min, visit_type_id)
       VALUES ($1, $2, 'Ravinder Singh', $3, 60, (SELECT id FROM flow_visit_types ORDER BY id LIMIT 1))`,
      [p.fileNo, p.id, `g35-${tag}`],
    );
    await query(
      `INSERT INTO patient_special_alerts (patient_id, file_no, patient_name, remarks)
       VALUES ($1, $2, 'Ravinder Singh', 'G35')`,
      [p.id, p.fileNo],
    );
    await rename(p, "Harjinder Singh");
    expect((await bookingOf(p)).patient_name).toBe("Harjinder Singh");
    for (const [table, key] of [
      ["flow_visits", "patient_db_id"],
      ["patient_special_alerts", "patient_id"],
    ]) {
      const row = await one(`SELECT patient_name FROM ${table} WHERE ${key} = $1`, [p.id]);
      expect(row.patient_name, table).toBe("Harjinder Singh");
    }
    expect(await nameLog(p)).toEqual([
      {
        old_value: "Mr. RAVINDER SINGH",
        new_value: "Harjinder Singh",
        changed_by: "Patient record",
      },
    ]);
  });

  test("2. staff notes and another person's name on a booking are left alone", async () => {
    const noted = await bookedPatient(2, "Sarabjit Singh", "Sarabjit Singh (DO NOT BOOK)");
    await rename(noted, "Sarabjeet Singh");
    expect((await bookingOf(noted)).patient_name).toBe("Sarabjit Singh (DO NOT BOOK)");
    const other = await bookedPatient(3, "Paramjit Singh", "Jashanpreet Singh");
    await rename(other, "Paramjeet Singh");
    expect((await bookingOf(other)).patient_name).toBe("Jashanpreet Singh");
  });

  test("3. HealthRay completing the same person's name updates UHID and name together", async () => {
    const p = await bookedPatient(4, "Roohan");
    const uhid = `P_G35${tag}4`;
    const id = await upsertPatient({
      name: "Roohan Srivastava",
      phone: p.phone,
      fileNo: uhid,
      sex: "Male",
      healthId: `hid-g35-${tag}-4`,
    });
    expect(id).toBe(p.id);
    expect(await bookingOf(p)).toEqual({
      patient_id: p.id,
      patient_name: "Roohan Srivastava",
      file_no: uhid,
    });
  });

  test("4. a shared phone and surname alone never merges two people", async () => {
    const p = await bookedPatient(5, "Ravinder Singh");
    const otherId = await upsertPatient({
      name: "Harjinder Singh",
      phone: p.phone,
      fileNo: `P_G35${tag}5`,
      sex: "Male",
      healthId: `hid-g35-${tag}-5`,
    });
    made.push(otherId);
    expect(otherId).not.toBe(p.id);
    expect(await bookingOf(p)).toEqual({
      patient_id: p.id,
      patient_name: "Ravinder Singh",
      file_no: p.fileNo,
    });
  });

  test("5. given-name matching ignores titles and needs a real name", () => {
    expect(sharesGivenName({ name: "Mr. Dilawar Singh" }, "DILAWAR CHHINA", "Male")).toBe(true);
    expect(sharesGivenName({ name: "Raj Bhasin" }, "Daisy Bhasin", null)).toBe(false);
    expect(sharesGivenName({ name: "Asha", sex: "Female" }, "Asha", "Male")).toBe(false);
    expect(sharesGivenName({ name: "" }, "", null)).toBe(false);
  });
});
