import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { one, query } from "../../helpers/db.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { fieldName, pickOption, pickDate } from "../../helpers/pickers.mjs";

const tag = crypto.randomBytes(3).toString("hex");
const CATEGORIES = Array.from({ length: 12 }, (_, i) => ({
  code: `pl5_${i}_${tag}`,
  label: `PL5 Category ${i} ${tag}`,
}));
const ITEM_COUNT = 40;
const firstItem = `PL5 Item 00 ${tag}`;

const grid = (page) => page.getByRole("table", { name: "Price list" });
const box = (locator) => locator.evaluate((el) => el.getBoundingClientRect().toJSON());

async function openPriceList(page) {
  await loginAs(page, "reception_admin");
  await gotoReady(page, "/settings/price-list", () =>
    page.getByRole("button", { name: fieldName("Show") }),
  );
  await pickOption(page, "Show", "Procedures");
  await page.getByLabel("Search", { exact: true }).fill(`PL5 Item`);
  await expect(grid(page).getByRole("row")).toHaveCount(ITEM_COUNT + 1);
}

for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 820, height: 1180 },
]) {
  test.describe
    .serial(`PL-05 price list keeps its header and item column (${viewport.width})`, () => {
    test.use({ viewport });

    test.beforeAll(async () => {
      await query(`DELETE FROM service_items WHERE code LIKE 'PL5-%'`);
      for (const c of CATEGORIES) {
        await query(
          `INSERT INTO patient_schemes (code, label) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`,
          [c.code, c.label],
        );
      }
      const group = await one(
        `INSERT INTO service_groups (code, name) VALUES ($1, $2) RETURNING id`,
        [`PL5G-${tag}-${viewport.width}`, `PL5 group ${tag} ${viewport.width}`],
      );
      const sub = await one(
        `INSERT INTO service_subgroups (group_id, code, name) VALUES ($1, $2, 'PL5 sub') RETURNING id`,
        [group.id, `PL5S-${tag}-${viewport.width}`],
      );
      await query(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
         SELECT 'PL5-' || $1 || '-' || lpad(n::text, 2, '0'),
                'PL5 Item ' || lpad(n::text, 2, '0') || ' ' || $1, $2, 100 + n, 'procedure'
           FROM generate_series(0, $3 - 1) n`,
        [tag, sub.id, ITEM_COUNT],
      );
    });

    test.afterAll(async () => {
      await query(`DELETE FROM service_items WHERE code LIKE $1`, [`PL5-${tag}-%`]);
      await query(`DELETE FROM service_subgroups WHERE code = $1`, [
        `PL5S-${tag}-${viewport.width}`,
      ]);
      await query(`DELETE FROM service_groups WHERE code = $1`, [`PL5G-${tag}-${viewport.width}`]);
      await query(`DELETE FROM patient_schemes WHERE code LIKE $1`, [`pl5\\_%\\_${tag}`]);
    });

    test("1. the table box fits the window, so the page itself does not scroll", async ({
      page,
    }) => {
      await openPriceList(page);
      const scroller = grid(page).locator("xpath=..");
      const rect = await box(scroller);
      expect(rect.bottom).toBeLessThanOrEqual(viewport.height);
      const pageScroll = await page.evaluate(
        () => document.scrollingElement.scrollHeight - window.innerHeight,
      );
      expect(pageScroll).toBeLessThanOrEqual(2);
      const scrolls = await scroller.evaluate((el) => ({
        down: el.scrollHeight > el.clientHeight,
        across: el.scrollWidth > el.clientWidth,
      }));
      expect(scrolls).toEqual({ down: true, across: true });
    });

    test("2. scrolling down keeps the header row at the top of the table", async ({ page }) => {
      await openPriceList(page);
      const scroller = grid(page).locator("xpath=..");
      const header = grid(page).getByRole("columnheader", { name: "Base price", exact: true });
      const before = await box(header);
      await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
      await expect(grid(page).getByRole("rowheader", { name: /PL5 Item 39/ })).toBeInViewport();
      const after = await box(header);
      expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2);
      expect(after.top).toBeGreaterThanOrEqual(0);
      await expect(header).toBeInViewport();
    });

    test("3. scrolling across keeps the item column on the left", async ({ page }) => {
      await openPriceList(page);
      const scroller = grid(page).locator("xpath=..");
      const item = grid(page).getByRole("rowheader", { name: new RegExp(firstItem) });
      const corner = grid(page).getByRole("columnheader", { name: "Item", exact: true });
      const before = await box(item);
      await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
      await expect(grid(page).getByRole("columnheader").last()).toBeInViewport();
      expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      const after = await box(item);
      expect(Math.abs(after.left - before.left)).toBeLessThanOrEqual(2);
      await expect(item).toBeInViewport();
      await expect(corner).toBeInViewport();
    });

    test("3a. nothing shows through to the left of the fixed item column", async ({ page }) => {
      await openPriceList(page);
      const scroller = grid(page).locator("xpath=..");
      await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
      const item = grid(page).getByRole("rowheader", { name: new RegExp(firstItem) });
      const itemBox = await box(item);
      const scrollerBox = await box(scroller);
      expect(Math.abs(itemBox.left - scrollerBox.left)).toBeLessThanOrEqual(2);
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest("th, td")?.tagName ?? "NONE",
        [scrollerBox.left + 2, itemBox.top + itemBox.height / 2],
      );
      expect(hit).toBe("TH");
    });

    test("3b. item names in the fixed column read as normal text", async ({ page }) => {
      await openPriceList(page);
      const name = grid(page)
        .getByRole("rowheader", { name: new RegExp(firstItem) })
        .locator(".bill-pl__name");
      await expect(name).toHaveCSS("text-transform", "none");
      await expect(name).toHaveCSS("font-size", "13px");
    });

    test("4. scrolled both ways, the header and the item column still show", async ({ page }) => {
      await openPriceList(page);
      const scroller = grid(page).locator("xpath=..");
      await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight, left: el.scrollWidth }));
      const corner = grid(page).getByRole("columnheader", { name: "Item", exact: true });
      const last = grid(page).getByRole("rowheader", { name: /PL5 Item 39/ });
      await expect(corner).toBeInViewport();
      await expect(last).toBeInViewport();
      const cornerBox = await box(corner);
      const scrollerBox = await box(scroller);
      expect(Math.abs(cornerBox.top - scrollerBox.top)).toBeLessThan(2);
      const lastBox = await box(last);
      expect(lastBox.left).toBeLessThan(scrollerBox.left + 40);
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest("th")?.textContent ?? "",
        [lastBox.left + 10, lastBox.top + lastBox.height / 2],
      );
      expect(hit).toContain("PL5 Item 39");
    });
  });
}

test.describe.serial("PL-05 price list on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phoneTag = crypto.randomBytes(3).toString("hex");
  const scheme = { code: `pl5p_${phoneTag}`, label: `PL5 Phone ${phoneTag}` };
  const itemName = `PL5 Phone Item ${phoneTag}`;
  const ids = {};

  test.beforeAll(async () => {
    await query(`INSERT INTO patient_schemes (code, label) VALUES ($1, $2)`, [
      scheme.code,
      scheme.label,
    ]);
    const group = await one(
      `INSERT INTO service_groups (code, name) VALUES ($1, $2) RETURNING id`,
      [`PL5PG-${phoneTag}`, `PL5 phone group ${phoneTag}`],
    );
    ids.group = group.id;
    const sub = await one(
      `INSERT INTO service_subgroups (group_id, code, name) VALUES ($1, $2, 'PL5 phone sub') RETURNING id`,
      [group.id, `PL5PS-${phoneTag}`],
    );
    ids.item = (
      await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
         VALUES ($1, $2, $3, 250, 'procedure') RETURNING id`,
        [`PL5P-${phoneTag}`, itemName, sub.id],
      )
    ).id;
  });

  test.afterAll(async () => {
    await query(`DELETE FROM category_item_rates WHERE scheme_code = $1`, [scheme.code]);
    await query(`DELETE FROM service_items WHERE code = $1`, [`PL5P-${phoneTag}`]);
    await query(`DELETE FROM service_subgroups WHERE code = $1`, [`PL5PS-${phoneTag}`]);
    await query(`DELETE FROM service_groups WHERE code = $1`, [`PL5PG-${phoneTag}`]);
    await query(`DELETE FROM patient_schemes WHERE code = $1`, [scheme.code]);
  });

  test("1. each item is a card with labelled prices, and the page never scrolls sideways", async ({
    page,
  }) => {
    await loginAs(page, "reception_admin");
    await gotoReady(page, "/settings/price-list", () =>
      page.getByRole("button", { name: fieldName("Show") }),
    );
    await pickOption(page, "Show", "Procedures");
    await page.getByLabel("Search", { exact: true }).fill(itemName);
    const card = grid(page).getByRole("row", { name: new RegExp(itemName) });
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS("display", "grid");
    const box = card.getByLabel(`${scheme.label} price for ${itemName}`, { exact: true });
    await expect(box).toBeVisible();
    const label = await box
      .locator("xpath=..")
      .evaluate((td) => getComputedStyle(td, "::before").content);
    expect(label).toBe(`"${scheme.label}"`);
    const overflow = await page.evaluate(
      () => document.scrollingElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const cardBox = await card.evaluate((el) => el.getBoundingClientRect().toJSON());
    expect(cardBox.right).toBeLessThanOrEqual(390);

    await box.fill("199");
    await page.getByRole("button", { name: "Save 1 change", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved 1 price" })).toBeVisible();
    const { rows } = await query(
      `SELECT rate::text FROM category_item_rates WHERE scheme_code = $1 AND service_item_id = $2`,
      [scheme.code, ids.item],
    );
    expect(rows).toEqual([{ rate: "199.00" }]);
  });
});
