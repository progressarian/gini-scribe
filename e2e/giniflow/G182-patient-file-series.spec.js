import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { upsertPatient } = await import("../../server/services/healthray/db.js");

const tag = crypto.randomBytes(3).toString("hex");
const digits = String(parseInt(tag, 16) % 1000000).padStart(6, "0");
const START = 7000000 + Number(digits);
const PREFIX = `P_T${tag.slice(0, 2).toUpperCase()}`;
const phone = (n) => `97${digits}${n}${n}`;
const made = [];
let admin;
let reception;
let saved;

const series = () => one(`SELECT prefix, number_width, next_no FROM patient_file_series`);

async function register(n, extra = {}) {
  const response = await reception.post("/api/patients", {
    data: { name: `G182 ${tag} ${n}`, phone: phone(n), allow_unattributed: true, ...extra },
  });
  expect(response.status(), await response.text()).toBe(200);
  const patient = await response.json();
  made.push(patient.id);
  return patient;
}

test.describe.serial("G182 patient file number series", () => {
  test.beforeAll(async () => {
    admin = await apiAs("admin");
    reception = await apiAs("reception");
    await admin.get("/api/flow/file-series");
    saved = await series();
  });

  test.afterAll(async () => {
    if (made.length) {
      await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [made]);
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [made]);
    }
    if (saved) {
      await query(`UPDATE patient_file_series SET prefix = $1, number_width = $2, next_no = $3`, [
        saved.prefix,
        saved.number_width,
        saved.next_no,
      ]);
    }
    await admin?.dispose();
    await reception?.dispose();
  });

  test("1. only an admin reads or changes the series", async () => {
    expect((await reception.get("/api/flow/file-series")).status()).toBe(403);
    expect(
      (await reception.put("/api/flow/file-series", { data: { next_no: START } })).status(),
    ).toBe(403);
    const list = await (await admin.get("/api/flow/file-series")).json();
    expect(list).toHaveLength(1);
    expect(list[0].series).toBe("PATIENT");
    expect(list[0].prefix).toBe("P_");
  });

  test("2. the admin sets the prefix and start, and the next patient gets it", async () => {
    const response = await admin.put("/api/flow/file-series", {
      data: { prefix: PREFIX, number_width: 6, next_no: START },
    });
    expect(response.status(), await response.text()).toBe(200);
    expect((await response.json()).next_number).toBe(`${PREFIX}${START}`);

    const first = await register(1);
    expect(first.file_no).toBe(`${PREFIX}${START}`);
    expect(first.file_no_auto).toBe(true);
    const second = await register(2);
    expect(second.file_no).toBe(`${PREFIX}${START + 1}`);
    expect(Number((await series()).next_no)).toBe(START + 2);
  });

  test("3. a number a patient already holds is skipped", async () => {
    const taken = await one(`INSERT INTO patients (name, file_no) VALUES ($1, $2) RETURNING id`, [
      `G182 ${tag} taken`,
      `${PREFIX}${START + 2}`,
    ]);
    made.push(taken.id);
    const next = await register(3);
    expect(next.file_no).toBe(`${PREFIX}${START + 3}`);
  });

  test("4. a typed file number is kept and is not marked as created by Gini", async () => {
    const typed = await register(4, { file_no: `TYPED${tag}` });
    expect(typed.file_no).toBe(`TYPED${tag}`);
    expect(typed.file_no_auto).toBe(false);
    expect(Number((await series()).next_no)).toBe(START + 4);
  });

  test("5. the next number can be lowered, and taken numbers are still skipped", async () => {
    const spaced = await admin.put("/api/flow/file-series", { data: { prefix: "P _" } });
    expect(spaced.status()).toBe(400);
    const lower = await admin.put("/api/flow/file-series", { data: { next_no: START } });
    expect(lower.status(), await lower.text()).toBe(200);
    expect(Number((await series()).next_no)).toBe(START);
    const next = await register(8);
    expect(next.file_no).toBe(`${PREFIX}${START + 4}`);
    const taken = await query(`SELECT count(*)::int AS n FROM patients WHERE file_no = $1`, [
      `${PREFIX}${START}`,
    ]);
    expect(taken.rows[0].n).toBe(1);
  });

  test("6. a short width only pads; the number keeps growing past it", async () => {
    await admin.put("/api/flow/file-series", { data: { number_width: 3 } });
    const grown = await register(5);
    expect(grown.file_no).toBe(`${PREFIX}${START + 5}`);
  });

  test("7. a booking for a new patient gets a series number", async () => {
    const response = await reception.post("/api/appointments", {
      data: {
        patient_name: `G182 ${tag} booked`,
        phone: phone(6),
        appointment_date: "2031-01-06",
      },
    });
    expect(response.status(), await response.text()).toBeLessThan(300);
    const patient = await one(`SELECT id, file_no, file_no_auto FROM patients WHERE name = $1`, [
      `G182 ${tag} booked`,
    ]);
    made.push(patient.id);
    expect(patient.file_no).toBe(`${PREFIX}${START + 6}`);
    expect(patient.file_no_auto).toBe(true);
  });

  test("8. HealthRay adopts the Gini-numbered patient by phone and its bookings follow", async () => {
    const patient = await register(7, { sex: "Female" });
    const booking = await one(
      `INSERT INTO appointments (patient_id, patient_name, file_no, phone, appointment_date, status)
       VALUES ($1, $2, $3, $4, CURRENT_DATE + 2, 'scheduled') RETURNING id`,
      [patient.id, patient.name, patient.file_no, phone(7)],
    );
    const uhid = `P_G182${tag}`;
    const id = await upsertPatient({
      name: patient.name,
      phone: phone(7),
      fileNo: uhid,
      sex: "Female",
      healthId: `hid-g182-${tag}`,
    });
    expect(id).toBe(patient.id);
    const after = await one(`SELECT file_no, file_no_auto FROM patients WHERE id = $1`, [id]);
    expect(after.file_no).toBe(uhid);
    expect(after.file_no_auto).toBe(false);
    expect(
      (await one(`SELECT file_no FROM appointments WHERE id = $1`, [booking.id])).file_no,
    ).toBe(uhid);
  });

  test("9. a number still written on an old booking is never given out again", async () => {
    const current = Number((await series()).next_no);
    const used = `${PREFIX}${String(current).padStart(3, "0")}`;
    await query(
      `INSERT INTO appointments (patient_name, file_no, appointment_date, status)
       VALUES ($1, $2, CURRENT_DATE - 30, 'no_show')`,
      [`G182 ${tag} old booking`, used],
    );
    const next = await register(9);
    expect(next.file_no).toBe(`${PREFIX}${current + 1}`);
    await query(`DELETE FROM appointments WHERE patient_name = $1`, [`G182 ${tag} old booking`]);
  });

  test("10. the admin changes the series on Settings, Flow", async ({ page }) => {
    await loginAs(page, "admin");
    const card = page.getByRole("region", { name: "Patient file numbers", exact: true });
    await gotoReady(page, "/settings/flow", () => card);
    const next = card.getByLabel("Next number");
    await expect(next).not.toHaveValue("");
    const current = Number(await next.inputValue());
    const saveButton = card.getByRole("button", { name: "Save file numbers" });
    await expect(saveButton).toBeDisabled();
    await next.fill("");
    await saveButton.click();
    await expect(card.getByText("Enter the next number, 1 or more.")).toBeVisible();
    await next.fill(String(current - 3));
    await expect(card.getByText(`${PREFIX}${current - 3}`)).toBeVisible();
    await saveButton.click();
    await expect(page.getByText("Patient file number series saved")).toBeVisible();
    await expect.poll(async () => Number((await series()).next_no)).toBe(current - 3);
    await expect(saveButton).toBeDisabled();
    await page.screenshot({ path: "e2e/.artifacts/flow-settings-file-series.png" });
  });
});
