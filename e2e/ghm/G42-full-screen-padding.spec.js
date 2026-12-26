import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { query } from "../helpers/db.mjs";

const PADDING = 6;
const patients = [];

test.beforeAll(async () => {
  for (let index = 0; index < 30; index += 1) {
    const patient = await buildPatient();
    patients.push(patient);
    await query(
      `INSERT INTO appointments
         (patient_id, file_no, patient_name, phone, doctor_name, appointment_date, time_slot,
          status, visit_type, patient_category)
       VALUES ($1, $2, $3, $4, 'Dr E2E Banshali',
               (NOW() AT TIME ZONE 'Asia/Kolkata')::date, '12:30 PM to 1 PM', 'scheduled',
               'Follow-Up', NULL)`,
      [patient.id, patient.file_no, patient.name, patient.phone],
    );
  }
});

test.afterAll(async () => {
  const ids = patients.map((patient) => patient.id);
  await query(`DELETE FROM appointments WHERE patient_id = ANY($1::int[])`, [ids]);
  await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [ids]);
});

test("G42 full screen keeps the list away from the screen edges", async ({ page }, info) => {
  await loginAs(page, "obt_one");
  const button = page.getByRole("button", { name: "Full screen" });
  await gotoReady(page, "/ghm?tab=by_date", () => page.locator(".tbl-wrap"));
  await button.click();
  await expect(page.getByRole("button", { name: "Exit full screen" })).toBeVisible();

  const { width, height } = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const table = await page.locator(".ghm--full .tbl-wrap").boundingBox();
  const header = await page.locator(".ghm--full .ghm__hdr").boundingBox();
  const loadMoreBottom = await page
    .locator(".ghm--full .ghm__load-more")
    .evaluate((element) => element.getBoundingClientRect().bottom);
  await page.screenshot({ path: info.outputPath("full-screen.png") });

  expect(header.y).toBeGreaterThanOrEqual(PADDING);
  expect(table.x).toBeGreaterThanOrEqual(PADDING);
  expect(table.x + table.width).toBeLessThanOrEqual(width - PADDING);
  expect(table.y + table.height).toBeLessThanOrEqual(height - PADDING);
  expect(loadMoreBottom).toBeLessThanOrEqual(height - PADDING);
});

test("G42 the page uses the full width on a wide screen", async ({ page }) => {
  await page.setViewportSize({ width: 2200, height: 1000 });
  await loginAs(page, "obt_one");
  await gotoReady(page, "/ghm?tab=by_date", () =>
    page.getByRole("button", { name: "Full screen" }),
  );
  const { pageWidth, availableWidth } = await page.locator(".ghm").evaluate((element) => {
    const parent = getComputedStyle(element.parentElement);
    return {
      pageWidth: element.getBoundingClientRect().width,
      availableWidth:
        element.parentElement.clientWidth -
        parseFloat(parent.paddingLeft) -
        parseFloat(parent.paddingRight),
    };
  });
  expect(pageWidth).toBeGreaterThan(1600);
  expect(Math.abs(pageWidth - availableWidth)).toBeLessThanOrEqual(1);
});

test("G42 booking status and category take only the width they need", async ({ page }, info) => {
  await loginAs(page, "obt_one");
  const cells = page.locator(".tbl td.tbl__fit");
  await gotoReady(page, "/ghm?tab=by_date", () => cells.first());
  const labels = await cells
    .locator(".doc-dd__label")
    .evaluateAll((elements) => elements.map((el) => el.scrollWidth - el.clientWidth));
  await page.screenshot({ path: info.outputPath("compact-columns.png") });
  expect(Math.max(...labels)).toBeLessThanOrEqual(1);
  for (const name of ["Booking Status", "Category"]) {
    const header = page.getByRole("columnheader", { name, exact: true });
    expect((await header.boundingBox()).width).toBeLessThan(140);
  }
});

test("G42 the summary pills stay on one line and scroll sideways", async ({ page }, info) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await loginAs(page, "obt_one");
  const pills = page.locator(".summary__pills .spill");
  await gotoReady(page, "/ghm?tab=by_date", () => pills.first());
  const tops = await pills.evaluateAll((elements) =>
    elements.map((element) => Math.round(element.getBoundingClientRect().top)),
  );
  expect(new Set(tops).size).toBe(1);
  const bar = page.locator(".summary");
  expect(await bar.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await pills.last().scrollIntoViewIfNeeded();
  expect(await bar.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(pills.last()).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("summary-scroll.png") });
});

test("G42 a long category is shown in full", async ({ page }) => {
  await query(`UPDATE appointments SET patient_category = 'himachal_govt' WHERE patient_id = $1`, [
    patients[0].id,
  ]);
  await loginAs(page, "obt_one");
  const label = page.locator("td.tbl__fit .doc-dd__label", { hasText: "Himachal Government" });
  await gotoReady(page, "/ghm?tab=by_date", () => label.first());
  expect(await label.first().evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
    1,
  );
});
