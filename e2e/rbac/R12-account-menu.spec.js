import { createRequire } from "module";
import { test, expect, request } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { one, query } from "../helpers/db.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { PIN, USERS } from "../fixtures/data.mjs";

const bcrypt = createRequire(new URL("../../server/package.json", import.meta.url))("bcrypt");
const NEW_PIN = "8642";
const NAME = `E2E Own Pin ${Date.now().toString(36)}`;
let staff;

const account = (page) => page.locator(".hdr-user");
const popup = (page) => page.getByRole("dialog", { name: "Your account" });
const open = (page, path = "/settings/services") => gotoReady(page, path, () => account(page));

const login = async (pin) => {
  const context = await request.newContext({ baseURL: API_URL });
  const response = await context.post("/api/auth/login", { data: { doctor_id: staff.id, pin } });
  const body = await response.json();
  await context.dispose();
  return { status: response.status(), body };
};

test.describe.serial("R12 account menu", () => {
  test.beforeAll(async () => {
    staff = await one(
      `INSERT INTO doctors (name, short_name, role, pin, is_active)
       VALUES ($1, $1, 'admin', $2, TRUE) RETURNING id`,
      [NAME, await bcrypt.hash(PIN, 10)],
    );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM auth_sessions WHERE doctor_id = $1`, [staff.id]);
    await query(`DELETE FROM refresh_tokens WHERE doctor_id = $1`, [staff.id]);
    await query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [staff.id]);
  });

  for (const width of [1700, 1280, 390]) {
    test(`1. the header opens a popup with name, role, PIN and logout at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 800 });
      await loginAs(page, "admin");
      await open(page);
      await expect(page.locator(".hdr-actions")).not.toContainText("Logout");
      if (width > 767) await expect(account(page)).toHaveText(USERS.admin.name);
      await account(page).click();
      await expect(popup(page).locator(".hdr-account__name")).toHaveText(USERS.admin.name);
      await expect(popup(page).locator(".hdr-account__role")).toHaveText("Admin");
      await expect(popup(page).getByRole("button", { name: "Logout" })).toBeVisible();
      await page.screenshot({ path: info.outputPath("popup.png") });
      await page.keyboard.press("Escape");
      await expect(popup(page)).toHaveCount(0);
      await expect(account(page)).toBeFocused();
      await account(page).click();
      await page.mouse.click(width / 2, 600);
      await expect(popup(page)).toHaveCount(0);
    });
  }

  for (const [mode, width] of [
    ["open", 1280],
    ["closed", 1280],
    ["open", 390],
  ]) {
    test(`1b. the sidebar carries the same popup, ${mode} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 800 });
      await loginAs(page, "admin");
      await page.addInitScript((value) => localStorage.setItem("gini_sidebar_mode", value), mode);
      await open(page);
      if (width < 768) await page.getByRole("button", { name: "Open menu" }).click();
      const item = page.locator(".side__foot").getByRole("button", { name: /^Account: / });
      if (mode === "open") await expect(item).toHaveText(USERS.admin.name);
      else {
        await item.hover();
        await expect(page.locator(".side__tip")).toHaveText(USERS.admin.name);
      }
      await item.click();
      await expect(popup(page).locator(".hdr-account__name")).toHaveText(USERS.admin.name);
      await expect(popup(page).getByRole("button", { name: "Change PIN" })).toBeVisible();
      await page.screenshot({ path: info.outputPath("sidebar.png") });
      await page.keyboard.press("Escape");
      await expect(popup(page)).toHaveCount(0);
      await expect(item).toBeFocused();
    });
  }

  test("2. a person changes their own PIN after giving the current one", async ({ page }, info) => {
    const { body } = await login(PIN);
    await page.addInitScript(
      ([access, refresh]) => {
        localStorage.setItem("gini_auth_token", access);
        localStorage.setItem("gini_refresh_token", refresh);
      },
      [body.access_token, body.refresh_token],
    );
    await open(page);
    await account(page).click();
    await popup(page).getByRole("button", { name: "Change PIN" }).click();
    const dialog = page.getByRole("dialog");
    const current = dialog.getByLabel("Current PIN");
    const pin = dialog.getByLabel("New PIN", { exact: false }).first();
    const again = dialog.getByLabel("Confirm new PIN");
    const save = dialog.getByRole("button", { name: "Change PIN" });
    await expect(current).toBeFocused();
    await expect(save).toBeDisabled();

    await current.fill("0000");
    await pin.fill(NEW_PIN);
    await again.fill("1111");
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("don't match");
    await again.fill(NEW_PIN);
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("current PIN is not right");
    await page.screenshot({ path: info.outputPath("pin.png") });
    expect((await login(PIN)).status).toBe(200);

    await current.fill(PIN);
    await again.press("Enter");
    await expect(page.getByText("Your PIN was changed.", { exact: false })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect((await login(PIN)).status).toBe(401);
    expect((await login(NEW_PIN)).status).toBe(200);
    const stored = await one(`SELECT pin FROM doctors WHERE id = $1`, [staff.id]);
    expect(stored.pin).toMatch(/^\$2[aby]\$10\$/);
    await page.reload();
    await expect(account(page)).toHaveText(NAME);
  });

  test("3. the API refuses signed-out callers and bad PINs, and limits guesses", async () => {
    const anonymous = await request.newContext({ baseURL: API_URL });
    const refused = await anonymous.put("/api/auth/pin", {
      data: { current_pin: NEW_PIN, pin: "1111" },
    });
    expect(refused.status()).toBe(401);
    await anonymous.dispose();
    const { body } = await login(NEW_PIN);
    const mine = await request.newContext({
      baseURL: API_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${body.access_token}` },
    });
    const change = (data) => mine.put("/api/auth/pin", { data });
    expect((await change({ pin: "1111" })).status()).toBe(400);
    expect((await change({ current_pin: NEW_PIN, pin: "12a4" })).status()).toBe(400);
    expect((await change({ current_pin: NEW_PIN, pin: NEW_PIN })).status()).toBe(400);
    const guesses = [];
    for (let i = 0; i < 5; i += 1)
      guesses.push((await change({ current_pin: "0000", pin: "1111" })).status());
    expect(guesses).toContain(429);
    await mine.dispose();
  });
});
