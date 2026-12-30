import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

const tag = newTag();
const NAME = `P4 Reads ${tag}`;
const EMPTY = `P4 NoReads ${tag}`;
const URL = "/giniflow/station/lab/processing";
let ids;
let made;
let empty;

const readingsUrl = (patient) => `/api/giniflow/stations/lab/history/patient/${patient}/readings`;

async function finishedOrder(label) {
  const visit = await extraVisit(ids, label, { healthray: false });
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
     VALUES ($1, 'checked_in', 'reception')`,
    [visit.visit],
  );
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      amount_paid, sample_status, kind, uploaded_at)
     VALUES ($1, 'today', 'paid', 500, 500, 'uploaded', 'lab', now()) RETURNING id`,
    [visit.visit],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
     VALUES ($1, 'HbA1c', 100)`,
    [id],
  );
  return { ...visit, order: id };
}

const addReading = (reading) =>
  query(
    `INSERT INTO lab_results (patient_id, test_name, canonical_name, test_date, result,
                              result_text, unit, ref_range, source, lab_order_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      made.patient,
      reading.name,
      reading.canonical ?? null,
      reading.day,
      reading.value ?? null,
      reading.text ?? null,
      reading.unit ?? null,
      reading.range ?? null,
      reading.source ?? "lab",
      reading.order ?? null,
    ],
  );

const openPane = async (page, name) => {
  const card = page.locator(".lab-pt").filter({ hasText: name });
  await gotoReady(page, URL, () => card);
  await card.getByText(name).first().click();
  return page.getByRole("dialog", { name: "Lab order" });
};

const popupOf = (page) => page.getByRole("dialog", { name: "Past readings", exact: true });

test.describe.serial("G221 past readings of a lab patient", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await finishedOrder("Reads");
    empty = await finishedOrder("NoReads");
    const hba1c = { name: "HbA1c", canonical: "HbA1c", unit: "%", range: "4 - 5.6" };
    await addReading({ ...hba1c, day: ids.day, value: 7.5, order: made.order });
    await addReading({ ...hba1c, day: ids.day, value: 7.5, source: "report_extract" });
    for (const [day, value] of [
      ["2026-05-04", 8.1],
      ["2025-11-03", 8.6],
      ["2025-05-05", 9.2],
      ["2024-11-06", 9.9],
      ["2024-05-07", 5.1],
    ])
      await addReading({ ...hba1c, name: "Glycated Hemoglobin", day, value });
    await addReading({ name: "Urine Ketones", day: "2025-05-05", text: "Absent" });
    await addReading({ name: "Weight", canonical: "Weight", day: "2025-05-05", value: 80 });
  });
  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE patient_id = ANY($1::int[])`, [
      [made?.patient, empty?.patient].filter(Boolean),
    ]);
    await tearDown(ids);
  });

  test("1. readings are grouped by test, newest first, without copies or vitals", async () => {
    const api = await apiAs("lab_admin");
    const { tests, more } = await (await api.get(readingsUrl(made.patient))).json();
    await api.dispose();
    expect(more).toBe(false);
    expect(tests.map(({ name }) => name).sort()).toEqual(["HbA1c", "Urine Ketones"]);
    const { readings } = tests.find(({ name }) => name === "HbA1c");
    expect(readings.map(({ value }) => value)).toEqual(["7.5", "8.1", "8.6", "9.2", "9.9", "5.1"]);
    expect(readings[0]).toMatchObject({ source: "Lab", flag: "HIGH", day: ids.day });
    expect(readings[5].flag).toBeNull();
  });

  test("2. the popup lists, expands and searches the readings", async ({ page }) => {
    await loginAs(page, "lab_admin");
    const pane = await openPane(page, NAME);
    await pane.getByRole("button", { name: "Past readings" }).click();
    const popup = popupOf(page);
    await expect(popup).toContainText(NAME);
    await expect(popup.getByRole("tab", { name: "By date" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const headings = popup.getByRole("columnheader");
    await expect(headings).toHaveCount(7);
    await expect(headings.nth(0)).toHaveText("Test");
    await expect(headings.nth(2)).toHaveText("04/May/2026");
    await expect(headings.nth(6)).toHaveText("07/May/2024");
    const hba1c = popup.getByRole("row", { name: /^HbA1c/ }).getByRole("cell");
    await expect(hba1c.nth(0)).toContainText("7.5");
    await expect(hba1c.nth(1)).toContainText("8.1");
    await expect(hba1c.nth(5)).toContainText("5.1");
    const ketones = popup.getByRole("row", { name: /^Urine Ketones/ }).getByRole("cell");
    await expect(ketones.nth(0)).toHaveText("—");
    await expect(ketones.nth(3)).toContainText("Absent");
    if (process.env.E2E_SHOTS) {
      const size = page.viewportSize();
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/past-readings-dates.png` });
      await page.setViewportSize({ width: 420, height: 800 });
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/past-readings-dates-phone.png` });
      await page.setViewportSize(size);
    }
    await popup.getByRole("tab", { name: "By test" }).click();
    await expect(popup.getByRole("cell", { name: /7\.5 % High/ })).toBeVisible();
    await expect(popup.getByRole("row", { name: /Latest.*Down 0\.6/ })).toBeVisible();
    await expect(popup).not.toContainText("5.1 %");
    await popup.getByRole("button", { name: "Show 1 older HbA1c readings" }).click();
    await expect(popup).toContainText("5.1 %");
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/past-readings.png` });
    if (process.env.E2E_SHOTS) {
      const size = page.viewportSize();
      await page.setViewportSize({ width: 420, height: 800 });
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/past-readings-phone.png` });
      await page.setViewportSize(size);
    }
    await popup.getByRole("textbox").fill("ketones");
    await expect(popup).toContainText("Absent");
    await expect(popup).not.toContainText("7.5 %");
    await popup.getByRole("button", { name: "Back" }).click();
    await expect(popup).toHaveCount(0);
    await expect(pane).toBeVisible();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/past-readings-button.png` });
  });

  test("3. a patient without readings and a failed load both say so", async ({ page }) => {
    await loginAs(page, "lab_admin");
    const pane = await openPane(page, EMPTY);
    await page.route("**/readings", (route) => route.fulfill({ status: 400, json: {} }));
    await pane.getByRole("button", { name: "Past readings" }).click();
    const popup = popupOf(page);
    const retry = popup.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible({ timeout: 20_000 });
    await page.unroute("**/readings");
    await retry.click();
    await expect(popup).toContainText("No lab readings are saved for this patient yet.");
  });

  test("4. other roles, bad ids and blocked patients are kept out", async () => {
    const reception = await apiAs("reception");
    expect((await reception.get(readingsUrl(made.patient))).status()).toBe(403);
    await reception.dispose();
    const api = await apiAs("lab_admin");
    expect((await api.get(readingsUrl("abc"))).status()).toBe(400);
    await query(`UPDATE patients SET is_blocked = TRUE WHERE id = $1`, [made.patient]);
    expect((await api.get(readingsUrl(made.patient))).status()).toBe(404);
    await query(`UPDATE patients SET is_blocked = FALSE WHERE id = $1`, [made.patient]);
    await api.dispose();
  });
});
