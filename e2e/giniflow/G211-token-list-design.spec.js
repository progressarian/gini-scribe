import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";

const LONG_NAME = "Balwinder Kaur Sandhu Dhaliwal Ramgarhia Venkatasubramanian";
const row = (id, over) => ({
  visitId: `00000000-0000-4000-8000-00000000000${id}`,
  position: null,
  token: null,
  tokenShared: false,
  tokenSetBy: null,
  tokenSetAt: null,
  name: `Patient ${id}`,
  fileNo: `P_10${id}`,
  age: 58,
  sex: "Female",
  doctorName: "Dr. Anil Bhansali",
  appointmentTime: "09:30",
  arrivedAt: null,
  stage: "not_arrived",
  statusLabel: "Booked",
  recentConsult: null,
  ...over,
});
const at = "2026-12-26T04:05:00.000Z";
const ROWS = [
  row(1, {
    position: 1,
    token: 0,
    name: "Harpreet Singh",
    arrivedAt: at,
    stage: "waiting_chief",
    statusLabel: "Waiting for doctor",
    tokenSetBy: "Reception",
    tokenSetAt: at,
  }),
  row(2, {
    position: 2,
    token: 2,
    tokenShared: true,
    name: LONG_NAME,
    arrivedAt: at,
    stage: "with_chief",
    statusLabel: "With doctor",
    tokenSetBy: "Reception",
    tokenSetAt: at,
  }),
  row(3, {
    position: 3,
    token: 2,
    tokenShared: true,
    name: "Sunita Sharma",
    arrivedAt: at,
    stage: "before_chief",
    statusLabel: "With vitals",
    recentConsult: { date: "2026-12-24", doctor: "Dr. Rahul" },
    tokenSetBy: "Reception",
    tokenSetAt: at,
  }),
  row(4, { name: "Gurdeep Kaur" }),
  row(5, { name: "Mohan Lal", doctorName: null, appointmentTime: null, fileNo: null }),
];

const TOKENS = "**/api/giniflow/tokens**";
const respond = (page, body) => page.route(TOKENS, (route) => route.fulfill({ json: body }));
const open = async (page) => {
  await loginAs(page, "reception");
  await page.goto("/giniflow/station/reception?tab=tokens");
};

const names = (page) => page.locator(".tq-patient__name");
const overflow = (page) =>
  page.evaluate(() => {
    const scroller = document.querySelector(".gf .scroll");
    return scroller.scrollWidth - scroller.clientWidth;
  });

test.describe("G211 token list design", () => {
  for (const [size, viewport] of Object.entries({
    laptop: { width: 1366, height: 768 },
    tablet: { width: 820, height: 1100 },
    phone: { width: 390, height: 844 },
  })) {
    test(`1. the list fits a ${size}`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      await respond(page, { rows: ROWS, consultants: [{ id: 1 }] });
      await open(page);
      await expect(names(page)).toHaveCount(ROWS.length);
      await expect(page.getByText("Emergency", { exact: true })).toBeVisible();
      await expect(page.locator(".tq-doctor").last()).toHaveText("—");
      expect(await overflow(page)).toBe(0);
      const tag = await page.getByText("Emergency", { exact: true }).boundingBox();
      const status = await page.locator(".tq-status").first().boundingBox();
      const apart = tag.x + tag.width <= status.x || tag.y + tag.height <= status.y;
      expect(apart).toBe(true);
      await page.screenshot({ path: info.outputPath(`${size}.png`) });
    });
  }

  test("2. a tile narrows the list and Clear filters brings everyone back", async ({ page }) => {
    await respond(page, { rows: ROWS, consultants: [{ id: 1 }] });
    await open(page);
    const tiles = page.getByRole("group", { name: "Filter tokens by status" });
    await tiles.getByRole("button", { name: /^No token/ }).click();
    await expect(names(page)).toHaveText(["Gurdeep Kaur", "Mohan Lal"]);
    await tiles.getByRole("button", { name: /^With Chief/ }).click();
    await expect(names(page)).toHaveText([LONG_NAME]);
    await expect(page.locator(".tq-order__no")).toHaveText("2");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(names(page)).toHaveCount(ROWS.length);
  });

  test("3. loading shimmers, and an empty day says why", async ({ page }) => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(TOKENS, async (route) => {
      await held;
      await route.fulfill({ json: { rows: [], consultants: [{ id: 1 }] } });
    });
    await open(page);
    const loading = page.getByRole("status").filter({ hasText: "Loading the token list" });
    await expect(loading).toBeVisible();
    release();
    await expect(page.getByText("No patients found")).toBeVisible();
    await expect(loading).toHaveCount(0);
  });

  test("4. a failed load offers Try again", async ({ page }) => {
    let broken = true;
    await page.route(TOKENS, (route) =>
      broken
        ? route.fulfill({ status: 500, json: { error: "boom" } })
        : route.fulfill({ json: { rows: ROWS, consultants: [{ id: 1 }] } }),
    );
    await open(page);
    await expect(page.getByText("Unable to load the token list")).toBeVisible({ timeout: 20_000 });
    broken = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(names(page)).toHaveCount(ROWS.length);
  });

  test("5. the Flow board drawer shows the same list", async ({ page }, info) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await respond(page, { rows: ROWS, consultants: [{ id: 1 }] });
    await loginAs(page, "reception");
    await page.goto("/giniflow/manager");
    await page.getByRole("button", { name: "Chief tokens" }).click();
    const drawer = page.getByRole("dialog", { name: "Chief Endocrinologist tokens" });
    await expect(drawer.locator(".tq-patient__name")).toHaveCount(ROWS.length);
    await page.waitForTimeout(400);
    const cut = await drawer
      .locator(".tq-tablewrap")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(cut).toBe(0);
    await page.screenshot({ path: info.outputPath("drawer.png") });
  });
});
