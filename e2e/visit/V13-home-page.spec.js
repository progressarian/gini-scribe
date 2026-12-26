import { test, expect } from "@playwright/test";
import { loginAs } from "../helpers/auth.mjs";
import { PATIENTS } from "../fixtures/data.mjs";

const SHOTS = process.env.HOME_SHOTS;
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const LONG_NAME = "Balwinder Kaur Sandhu Dhaliwal Ramgarhia Venkatasubramanian";

const REFILL = {
  id: 71,
  patient_id: PATIENTS.senior.id,
  patient_name: PATIENTS.senior.name,
  patient_file_no: PATIENTS.senior.file_no,
  status: "pending",
  requested_at: minutesAgo(90),
  notes: "Travelling next week",
  items: [{ id: 1, medication_name: "Metformin 500", dose: "500 mg", timing: "BD", quantity: 30 }],
};

const DOSE = {
  id: 81,
  patient_id: PATIENTS.general.id,
  patient_name: PATIENTS.general.name,
  medication_name: "Lantus",
  current_dose: "10",
  requested_dose: "12",
  dose_unit: "units",
  patient_reason: "Morning sugar is high",
  status: "pending",
  requested_at: minutesAgo(300),
};

const answer = (page, url, json) => page.route(url, (route) => route.fulfill({ json }));

async function mockHome(page, { filled }) {
  const state = { refills: filled ? [REFILL] : [], patches: [] };
  await answer(page, "**/api/home-stats", {
    scope: "all",
    doctor: null,
    stats: filled ? { done: 12, total: 48, onFloor: 5, expected: 31 } : { done: 0, total: 0 },
  });
  await answer(page, "**/api/messages/unread-count", { count: filled ? 1 : 0 });
  await answer(page, "**/api/messages/from-genie", {
    data: filled
      ? [
          {
            id: "m1",
            patient_id: PATIENTS.senior.id,
            patient_name: PATIENTS.senior.name,
            message: "Doctor, my fasting sugar has been above 180 for three days. ".repeat(3),
            is_read: false,
            created_at: minutesAgo(8),
          },
          {
            id: "m2",
            patient_id: PATIENTS.general.id,
            patient_name: LONG_NAME,
            message: "Thank you",
            is_read: true,
            created_at: minutesAgo(200),
          },
        ]
      : [],
  });
  await answer(
    page,
    "**/api/alerts/from-genie",
    filled
      ? [
          {
            id: "a1",
            alert_type: "vital",
            title: "High blood pressure",
            message: "168/102 recorded at home",
            status: "unread",
            created_at: minutesAgo(25),
          },
        ]
      : [],
  );
  await answer(page, "**/api/dose-change-requests?*", { rows: filled ? [DOSE] : [] });
  await page.route("**/api/refill-requests?*", (route) =>
    route.fulfill({ json: { rows: state.refills } }),
  );
  await page.route("**/api/refill-requests/71", (route) => {
    state.patches.push(route.request().postDataJSON());
    state.refills = [];
    return route.fulfill({ json: { success: true } });
  });
  return state;
}

const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const panel = (page, name) => page.getByRole("region", { name });
const overflow = (page) =>
  page.evaluate(() => {
    const scroller = document.querySelector(".gf .scroll");
    return scroller.scrollWidth - scroller.clientWidth;
  });

test.describe("V13 home page", () => {
  test("1. shows the day and the app requests", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAs(page, "admin");
    await mockHome(page, { filled: true });
    await page.goto("/");

    await expect(page.getByRole("heading", { name: /^Good .*Admin/ })).toBeVisible();
    await expect(page.getByRole("group", { name: "Done today" })).toContainText("12");
    await expect(page.getByRole("group", { name: "Total appointments" })).toContainText("48");

    await expect(panel(page, /appointments/i)).toHaveCount(0);
    await expect(panel(page, /Patient alerts/)).toContainText("High blood pressure");
    await expect(panel(page, /Dose change requests/)).toContainText("12 units");
    expect(await overflow(page)).toBe(0);
    expect(errors).toEqual([]);
    await shot(page, "desktop-top");
    await panel(page, /Dose change requests/).scrollIntoViewIfNeeded();
    await shot(page, "desktop-bottom");
  });

  test("2. a refill is rejected with a reason and leaves the list", async ({ page }) => {
    await loginAs(page, "admin");
    const state = await mockHome(page, { filled: true });
    await page.goto("/");
    const refills = panel(page, /Medicine refill requests/);
    await expect(refills).toContainText(PATIENTS.senior.name);
    await refills.getByRole("button", { name: /^Reject the refill/ }).click();
    await refills.getByRole("textbox").fill("Out of stock");
    await shot(page, "refill-reject");
    await refills
      .getByRole("button", { name: /reject/i })
      .last()
      .click();
    await expect(refills).toContainText("No pending refill requests");
    expect(state.patches).toEqual([{ status: "rejected", reject_reason: "Out of stock" }]);
  });

  test("3. a failed approval keeps the refill and says so", async ({ page }) => {
    await loginAs(page, "admin");
    await mockHome(page, { filled: true });
    await page.route("**/api/refill-requests/71", (route) =>
      route.fulfill({ status: 500, json: { error: "boom" } }),
    );
    await page.goto("/");
    const refills = panel(page, /Medicine refill requests/);
    await refills.getByRole("button", { name: /^Approve the refill/ }).click();
    await expect(page.locator(".toast-container [role='alert']").first()).toBeVisible();
    await expect(refills).toContainText("Metformin 500");
  });

  test("4. messages and patient search open", async ({ page }) => {
    await loginAs(page, "admin");
    await mockHome(page, { filled: true });
    await page.goto("/");
    await panel(page, /Patient messages/)
      .getByRole("button", { name: /Senior/ })
      .click();
    await expect(page).toHaveURL(/\/messages$/);
    await page.goto("/");
    const actions = page.getByRole("region", { name: "Welcome" }).getByRole("button");
    await expect(actions).toHaveText(["Search patient"]);
    await actions.click();
    await expect(page).toHaveURL(/\/find$/);
  });

  test("5. explains an empty day", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await loginAs(page, "admin");
    await mockHome(page, { filled: false });
    await page.goto("/");
    await expect(page.getByText("No messages yet")).toBeVisible();
    await shot(page, "empty");
  });

  test("6. fits a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "admin");
    await mockHome(page, { filled: true });
    await page.goto("/");
    await expect(panel(page, /Patient messages/)).toContainText(LONG_NAME);
    expect(await overflow(page)).toBe(0);
    await shot(page, "mobile");
  });

  test("7. a nurse only sees the panels the role allows", async ({ page }) => {
    await loginAs(page, "nurse");
    await mockHome(page, { filled: true });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /^Good/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Search patient" })).toHaveCount(0);
    await shot(page, "nurse");
  });
});
