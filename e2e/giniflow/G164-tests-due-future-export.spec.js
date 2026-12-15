import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = crypto.randomBytes(3).toString("hex");
const made = [];
let day;
let otherDay;

const nameOf = (label) => `G164 ${label} ${tag}`;

async function booking(label, row) {
  const name = nameOf(label);
  const fileNo = `P_G164${label}${tag}`;
  const { id } = await one(
    `INSERT INTO patients (name, file_no, phone, age, sex) VALUES ($1, $2, $3, 55, 'Male') RETURNING id`,
    [name, fileNo, "9800000164"],
  );
  made.push(id);
  await query(
    `INSERT INTO documents (patient_id, doc_type, title, doc_date, source)
     VALUES ($1, 'vpt', 'G164 vpt', ($2::date - INTERVAL '14 months')::date, 'upload')`,
    [id, day],
  );
  const full = {
    appointment_date: day,
    time_slot: "10 AM to 11 AM",
    status: "scheduled",
    booking_status: "booked",
    appointment_type: "Physical",
    visit_type: "Follow-Up",
    doctor_name: "Dr. G164",
    ...row,
    patient_id: id,
    patient_name: name,
    file_no: fileNo,
  };
  const keys = Object.keys(full);
  await query(
    `INSERT INTO appointments (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(full),
  );
}

const mine = (patients) => patients.filter((p) => p.name.endsWith(tag));

test.describe.serial("G164 tests due for a chosen date, with an Excel download", () => {
  test.beforeAll(async () => {
    ({ day, other: otherDay } = await one(
      `SELECT ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 9)::text AS day,
              ((NOW() AT TIME ZONE 'Asia/Kolkata')::date + 12)::text AS other`,
    ));
    const past = { appointment_date: "2026-01-05", status: "completed" };
    await booking("Booked", {});
    await booking("Preferred", {
      ...past,
      preferred_date: day,
      preferred_time_slot: "4 PM to 5 PM",
      preferred_doctor: "Dr. Preferred",
    });
    await booking("NoSlot", { ...past, preferred_date: day });
    await booking("Moved", { preferred_date: otherDay, preferred_time_slot: "4 PM to 5 PM" });
    await booking("Cancelled", { status: "cancelled", booking_status: "cancelled" });
    await booking("Online", { appointment_type: "Online" });
  });

  test.afterAll(async () => {
    await query(`DELETE FROM documents WHERE patient_id = ANY($1)`, [made]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [made]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [made]);
  });

  test("1. a future date lists live bookings only, by appointment or preferred slot", async () => {
    const api = await apiAs("admin");
    const res = await api.get(`/api/giniflow/tests-due?date=${day}`);
    expect(res.status(), await res.text()).toBe(200);
    const body = await res.json();
    expect(body.date).toBe(day);
    expect(
      mine(body.patients).map(({ name, slot, doctor, status, visitId }) => ({
        name,
        slot,
        doctor,
        status,
        visitId,
      })),
    ).toEqual([
      {
        name: nameOf("Booked"),
        slot: "10:00",
        doctor: "Dr. G164",
        status: "booked",
        visitId: null,
      },
      {
        name: nameOf("Preferred"),
        slot: "16:00",
        doctor: "Dr. Preferred",
        status: "booked",
        visitId: null,
      },
    ]);
    const moved = await (await api.get(`/api/giniflow/tests-due?date=${otherDay}`)).json();
    expect(mine(moved.patients).map((p) => p.name)).toEqual([nameOf("Moved")]);
    await api.dispose();
  });

  test("2. the Excel file holds the same patients", async () => {
    const api = await apiAs("admin");
    const res = await api.get(`/api/giniflow/tests-due/export.xlsx?date=${day}`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-disposition"]).toContain(`tests-due-${day}.xlsx`);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await res.body());
    const sheet = book.getWorksheet("Tests due");
    const headers = sheet.getRow(1).values.slice(1);
    const rows = [];
    sheet.eachRow((row, n) => {
      if (n > 1)
        rows.push(Object.fromEntries(headers.map((h, i) => [h, row.getCell(i + 1).value])));
    });
    const ours = rows.filter((r) => String(r.Patient).endsWith(tag));
    expect(ours.map((r) => r.Patient)).toEqual([nameOf("Booked"), nameOf("Preferred")]);
    expect(ours[0]).toMatchObject({
      Time: "10:00",
      Phone: "9800000164",
      Status: "Booked",
      "Tests due": "VPT",
    });
    expect(ours[0]["Visit date"].toISOString().slice(0, 10)).toBe(day);
    expect(ours[0]["VPT last done"]).toBeInstanceOf(Date);
    expect((await api.get("/api/giniflow/tests-due/export.xlsx?date=bad")).status()).toBe(400);
    await api.dispose();
    const pharmacy = await apiAs("pharmacy");
    expect((await pharmacy.get("/api/giniflow/tests-due/export.xlsx")).status()).toBe(403);
    await pharmacy.dispose();
  });

  test("3. the drawer changes date and downloads that day's file", async ({ page }) => {
    await loginAs(page, "admin");
    const opener = page.getByRole("button", { name: /^Tests due/ });
    await gotoReady(page, "/giniflow/manager", () => opener);
    await opener.click();
    const panel = page.getByRole("dialog", { name: /^Tests due/ });
    await expect(panel).not.toContainText(nameOf("Booked"));
    const picker = panel.getByRole("textbox", { name: "Visit date" });
    await picker.click();
    await expect(page.getByRole("button", { name: "Next month" })).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/G164-tests-due-calendar.png" });
    const dayButton = page.locator(`[data-iso="${day}"]`);
    if (!(await dayButton.count())) await page.getByRole("button", { name: "Next month" }).click();
    await dayButton.click();
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(nameOf("Booked"));
    await expect(panel).toContainText(nameOf("Preferred"));
    const saved = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Download Excel" }).click();
    expect((await saved).suggestedFilename()).toBe(`tests-due-${day}.xlsx`);
    await page.screenshot({ path: "e2e/.artifacts/G164-tests-due-future.png" });
    await panel.getByRole("button", { name: "Next day" }).click();
    await expect(panel).not.toContainText(nameOf("Booked"));
    await panel.getByRole("button", { name: "Previous day" }).click();
    await expect(panel).toContainText(nameOf("Booked"));
    await panel.getByRole("button", { name: "Today" }).click();
    await expect(panel).not.toContainText(nameOf("Booked"));
  });
});
