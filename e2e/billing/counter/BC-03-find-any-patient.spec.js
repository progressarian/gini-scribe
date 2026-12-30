import { test, expect } from "@playwright/test";
import { query } from "../../helpers/db.mjs";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  db,
  dropShifts,
  finalBill,
  inCash,
  openDeskShift,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

const lookup = await import("../../../server/services/billing/patientLookup.js");
const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
const REF = `P_${parseInt(tag, 16)}`;
const PHONE = `9${String(parseInt(tag, 16)).padStart(9, "0")}`;
const OLD = `P4 OldBill ${tag}`;
const OLD_FILE = `F4OldBill-${tag}`;
let ids;
let old;
let here;

const searchbox = (page) => page.getByRole("searchbox", { name: "Search today's patients" });
const others = (page) => page.getByRole("region", { name: "Other patients" });
const openDesk = (page) => gotoReady(page, `${RECEPTION}?tab=bill`, () => searchbox(page));

test.describe.serial("BC-03 find any patient at the counter and open their bills", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(0);
    old = await finalBill(ids, "OldBill", [{ item: ids.brace }], { pay: inCash });
    old.patient = old.bill.patient_id;
    await query(`UPDATE giniflow_visits SET visit_date = visit_date - 40 WHERE id = $1`, [
      old.visit,
    ]);
    await query(
      `UPDATE appointments SET appointment_date = appointment_date - 40 WHERE patient_id = $1`,
      [old.patient],
    );
    await query(`UPDATE patients SET ref_no = $2, phone = $3 WHERE id = $1`, [
      old.patient,
      REF,
      PHONE,
    ]);
    here = await extraVisit(ids, "HereNow");
    await query(`UPDATE patients SET ref_no = $2 WHERE id = $1`, [here.patient, `${REF}9`]);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. name, file no, ref no and phone all find the patient, and blocked patients stay out", async () => {
    const found = async (q) =>
      (await lookup.searchCounterPatients(q, db)).patients.map((row) => row.id);
    for (const q of [
      OLD,
      `oldbill ${tag}`,
      OLD_FILE,
      REF,
      REF.toLowerCase(),
      PHONE,
      `+91 ${PHONE.slice(0, 5)} ${PHONE.slice(5)}`,
    ]) {
      expect(await found(q), q).toContain(old.patient);
    }
    await query(`UPDATE patients SET is_blocked = TRUE WHERE id = $1`, [old.patient]);
    expect(await found(OLD)).not.toContain(old.patient);
    await query(`UPDATE patients SET is_blocked = FALSE WHERE id = $1`, [old.patient]);
  });

  test("2. the routes need the billing desk, a long enough search and a real patient", async () => {
    const status = async (role, url) => (await (await apiAs(role)).get(url)).status();
    const search = "/api/billing/counter/patient-search";
    expect(await status("reception", `${search}?q=${tag}`)).toBe(200);
    expect(await status("reception", `${search}?q=ab`)).toBe(400);
    expect(await status("reception", `/api/billing/patients/${old.patient}/bills`)).toBe(200);
    expect(await status("reception", "/api/billing/patients/2147483600/bills")).toBe(404);
    expect(await status("reception", "/api/billing/patients/abc/bills")).toBe(400);
    expect(await status("nurse", `${search}?q=${tag}`)).toBe(403);
    expect(await status("nurse", `/api/billing/patients/${old.patient}/bills`)).toBe(403);
  });

  test("3. searching a ref number lists a patient who isn't here today and opens their old bill", async ({
    page,
  }, info) => {
    await loginAs(page, "reception");
    await openDesk(page);
    await searchbox(page).fill(REF);
    const row = others(page).getByRole("button", { name: new RegExp(OLD) });
    await expect(row).toContainText(OLD_FILE);
    await expect(row).toContainText(`Ref ${REF}`);
    await expect(row).toContainText(PHONE);
    await row.click();
    await expect(page).toHaveURL(new RegExp(`patient=${old.patient}`));
    await expect(page.getByText("No visit on the floor today")).toBeVisible();
    const bills = page.getByRole("region", { name: "All bills" });
    await expect(bills).toContainText(old.bill.bill_no);
    await page.screenshot({ path: info.outputPath("patient.png") });
    await bills.getByRole("button", { name: `Open bill ${old.bill.bill_no}` }).click();
    await expect(page).toHaveURL(new RegExp(`bill=${old.bill.id}`));
    await expect(page.getByRole("region", { name: "Bill actions" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Patient", exact: true })).toContainText(OLD);
    await page.screenshot({ path: info.outputPath("bill.png") });
  });

  test("4. a patient here today is found by ref number in today's list and opens today's bill", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    await openDesk(page);
    await searchbox(page).fill(`${REF}9`);
    const row = page.getByRole("button", { name: new RegExp(`P4 HereNow ${tag}`) });
    await expect(row).toHaveCount(1, { timeout: 45000 });
    await expect(others(page)).toContainText("No other patient matches");
    await row.click();
    await expect(page).toHaveURL(new RegExp(`visit=${here.visit}`));
    await expect(page.getByRole("region", { name: "Totals and payment" })).toBeVisible();
  });

  test("5. a full or partly typed bill number finds the patient, today or not", async ({
    page,
  }) => {
    const billNo = old.bill.bill_no;
    const running = billNo.match(/\d+$/)[0];
    const api = await apiAs("reception");
    const found = async (q) => {
      const url = `/api/billing/counter/patient-search?q=${encodeURIComponent(q)}`;
      return (await (await api.get(url)).json()).patients.map((row) => row.id);
    };
    expect(await found(billNo)).toEqual([old.patient]);
    expect(await found(billNo.toLowerCase())).toEqual([old.patient]);
    expect(await found(running)).toContain(old.patient);

    const {
      rows: [day],
    } = await query(`SELECT visit_date::text AS day FROM giniflow_visits WHERE id = $1`, [
      old.visit,
    ]);
    const list = async (q) => {
      const url = `/api/billing/counter/patients?date=${day.day}&q=${encodeURIComponent(q)}`;
      const body = await (await api.get(url)).json();
      return [body.toBill, body.billed, body.waiting].flat().map((row) => row.patientId);
    };
    expect(await list(billNo)).toEqual([old.patient]);
    expect(await list(`${billNo}9`)).toEqual([]);

    await query(`UPDATE patients SET is_blocked = TRUE WHERE id = $1`, [old.patient]);
    expect(await found(billNo)).toEqual([]);
    expect(await list(billNo)).toEqual([]);
    await query(`UPDATE patients SET is_blocked = FALSE WHERE id = $1`, [old.patient]);

    await loginAs(page, "reception");
    await openDesk(page);
    await searchbox(page).fill(billNo);
    await others(page)
      .getByRole("button", { name: new RegExp(OLD) })
      .click();
    await expect(page.getByRole("region", { name: "All bills" })).toContainText(billNo);
  });

  test("6. the lab opens a home collection bill and can refund it, on screen and on the server", async ({
    page,
  }) => {
    for (const role of ["lab", "lab_admin"]) {
      const api = await apiAs(role);
      expect((await api.get(`/api/billing/bills/${old.bill.id}/creditable`)).status()).toBe(200);
      expect((await api.get("/api/billing/refunds")).status()).toBe(200);
      expect((await api.get(`/api/billing/visits/${old.visit}/bills`)).status()).toBe(200);
    }
    const url = (path) => `${path}visit=${old.visit}&bill=${old.bill.id}`;
    const actions = page.getByRole("region", { name: "Bill actions" });
    await loginAs(page, "lab");
    await page.goto(url("/giniflow/station/lab/collection?"));
    await expect(actions.getByRole("button", { name: /Print/ }).first()).toBeVisible();
    await expect(actions.getByRole("button", { name: /^Refund/ })).toBeVisible();
  });
});
