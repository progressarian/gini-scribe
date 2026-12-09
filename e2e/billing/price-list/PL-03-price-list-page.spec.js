import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../../helpers/auth.mjs";
import { one, query } from "../../helpers/db.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { fieldName, pickOption, pickDate } from "../../helpers/pickers.mjs";
import { financialYearEnd } from "../../../shared/financialYear.js";

const tag = crypto.randomBytes(3).toString("hex");
const TOP = { code: `pl3_${tag}`, label: `PL3 CGHS ${tag}` };
const SUB = { code: `pl3_paid_${tag}`, label: "Paid" };
const SUB_LABEL = `${TOP.label} › ${SUB.label}`;
const DRESSING = `PL3 Dressing ${tag}`;
const SUTURE = `PL3 Suture ${tag}`;
const seed = {};

const showDate = (iso) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
const grid = (page) => page.getByRole("table", { name: "Price list" });
const cell = (page, category, item) =>
  grid(page).getByLabel(`${category} price for ${item}`, { exact: true });
const ratesOf = (scheme) =>
  query(
    `SELECT r.rate::text, r.valid_from::text, r.valid_to::text, i.name
       FROM category_item_rates r JOIN service_items i ON i.id = r.service_item_id
      WHERE r.scheme_code = $1 ORDER BY i.name, r.valid_from`,
    [scheme],
  ).then((r) => r.rows);

async function openPriceList(page) {
  await loginAs(page, "reception_admin");
  await gotoReady(page, "/settings/price-list", () =>
    page.getByRole("button", { name: fieldName("Show") }),
  );
  await pickOption(page, "Show", "Procedures");
  await page.getByLabel("Search", { exact: true }).fill(tag);
  await expect(grid(page).getByRole("row")).toHaveCount(3);
}

test.describe.serial("PL-03 price list page", () => {
  test.describe.configure({ retries: 1 });

  test.beforeAll(async () => {
    const api = await apiAs("admin");
    const post = async (path, data) => {
      const response = await api.post(`/api/billing/master/${path}`, { data });
      expect(response.status(), `${path} ${JSON.stringify(data)}`).toBe(201);
      return response.json();
    };
    const group = await post("groups", { code: `PL3G_${tag}`, name: `PL3 Care ${tag}` });
    const sub = await post("subgroups", { group_id: group.id, code: `PL3S_${tag}`, name: "Care" });
    for (const [code, name, price] of [
      ["D", DRESSING, 250],
      ["S", SUTURE, 600],
    ]) {
      await post("items", {
        code: `PL3${code}_${tag}`,
        name,
        subgroup_id: sub.id,
        base_price: price,
        kind: "procedure",
      });
    }
    await post("categories", TOP);
    await post("categories", { ...SUB, parent_code: TOP.code });
    await api.dispose();
    seed.today = (await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS d`)).d;
  });

  test.afterAll(async () => {
    await query(`DELETE FROM category_item_rates WHERE scheme_code LIKE $1`, [`pl3%${tag}`]);
    await query(
      `DELETE FROM service_item_price_history WHERE service_item_id IN
         (SELECT id FROM service_items WHERE code LIKE $1)`,
      [`PL3%${tag}`],
    );
    await query(`DELETE FROM service_items WHERE code LIKE $1`, [`PL3%${tag}`]);
    await query(`DELETE FROM service_subgroups WHERE code LIKE $1`, [`PL3%${tag}`]);
    await query(`DELETE FROM service_groups WHERE code LIKE $1`, [`PL3%${tag}`]);
    await query(`DELETE FROM patient_schemes WHERE parent_code = $1`, [TOP.code]);
    await query(`DELETE FROM patient_schemes WHERE code = $1`, [TOP.code]);
  });

  test("1. the settings tab opens every item with a price box per category", async ({ page }) => {
    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/category-rates", () =>
      page.getByRole("link", { name: "Price list" }),
    );
    await page.getByRole("link", { name: "Price list" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Price list" })).toBeVisible();
    await openPriceList(page);
    await expect(
      grid(page).getByRole("columnheader", { name: TOP.label, exact: true }),
    ).toBeVisible();
    await expect(
      grid(page).getByRole("columnheader", { name: SUB_LABEL, exact: true }),
    ).toBeVisible();
    await expect(cell(page, TOP.label, DRESSING)).toHaveValue("");
    await expect(cell(page, TOP.label, DRESSING)).toHaveAttribute("placeholder", "₹250");
    await expect(page.getByLabel("New prices from", { exact: true })).toHaveValue(
      showDate(seed.today),
    );
    await expect(page.getByLabel("Until", { exact: true })).toHaveValue(
      showDate(financialYearEnd(seed.today)),
    );
  });

  test("2. edited boxes are counted, and Discard puts them back", async ({ page }) => {
    await openPriceList(page);
    const save = page.getByRole("button", { name: /^Save/ });
    await expect(save).toBeDisabled();
    await cell(page, TOP.label, DRESSING).fill("2a10");
    await expect(cell(page, TOP.label, DRESSING)).toHaveValue("210");
    await expect(page.getByText("1 unsaved change", { exact: true })).toBeVisible();
    await expect(save).toHaveText("Save 1 change");
    await page.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(cell(page, TOP.label, DRESSING)).toHaveValue("");
    await expect(save).toBeDisabled();
    expect(await ratesOf(TOP.code)).toEqual([]);
  });

  test("3. Save stores every changed price until the financial year end", async ({ page }) => {
    await openPriceList(page);
    await cell(page, TOP.label, DRESSING).fill("210");
    await cell(page, SUB_LABEL, SUTURE).fill("480.50");
    await page.getByRole("button", { name: "Save 2 changes", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved 2 prices" })).toBeVisible();
    await expect(cell(page, TOP.label, DRESSING)).toHaveValue("210");
    await expect(cell(page, SUB_LABEL, DRESSING)).toHaveAttribute("placeholder", "₹210");
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    const end = financialYearEnd(seed.today);
    expect(await ratesOf(TOP.code)).toEqual([
      { rate: "210.00", valid_from: seed.today, valid_to: end, name: DRESSING },
    ]);
    expect(await ratesOf(SUB.code)).toEqual([
      { rate: "480.50", valid_from: seed.today, valid_to: end, name: SUTURE },
    ]);
  });

  test("3b. every price box in a row sits on one line, whatever its hint", async ({ page }) => {
    await openPriceList(page);
    const own = cell(page, TOP.label, DRESSING);
    const inherited = cell(page, SUB_LABEL, DRESSING);
    await expect(own).toHaveValue("210");
    await expect(inherited).toHaveValue("");
    const row = grid(page).getByRole("row", { name: new RegExp(DRESSING) });
    await expect(row).toContainText("Own price");
    await expect(row).toContainText(`From ${TOP.label}`);
    const tops = await row
      .locator("input")
      .evaluateAll((inputs) => inputs.map((input) => input.getBoundingClientRect().top));
    expect(tops.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
    await own.fill("215");
    await expect(row).toContainText("New price");
    const after = await row
      .locator("input")
      .evaluateAll((inputs) => inputs.map((input) => input.getBoundingClientRect().top));
    expect(Math.max(...after) - Math.min(...after)).toBeLessThan(1);
  });

  test("4. saving the price it already has is not a change", async ({ page }) => {
    await openPriceList(page);
    await cell(page, TOP.label, DRESSING).fill("211");
    await cell(page, TOP.label, DRESSING).fill("210");
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  });

  test("4b. the Show, Group and date pickers filter the list and set the saved dates", async ({
    page,
  }) => {
    await openPriceList(page);
    await pickOption(page, "Group", `PL3 Care ${tag}`);
    await expect(grid(page).getByRole("row")).toHaveCount(3);
    await pickOption(page, "Show", "Tests");
    await expect(grid(page).getByRole("row")).toHaveCount(0);
    await pickOption(page, "Show", "Procedures");
    await expect(grid(page).getByRole("row")).toHaveCount(3);

    const later = financialYearEnd(seed.today).replace(/-03-31$/, "-02-10");
    await pickDate(page, "New prices from", later);
    await expect(page.getByLabel("Until", { exact: true })).toHaveValue(
      showDate(financialYearEnd(later)),
    );
    const until = financialYearEnd(later).replace(/-03-31$/, "-03-20");
    await pickDate(page, "Until", until);
    await cell(page, TOP.label, SUTURE).fill("333");
    await page.getByRole("button", { name: "Save 1 change", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved 1 price" })).toBeVisible();
    expect((await ratesOf(TOP.code)).filter((r) => r.name === SUTURE)).toEqual([
      { rate: "333.00", valid_from: later, valid_to: until, name: SUTURE },
    ]);
  });

  test("4c. dates are typed straight into the field, or picked with the arrow keys", async ({
    page,
  }) => {
    await openPriceList(page);
    const from = page.getByLabel("New prices from", { exact: true });
    const layer = page.locator("[data-popover-layer]");
    const yearEnd = financialYearEnd(seed.today);
    const y = String(Number(yearEnd.slice(0, 4)) + 1);

    await expect(from).toHaveRole("textbox");
    await from.focus();
    await from.fill("31/02/2027");
    await from.press("Enter");
    await expect(page.getByRole("alert")).toHaveText("Enter a date like 15/03/2027.");
    await expect(from).toHaveAttribute("aria-invalid", "true");
    await from.fill("01/01/2020");
    await from.press("Tab");
    await expect(page.getByRole("alert")).toHaveText(/^Choose .+ or later\.$/);
    await expect(from).toHaveValue("01/01/2020");

    await from.fill(`1501${y}`);
    await from.press("Enter");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(from).toHaveValue(showDate(`${y}-01-15`));
    await expect(page.getByLabel("Until", { exact: true })).toHaveValue(
      showDate(financialYearEnd(`${y}-01-15`)),
    );

    await from.fill(`3 Feb ${y}`);
    await from.press("Tab");
    await expect(from).toHaveValue(showDate(`${y}-02-03`));

    await from.focus();
    await from.press("ArrowDown");
    await expect(layer.getByRole("button", { name: "3", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await expect(layer.getByRole("button", { name: "11", exact: true })).toBeFocused();
    await page.keyboard.press("PageDown");
    await expect(layer.getByText(/^March \d{4}$/)).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(from).toBeFocused();
    await expect(from).toHaveValue(showDate(`${y}-03-11`));

    await from.click();
    await expect(layer.getByText(/^March \d{4}$/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(layer).toHaveCount(0);
    await expect(from).toBeFocused();
  });

  test("5. only billing master staff can read or change the price list", async () => {
    for (const role of ["nurse", "reception", "lab"]) {
      const api = await apiAs(role);
      expect((await api.get("/api/billing/master/price-list")).status(), role).toBe(403);
      expect(
        (await api.put("/api/billing/master/price-list", { data: { changes: [] } })).status(),
        role,
      ).toBe(403);
      expect((await api.post("/api/billing/master/price-list/renew", { data: {} })).status()).toBe(
        403,
      );
      await api.dispose();
    }
  });
});
