import { test, expect } from "@playwright/test";
import ExcelJS from "exceljs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { one } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const SHOTS = process.env.E2E_SHOTS;
const TAG = `PH98${Date.now().toString(36).toUpperCase()}`;
const dayOffset = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
const TODAY = dayOffset(0);
const RX_DAY = dayOffset(-20);
const PERIOD = { from: dayOffset(-30), to: TODAY };
const BASE = "/api/pharmacy/reports/rx-taken";

test.describe.configure({ mode: "serial" });

test.describe("PH98 prescriptions taken from the pharmacy", () => {
  let admin;
  let before;

  const summary = async (params = PERIOD) => {
    const response = await admin.get(BASE, { params });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  };
  const patients = async (params = {}) => {
    const response = await admin.get(`${BASE}/patients`, {
      params: { ...PERIOD, q: TAG, ...params },
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  };
  const rowOf = async (name) =>
    (await patients({ q: `${TAG} ${name}` })).rows.map(({ patient_id, ...row }) => row);

  const visit = async (patient, day, status, medicines, extra = {}) => {
    const row = await insertRow("giniflow_visits", {
      patient_id: patient.id,
      visit_date: day,
      current_status: status,
      ...extra,
    });
    await insertRow("giniflow_visit_events", {
      visit_id: row.id,
      status: "doctor_done",
      meta: JSON.stringify({ source: "consult_finalize", consultation_id: 1, medicines }),
    });
    return row;
  };
  const prescribe = (patient, name, day) =>
    insertRow("medications", {
      patient_id: patient.id,
      name: `${TAG} ${name}`,
      is_active: true,
      visit_status: "current",
      last_prescribed_date: day,
    });
  const mark = (patient, medication, day, status, reason = null) =>
    insertRow("medicine_collections", {
      medication_id: medication.id,
      patient_id: patient.id,
      collected_date: day,
      status,
      reason,
    });
  const bill = async (patient, day, amount, extra = {}) => {
    const { id: location } = await one("SELECT id FROM pharmacy_locations WHERE kind = 'main'");
    const credit = Boolean(extra.original_bill_id);
    return insertRow("pharmacy_bills", {
      bill_no: `${TAG}/${Math.random().toString(36).slice(2, 10)}`,
      series: credit ? "PHCN" : "PH",
      fy: "2026-27",
      bill_type: credit ? "credit_note" : "invoice",
      sale_type: "opd",
      patient_id: patient.id,
      location_id: location,
      bill_date: day,
      status: "final",
      finalised_at: new Date().toISOString(),
      taxable_amount: amount,
      gross_amount: amount,
      net_amount: amount,
      paid_amount: amount,
      ...extra,
    });
  };
  const person = (name) => buildPatient({ name: `${TAG} ${name}` });

  test.beforeAll(async () => {
    admin = await apiAs("pharmacy_admin");
    await bill(await person("First"), dayOffset(-90), 100, { sale_type: "walkin" });
    before = await summary();

    const whole = await person("Whole");
    await visit(whole, RX_DAY, "exited", 2);
    for (const name of ["A", "B"]) {
      await mark(whole, await prescribe(whole, name, RX_DAY), RX_DAY, "given");
    }

    const late = await person("Late");
    await insertRow("consultations", {
      patient_id: late.id,
      visit_date: dayOffset(-200),
      status: "completed",
    });
    await visit(late, RX_DAY, "exited", 3);
    const lateBill = await bill(late, dayOffset(-15), 500);
    await bill(late, dayOffset(-14), 120, { original_bill_id: lateBill.id });

    const medicine = await (
      await admin.post("/api/pharmacy/medicines", {
        data: {
          name: `${TAG} Tablet`,
          form: "TAB",
          pack_size: 10,
          unit_label: "tab",
          pack_label: "strip",
          gst_rate_pct: 12,
          hsn_code: "30049011",
        },
      })
    ).json();
    const batch = await insertRow("pharmacy_batches", {
      medicine_id: medicine.id,
      batch_no: "B1",
      expiry_date: dayOffset(400),
      pack_size: 10,
      mrp: 100,
      sale_rate: 100,
      gst_rate_pct: 12,
    });
    await insertRow("pharmacy_bill_lines", {
      bill_id: lateBill.id,
      line_no: 1,
      medicine_id: medicine.id,
      batch_id: batch.id,
      medicine_name: `${TAG} Tablet`,
      batch_no: "B1",
      expiry_date: dayOffset(400),
      pack_size: 10,
      unit_label: "tab",
      qty_units: 50,
      pack_mrp: 100,
      pack_sale_rate: 100,
      gst_rate_pct: 12,
      tax_rate_pct: 12,
      gross_amount: 500,
      mrp_amount: 500,
      taxable: 500,
      total: 500,
    });

    const tooLate = await person("Toolate");
    await visit(tooLate, RX_DAY, "exited", 1);
    await bill(tooLate, dayOffset(-10), 900);

    const outside = await person("Outside");
    await visit(outside, RX_DAY, "exited", 1);
    await mark(
      outside,
      await prescribe(outside, "C", RX_DAY),
      RX_DAY,
      "not_given",
      "buying_outside",
    );

    const returned = await person("Returned");
    await visit(returned, RX_DAY, "exited", 1);
    await mark(returned, await prescribe(returned, "D", RX_DAY), RX_DAY, "given");
    const returnedBill = await bill(returned, RX_DAY, 300);
    await bill(returned, RX_DAY, 300, { original_bill_id: returnedBill.id });

    const twice = await person("Twice");
    await visit(twice, RX_DAY, "exited", 1);
    await insertRow("consultations", {
      patient_id: twice.id,
      visit_date: RX_DAY,
      status: "completed",
    });
    await visit(twice, dayOffset(-17), "exited", 1);
    await bill(twice, dayOffset(-16), 200);

    await visit(await person("Waiting"), TODAY, "pharmacy_pending", 2);
    await visit(await person("Demo"), RX_DAY, "exited", 2, { is_demo: true });
    await visit(await person("Norx"), RX_DAY, "exited", 0);
    await bill(await person("Walkin"), RX_DAY, 750, { sale_type: "walkin" });
  });

  test.afterAll(async () => {
    await admin?.dispose();
  });

  test("the list holds only patients who were given a prescription", async () => {
    const { rows, total } = await patients({ limit: 100 });
    expect(total).toBe(8);
    expect(new Set(rows.map((r) => r.patient_name.replace(`${TAG} `, "")))).toEqual(
      new Set(["Whole", "Late", "Toolate", "Outside", "Returned", "Twice", "Waiting"]),
    );
  });

  test("only a bill within 7 days counts as taken, with returns subtracted", async () => {
    expect((await rowOf("Whole"))[0]).toMatchObject({
      result: "not_taken",
      reason: "Marked given, but no bill",
      medicines: 2,
      medicines_billed: 0,
      billed: false,
      patient_type: "new",
    });
    expect((await rowOf("Late"))[0]).toMatchObject({
      result: "taken",
      amount: "380.00",
      medicines: 3,
      medicines_billed: 1,
      billed: true,
      patient_type: "existing",
      visit_no: 2,
    });
  });

  test("untaken prescriptions say why", async () => {
    expect((await rowOf("Toolate"))[0]).toMatchObject({
      result: "not_taken",
      reason: "No reason recorded",
      billed: false,
    });
    expect((await rowOf("Outside"))[0]).toMatchObject({
      result: "not_taken",
      reason: "Buying outside",
    });
    expect((await rowOf("Returned"))[0]).toMatchObject({
      result: "not_taken",
      reason: "Returned every medicine",
    });
    expect((await rowOf("Waiting"))[0]).toMatchObject({ result: "waiting", reason: null });
  });

  test("a sale belongs to the latest prescription before it", async () => {
    const rows = await rowOf("Twice");
    expect(rows.map((r) => [r.day, r.result, r.patient_type])).toEqual([
      [dayOffset(-17), "taken", "existing"],
      [RX_DAY, "not_taken", "new"],
    ]);
  });

  test("the totals grow by exactly these prescriptions", async () => {
    const after = await summary();
    const grew = (key) => Number(after.totals[key]) - Number(before.totals[key]);
    expect({
      prescriptions: grew("prescriptions"),
      taken: grew("taken"),
      not_taken: grew("not_taken"),
      waiting: grew("waiting"),
      amount: grew("amount"),
      patients: after.patients - before.patients,
    }).toEqual({
      prescriptions: 8,
      taken: 2,
      not_taken: 5,
      waiting: 1,
      amount: 580,
      patients: 7,
    });
    const typed = after.by_type.reduce((sum, row) => sum + row.prescriptions, 0);
    expect(typed).toBe(after.totals.prescriptions);
    const reasons = after.reasons.reduce((sum, row) => sum + row.count, 0);
    expect(reasons).toBe(after.totals.not_taken);
  });

  test("nothing is counted before the first pharmacy bill", async ({ page }) => {
    const { counted_from: start } = await summary();
    const before = (days) =>
      new Date(Date.parse(start) - days * 86400000).toISOString().slice(0, 10);
    const early = await person("Early");
    await visit(early, before(5), "exited", 2);
    const period = { from: before(10), to: before(1) };
    expect((await summary(period)).totals.prescriptions).toBe(0);
    expect((await patients(period)).total).toBe(0);
    await loginAs(page, "pharmacy_admin");
    await page.goto(`/pharmacy/reports/rx-taken?${new URLSearchParams(period)}`);
    await expect(page.getByText("The first pharmacy bill was on")).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("Did not take")).toHaveCount(0);
  });

  test("the graphs add up to the totals", async () => {
    const totals = (await summary()).totals;
    const response = await admin.get(`${BASE}/charts`, { params: PERIOD });
    expect(response.status(), await response.text()).toBe(200);
    const charts = await response.json();
    const add = (rows, key) => rows.reduce((sum, row) => sum + Number(row[key]), 0);
    expect(charts.bucket).toBe("day");
    expect(charts.trend).toHaveLength(31);
    for (const key of ["prescriptions", "taken", "not_taken", "waiting", "amount"]) {
      expect(add(charts.trend, key), key).toBeCloseTo(Number(totals[key]), 2);
      expect(add(charts.doctors, key), key).toBeCloseTo(Number(totals[key]), 2);
    }
    expect(charts.medicines.find((m) => m.name === `${TAG} C`)).toMatchObject({
      unavailable: 0,
      other: 1,
    });

    const long = await (
      await admin.get(`${BASE}/charts`, { params: { from: dayOffset(-60), to: TODAY } })
    ).json();
    const longTotals = (await summary({ from: dayOffset(-60), to: TODAY })).totals;
    expect(long.bucket).toBe("week");
    expect(add(long.trend, "prescriptions")).toBe(longTotals.prescriptions);
  });

  test("filters narrow the list and a bad period is refused", async () => {
    expect((await patients({ result: "taken" })).total).toBe(2);
    expect((await patients({ patient_type: "existing" })).total).toBe(2);
    expect((await patients({ limit: 3, offset: 6 })).rows).toHaveLength(2);
    for (const params of [
      { from: TODAY, to: RX_DAY },
      { from: dayOffset(-200), to: TODAY },
    ]) {
      expect((await admin.get(BASE, { params })).status()).toBe(400);
    }
  });

  test("the list downloads as Excel", async () => {
    const response = await admin.get(`${BASE}.xlsx`, { params: { ...PERIOD, q: TAG } });
    expect(response.status()).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await response.body());
    expect(workbook.worksheets[0].rowCount).toBe(9);
  });

  test("only admin and pharmacy admin can read it", async () => {
    for (const [role, status] of [
      ["admin", 200],
      ["pharmacy_admin", 200],
      ["pharmacy", 403],
      ["reception", 403],
      ["nurse", 403],
    ]) {
      const api = await apiAs(role);
      for (const path of [BASE, `${BASE}/charts`, `${BASE}/patients`, `${BASE}.xlsx`]) {
        expect((await api.get(path)).status(), `${role} ${path}`).toBe(status);
      }
      await api.dispose();
    }
  });

  test("the page shows totals, groups and a filtered list", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 2000 });
    await loginAs(page, "pharmacy_admin");
    await gotoReady(
      page,
      "/pharmacy/reports/rx-taken",
      () => page.getByRole("heading", { name: "Prescriptions taken", level: 1 }),
      { timeout: 30000 },
    );
    await expect(page.getByText("Took from us", { exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: "New and existing patients" })).toContainText(
      "More than 1 visit",
    );
    for (const title of [
      /^Prescriptions taken each day/,
      /^Share that took from us/,
      /^Pharmacy billing by prescription day/,
      /^Why medicines were not taken/,
      /^Medicines we missed most/,
      /^Prescriptions taken by doctor/,
    ]) {
      const card = page.getByRole("region", { name: title });
      await expect(card.locator("svg.recharts-surface").first()).toBeVisible();
    }
    const reasons = page.getByRole("region", { name: "Why medicines were not taken" });
    await reasons.getByText("Show as table").click();
    await expect(reasons.getByRole("table")).toContainText("Buying outside");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/rx-graphs.png` });
    await page.getByRole("tab", { name: "Patient list" }).click();
    await page.getByLabel("Search patients").fill(TAG);
    const table = page.getByRole("table", { name: "Patients prescribed" });
    await expect(table.getByRole("row")).toHaveCount(9);
    await page.getByRole("button", { name: "Did not take", exact: true }).click();
    await expect(table.getByRole("row")).toHaveCount(6);
    await expect(table).toContainText(`${TAG} Outside`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/rx-taken.png` });
  });

  test("the pharmacy desk cannot open the page", async ({ page }) => {
    await loginAs(page, "pharmacy");
    await page.goto("/pharmacy/reports/rx-taken");
    await expect(page.getByRole("heading", { name: "Prescriptions taken", level: 1 })).toHaveCount(
      0,
    );
    await expect(page.getByRole("link", { name: "Prescriptions Taken", exact: true })).toHaveCount(
      0,
    );
  });
});
