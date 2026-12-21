import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { one, query } from "../helpers/db.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { pickOption } from "../helpers/pickers.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const options = await import("../../server/services/patientApp/serviceOptions.js");
const requests = await import("../../server/services/patientApp/serviceRequests.js");

const tag = crypto.randomBytes(3).toString("hex");
const SHOTS = process.env.ARP_SHOTS;
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};
const openDay = () => {
  for (let d = 5; ; d += 1) {
    const day = new Date(Date.now() + d * 86_400_000).toLocaleDateString("en-CA", {
      timeZone: "Asia/Kolkata",
    });
    if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) return day;
  }
};

test.describe.serial("App requests show the price offered at the time", () => {
  const seed = {};

  test.beforeAll(async () => {
    const day = openDay();
    const person = async (label) => buildPatient({ name: `ARP ${label} ${tag}` });
    const option = (service_id, name, price, extra = {}) =>
      options.createOption(
        { service_id, name: `${name} ${tag}`, price, is_active: true, ...extra },
        null,
      );
    seed.physio = await person("Physio");
    seed.scan = await person("Scan");
    seed.lab = await person("Lab");
    seed.doctor = await person("Doctor");
    seed.single = await option("physio", "Single session", 600);
    const pack = await option("physio", "Ten sessions", 5000, { plan: "package", sessions: 10 });
    const mri = await option("mri", "MRI knee", 6500);
    const ct = await option("ct", "CT head", null);
    const ask = (patient, serviceId, optionId, endDate = null) =>
      requests.createServiceRequest(patient.id, { serviceId, date: day, optionId, endDate });
    await ask(seed.physio, "physio", seed.single.id);
    await ask(seed.physio, "physio", pack.id, day);
    await ask(seed.scan, "mri", mri.id);
    await ask(seed.scan, "ct", ct.id);
    await ask(seed.doctor, "diabetes", null);
    await options.updateOption(seed.single.id, { price: 999 });

    seed.offer = await one(
      `INSERT INTO app_offers (title, kind, value) VALUES ($1, 'percent', 20) RETURNING id`,
      [`Early bird ${tag}`],
    );
    const items = [
      { test_name: "HbA1c", price: 600, price_known: true },
      { test_name: "Lipid profile", price: 400, price_known: true },
      { test_name: "Rare test", price: null, price_known: false },
    ];
    await query(
      `INSERT INTO lab_test_requests (patient_id, test_names, collection_type, items, subtotal,
                                      offer_id, discount_amount, est_total, preferred_collection_date)
       VALUES ($1, $2, 'hospital', $3::jsonb, 1000, $4, 200, 800, $5)`,
      [seed.lab.id, items.map((i) => i.test_name), JSON.stringify(items), seed.offer.id, day],
    );
    await query(`UPDATE app_offers SET value = 5 WHERE id = $1`, [seed.offer.id]);
  });

  test.afterAll(async () => {
    const ids = [seed.physio, seed.scan, seed.lab, seed.doctor].filter(Boolean).map((p) => p.id);
    await query(`DELETE FROM app_service_requests WHERE patient_id = ANY($1)`, [ids]);
    await query(`DELETE FROM lab_test_requests WHERE patient_id = ANY($1)`, [ids]);
    await query(`DELETE FROM app_service_options WHERE name LIKE $1`, [`%${tag}%`]);
    if (seed.offer) await query(`DELETE FROM app_offers WHERE id = $1`, [seed.offer.id]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [ids]);
  });

  const deskTable = (page) => page.getByRole("table", { name: "Booking requests from the app" });

  test("1. the desk sees the price saved with the request, not today's", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/desk-requests?tab=services", () => deskTable(page));
    await page.getByRole("textbox", { name: "Search patients" }).fill(tag);
    const row = (text) =>
      deskTable(page)
        .getByRole("row")
        .filter({ hasText: `${text} ${tag}` });
    await expect(row("Single session")).toContainText("₹600");
    await expect(row("Single session")).not.toContainText("999");
    await expect(row("Ten sessions")).toContainText("₹5,000");
    await expect(row("Ten sessions")).toContainText("for the package");
    await expect(row("ARP Doctor")).toContainText("Not quoted");
    await shot(page, "desk");

    const header = deskTable(page).getByRole("columnheader", { name: /Price offered/ });
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await expect(deskTable(page).locator("tbody tr").first()).toContainText("₹5,000");

    await row("Single session")
      .getByRole("button", { name: /^Offer a slot to/ })
      .click();
    await expect(page.getByRole("dialog")).toContainText("₹600");
    await shot(page, "desk-accept");
  });

  test("2. every filter is in the popup and shows as a chip", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/desk-requests?tab=services", () => deskTable(page));
    await page.getByRole("textbox", { name: "Search patients" }).fill(tag);
    const rows = deskTable(page).getByRole("row").filter({ hasText: tag });
    await expect(rows).toHaveCount(3);
    const chips = page.getByRole("list", { name: "Filters in use" });
    await expect(chips).toHaveText("Status: New requests");

    await page.getByRole("button", { name: /^Filters/ }).click();
    const popup = page.getByRole("dialog", { name: "Filter requests" });
    await pickOption(popup, "Plan", "Package");
    await shot(page, "desk-filters");
    await expect(rows).toHaveCount(3);
    await popup.getByRole("button", { name: "Apply filters" }).click();
    await expect(popup).toHaveCount(0);
    await expect(rows).toHaveCount(1);
    await expect(chips).toContainText("Plan: Package");

    await page.getByRole("button", { name: "Remove filter Plan: Package" }).click();
    await expect(rows).toHaveCount(3);

    await page.getByRole("button", { name: /^Filters/ }).click();
    await pickOption(popup, "Status", "Declined");
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);
    await expect(chips).toHaveText("Status: New requests");
    await page.getByRole("button", { name: /^Filters/ }).click();
    await pickOption(popup, "Status", "Declined");
    await popup.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByText("No requests match")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(chips).toHaveText("Status: New requests");
  });

  test("3. the lab sees scan prices and the lab bill with its discount", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, "/giniflow/station/lab/collection?view=requests", () =>
      page.getByText(seed.lab.name),
    );
    const lab = page.getByRole("table", { name: "Lab tests booked in the app" });
    const row = lab.getByRole("row").filter({ hasText: seed.lab.name });
    await expect(row).toContainText("₹800");
    await expect(row).toContainText("₹1,000");
    await expect(row).toContainText(`₹200 off · Early bird ${tag}`);
    await expect(row).toContainText("1 test not priced");
    await row.getByText("Price of each test").click();
    await expect(row.getByRole("listitem").filter({ hasText: "HbA1c" })).toContainText("₹600");
    await expect(deskTable(page).getByRole("row").filter({ hasText: `MRI knee` })).toContainText(
      "₹6,500",
    );
    await expect(deskTable(page).getByRole("row").filter({ hasText: `CT head` })).toContainText(
      "Price on request",
    );
    await shot(page, "lab");
    await row.getByRole("button", { name: /^Approve/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Price offered in the app");
    await shot(page, "lab-approve");
  });

  test("4. nothing scrolls sideways on smaller screens", async ({ page }) => {
    await loginAs(page, "admin");
    for (const width of [1366, 768, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const tab of ["services", "dates", "desk"]) {
        await gotoReady(page, `/desk-requests?tab=${tab}`, () =>
          page.getByRole("button", { name: /^Filters/ }),
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          `${tab} at ${width}px`,
        ).toBe(0);
        await page.getByRole("button", { name: /^Filters/ }).click();
        await expect(page.getByText("Status", { exact: true }).last()).toBeVisible();
        await shot(page, `${tab}-${width}`);
      }
    }
  });
});
