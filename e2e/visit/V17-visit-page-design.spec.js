import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";

const SHOTS = process.env.E2E_SHOTS;
const BASE = "/api/patient-history";
const TABS = ["Visit", "Labs", "Exam", "History", "Docs", "Med Card", "Logged Data", "Notes"];

let patient;

const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/visit-${name}.png` });
};

const historyButton = (page) => page.getByRole("button", { name: "Patient history" });
const historyPanel = (page) => page.getByRole("dialog");

const open = async (page, role, query = "") => {
  await loginAs(page, role);
  await gotoReady(page, `/visit?patient=${patient.id}${query}`, () => historyButton(page), {
    timeout: 30000,
  });
};

test.describe("V17 the Visit page looks like the other pages and shows patient history", () => {
  test.beforeAll(async () => {
    patient = await buildPatient({
      name: `Visit Design ${Date.now()} Ramanpreet Kaur Dhillon`,
      phone: "9811122233",
      allergy_status: "known",
      allergy_note: "Penicillin",
    });
    await insertRow("documents", {
      patient_id: patient.id,
      doc_type: "lab_report",
      title: "Old thyroid report",
      file_name: "file.pdf",
      storage_path: `v17/${patient.id}.pdf`,
      doc_date: "2025-03-04",
    });
    for (const [label, status] of [
      ["Type 2 Diabetes Mellitus", "Uncontrolled"],
      ["Hypertension", "Controlled"],
    ])
      await insertRow("diagnoses", {
        patient_id: patient.id,
        diagnosis_id: label.toLowerCase().replaceAll(" ", "_"),
        label,
        status,
      });
    for (const [name, dose] of [
      ["Glycomet GP 2 Forte Sustained Release Tablet", "2/500 mg"],
      ["Telma 40", "40 mg"],
    ])
      await insertRow("medications", {
        patient_id: patient.id,
        name,
        dose,
        frequency: "OD",
        timing: "Before breakfast",
        is_active: true,
      });
    for (const [day, result] of [
      ["2025-03-04", 9.1],
      ["2025-09-04", 8.2],
    ])
      await insertRow("lab_results", {
        patient_id: patient.id,
        test_date: day,
        panel_name: "Diabetes",
        test_name: "HbA1c",
        result,
        unit: "%",
        flag: "H",
        ref_range: "4 - 5.6",
      });
    await insertRow("vitals", {
      patient_id: patient.id,
      bp_sys: 150,
      bp_dia: 92,
      weight: 71.5,
      height: 165,
      pulse: 82,
    });
  });

  test("1. the shared header, patient card and every section tab show", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await open(page, "rahul");
    await expect(page.getByRole("heading", { level: 1, name: "Visit" })).toBeVisible();
    await expect(page.locator(".station-bar")).toHaveCount(1);
    await expect(page.locator(".app > .header")).toHaveCount(0);
    const card = page.getByRole("region", { name: "Patient", exact: true });
    await expect(card).toContainText(patient.name);
    await expect(card).toContainText("Allergies: Penicillin");
    await shot(page, "desktop");
    const tabs = page.getByRole("group", { name: "Visit sections" });
    for (const name of TABS) {
      const tab = tabs.getByRole("button", { name: new RegExp(`^${name}`) });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
      await shot(page, `tab-${name.replace(" ", "")}`);
    }
    await tabs.getByRole("button", { name: /^Visit/ }).click();
    for (const name of ["Symptoms", "Diagnoses", "Medications", "Plan", "Doctor Summary"]) {
      await page.getByRole("button", { name, exact: true }).first().click();
      await page.waitForTimeout(600);
      await shot(page, `part-${name.replace(" ", "")}`);
    }
    expect(errors).toEqual([]);
  });

  test("2. a consultant opens the history on the same page, without bills", async ({ page }) => {
    await open(page, "rahul");
    const url = page.url();
    await historyButton(page).click();
    await expect(historyPanel(page)).toContainText(patient.name);
    await expect(historyPanel(page).getByRole("button", { name: /^Bills/ })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Money summary" })).toHaveCount(0);
    await historyPanel(page)
      .getByRole("button", { name: /^Lab reports/ })
      .click();
    await expect(historyPanel(page)).toContainText("Old thyroid report");
    const chosen = historyPanel(page).getByRole("button", { name: /^Lab reports/ });
    await expect(chosen).toHaveCSS("border-top-width", "0px");
    await expect(historyPanel(page).locator(".dp-inner")).toHaveCSS("padding-left", "16px");
    await shot(page, "history");
    await page.keyboard.press("Escape");
    await expect(historyPanel(page)).toHaveCount(0);
    expect(page.url()).toBe(url);
  });

  test("3. an admin also sees bills", async ({ page }) => {
    await open(page, "admin");
    await historyButton(page).click();
    await expect(historyPanel(page).getByRole("button", { name: /^Bills/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "Money summary" })).toBeVisible();
    await shot(page, "history-admin");
  });

  test("4. the server keeps bills from doctors and search from everyone but reception", async () => {
    for (const role of ["rahul"]) {
      const api = await apiAs(role);
      const summary = await (await api.get(`${BASE}/${patient.id}`)).json();
      expect(summary.money).toBeNull();
      expect(summary.counts).not.toHaveProperty("bills");
      expect(summary.counts["lab-reports"]).toBe(1);
      const status = async (path) => (await api.get(`${BASE}/${path}`)).status();
      expect(await status(`${patient.id}/prescriptions`)).toBe(200);
      expect(await status(`${patient.id}/bills`)).toBe(403);
      expect(await status(`search?q=Visit`)).toBe(403);
      expect(
        await status(`${patient.id}/pharmacy-bills/00000000-0000-4000-8000-000000000000/bill.pdf`),
      ).toBe(403);
      await api.dispose();
    }
    const nurse = await apiAs("nurse");
    expect((await nurse.get(`${BASE}/${patient.id}`)).status()).toBe(403);
    await nurse.dispose();
  });

  test("5. Print opens by keyboard and Escape returns to the button", async ({ page }) => {
    await open(page, "rahul");
    const print = page.getByRole("button", { name: "Print", exact: true });
    await print.press("Enter");
    const menu = page.getByRole("menu", { name: "Print" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Prescription", "Medicine Card", "Both"]);
    await shot(page, "print");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(print).toBeFocused();
  });

  test("6. Gini AI opens, and End Visit asks before ending", async ({ page }) => {
    const appointment = await insertRow("appointments", {
      patient_id: patient.id,
      patient_name: patient.name,
      appointment_date: new Date().toISOString().slice(0, 10),
      status: "in_visit",
    });
    await open(page, "rahul", `&appt=${appointment.id}`);
    await page.getByRole("button", { name: "Gini AI" }).first().click();
    await expect(page.locator(".aip.open, .aip.on")).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, "ai");
    await page.getByRole("button", { name: "Gini AI" }).first().click();
    await page.getByRole("button", { name: "End Visit" }).first().click();
    await expect(page.locator(".mo.open, .mo.on, .mbox").first()).toBeVisible();
    await shot(page, "end");
  });

  test("7. on a phone nothing runs off the side", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "rahul");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide).toBeLessThanOrEqual(390);
    await expect(page.getByText("Allergies: Penicillin")).toBeVisible();
    await shot(page, "phone");
    await historyButton(page).click();
    await expect(historyPanel(page)).toBeVisible();
    await shot(page, "phone-history");
  });
});
