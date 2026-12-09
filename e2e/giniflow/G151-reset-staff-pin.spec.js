import { createRequire } from "module";
import { test, expect, request } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { PIN } from "../fixtures/data.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { API_URL } from "../setup/testEnv.mjs";

const bcrypt = createRequire(new URL("../../server/package.json", import.meta.url))("bcrypt");

const tag = Date.now().toString(36).slice(-6);
const NAME = `E2E Pin Nurse ${tag}`;
const NEW_PIN = "8642";
let staff;
let oldToken;

const settingsPage = (page) =>
  gotoReady(page, `/settings/slots?doctor=${staff.id}&tab=settings`, () =>
    page.getByRole("heading", { name: "Reset login PIN" }),
  );

const loginWith = async (pin) => {
  const context = await request.newContext({ baseURL: API_URL });
  const response = await context.post("/api/auth/login", {
    data: { doctor_id: staff.id, pin },
  });
  const body = await response.json();
  await context.dispose();
  return { status: response.status(), token: body.access_token };
};

const meWith = async (token) => {
  const context = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Authorization: `Bearer ${token}` },
  });
  const response = await context.get("/api/auth/me");
  const body = response.ok() ? await response.json() : null;
  await context.dispose();
  return body?.authenticated === true;
};

const pinFields = (page) => ({
  pin: page.getByLabel("New PIN"),
  again: page.getByLabel("Confirm PIN"),
  submit: page.getByRole("button", { name: "Reset PIN" }),
});

test.describe.serial("G151 reset a staff member's login PIN", () => {
  test.beforeAll(async () => {
    staff = await one(
      `INSERT INTO doctors (name, short_name, role, pin, is_active)
       VALUES ($1, $2, 'nurse', $3, TRUE) RETURNING id`,
      [NAME, `PinNurse${tag}`, await bcrypt.hash(PIN, 10)],
    );
    const login = await loginWith(PIN);
    expect(login.status).toBe(200);
    oldToken = login.token;
  });

  test.afterAll(async () => {
    await query(`DELETE FROM auth_sessions WHERE doctor_id = $1`, [staff.id]).catch(() => {});
    await query(`DELETE FROM refresh_tokens WHERE doctor_id = $1`, [staff.id]).catch(() => {});
    await query(`DELETE FROM audit_log WHERE doctor_id = $1 OR entity_id = $2`, [
      staff.id,
      staff.id,
    ]).catch(() => {});
    await query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [staff.id]).catch(() => {});
    await query(`DELETE FROM doctors WHERE id = $1`, [staff.id]).catch(() => {});
  });

  test("1. any staff member has a Settings tab with the PIN reset, and bad PINs are refused on the page", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await settingsPage(page);
    await expect(page.getByRole("tab", { name: "Settings" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const { pin, again, submit } = pinFields(page);
    await expect(submit).toBeDisabled();
    await expect(pin).toHaveAttribute("type", "password");

    await pin.fill("1a2b");
    await expect(pin).toHaveValue("12");
    await again.fill("12");
    await submit.click();
    await expect(page.getByRole("alert")).toHaveText("Enter a 4-digit PIN, numbers only.");
    await expect(pin).toHaveAttribute("aria-invalid", "true");

    await pin.fill("1234");
    await again.fill("1235");
    await submit.click();
    await expect(page.getByRole("alert")).toHaveText(
      "The two PINs don't match. Type the same PIN in both boxes.",
    );
    await expect(page.getByRole("heading", { name: "Reset login PIN?" })).toHaveCount(0);
    const stored = await one(`SELECT pin FROM doctors WHERE id = $1`, [staff.id]);
    expect(await bcrypt.compare(PIN, stored.pin)).toBe(true);
  });

  test("2. reset saves a bcrypt hash, signs the person out, and only the new PIN logs in", async ({
    page,
  }) => {
    expect(await meWith(oldToken)).toBe(true);
    await loginAs(page, "admin");
    await settingsPage(page);
    const { pin, again, submit } = pinFields(page);
    await pin.fill(NEW_PIN);
    await again.fill(NEW_PIN);
    await submit.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Reset login PIN?")).toBeVisible();
    await expect(dialog).toContainText(NAME);
    await expect(dialog).toContainText("Nurse");
    await expect(dialog).toContainText("signed out on every device");
    await dialog.getByRole("button", { name: "Reset PIN" }).click();

    await expect(
      page.getByText(`${NAME}'s login PIN was reset. They were signed out`, { exact: false }),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(pin).toHaveValue("");
    await expect(again).toHaveValue("");

    const stored = await one(`SELECT pin FROM doctors WHERE id = $1`, [staff.id]);
    expect(stored.pin).toMatch(/^\$2[aby]\$10\$/);
    expect(stored.pin).not.toContain(NEW_PIN);
    expect(await bcrypt.compare(NEW_PIN, stored.pin)).toBe(true);
    expect(await bcrypt.compare(PIN, stored.pin)).toBe(false);

    expect(await meWith(oldToken)).toBe(false);
    const sessions = await one(
      `SELECT count(*)::int AS live FROM refresh_tokens
        WHERE kind = 'doctor' AND doctor_id = $1 AND revoked_at IS NULL`,
      [staff.id],
    );
    expect(sessions.live).toBe(0);

    expect((await loginWith(PIN)).status).toBe(401);
    const fresh = await loginWith(NEW_PIN);
    expect(fresh.status).toBe(200);
    expect(await meWith(fresh.token)).toBe(true);

    const audit = await one(
      `SELECT doctor_id, details::text AS details FROM audit_log
        WHERE action = 'reset_pin' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
      [staff.id],
    );
    expect(audit.doctor_id).toBe(9001);
    expect(audit.details).not.toContain(NEW_PIN);
    expect(audit.details).not.toContain(stored.pin);
  });

  test("3. the API refuses non-admins, malformed PINs and deleted staff", async () => {
    const reception = await apiAs("reception");
    const forbidden = await reception.put(`/api/doctors/${staff.id}/pin`, {
      data: { pin: "1111" },
    });
    expect(forbidden.status()).toBe(403);
    await reception.dispose();

    const admin = await apiAs("admin");
    for (const pin of ["123", "12345", "12a4", ""]) {
      const bad = await admin.put(`/api/doctors/${staff.id}/pin`, { data: { pin } });
      expect(bad.status(), `PIN "${pin}"`).toBe(400);
    }
    const missing = await admin.put(`/api/doctors/999999/pin`, { data: { pin: "1111" } });
    expect(missing.status()).toBe(404);

    await query(`UPDATE doctors SET is_active = FALSE WHERE id = $1`, [staff.id]);
    const deleted = await admin.put(`/api/doctors/${staff.id}/pin`, { data: { pin: "1111" } });
    expect(deleted.status()).toBe(409);
    expect((await deleted.json()).error).toMatch(/restore them before resetting their PIN/);
    await query(`UPDATE doctors SET is_active = TRUE WHERE id = $1`, [staff.id]);
    await admin.dispose();

    const stored = await one(`SELECT pin FROM doctors WHERE id = $1`, [staff.id]);
    expect(await bcrypt.compare(NEW_PIN, stored.pin)).toBe(true);
  });
});
