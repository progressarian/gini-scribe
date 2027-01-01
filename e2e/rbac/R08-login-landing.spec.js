import { test, expect } from "@playwright/test";
import { CONSULTANTS, PIN, USERS } from "../fixtures/data.mjs";

const LANDINGS = [
  [USERS.admin, "/"],
  [USERS.obt_one, "/ghm?tab=by_date"],
  [USERS.reception, "/giniflow/station/reception"],
  [USERS.reception_admin, "/giniflow/station/reception"],
  [USERS.coordinator, "/giniflow/manager"],
  [USERS.care_coordinator, "/care-followups"],
  [USERS.nurse, "/giniflow/station/vitals"],
  [USERS.lab, "/giniflow/station/lab"],
  [USERS.lab_admin, "/giniflow/station/lab"],
  [USERS.machine_tech, "/giniflow/station/machine"],
  [USERS.echo_tech, "/giniflow/station/echo"],
  [USERS.xray_tech, "/giniflow/station/xray"],
  [USERS.pharmacy, "/giniflow/station/pharmacy"],
  [USERS.pharmacy_admin, "/pharmacy/dashboard"],
  [USERS.auditor, "/billing/audit"],
  [CONSULTANTS.rahul, "/giniflow/station/doctor"],
];

const signIn = async (page, user) => {
  const name = page.getByRole("combobox", { name: "Your name" });
  await name.fill(user.name);
  await page.getByRole("option", { name: user.name }).first().click();
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Login" }).click();
};

const expectLanding = async (page, landing) => {
  const expected = new URL(landing, "http://localhost");
  await expect(page.locator(".app .header")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL((url) => {
    const tabMatches =
      !expected.searchParams.has("tab") ||
      url.searchParams.get("tab") === expected.searchParams.get("tab");
    return url.pathname === expected.pathname && tabMatches;
  });
};

test.describe("R08 login landing page", () => {
  for (const [user, landing] of LANDINGS) {
    test(`${user.role} opens ${landing} after login`, async ({ page }) => {
      await page.goto("/");
      await signIn(page, user);
      await expectLanding(page, landing);
      await expect(page.getByText("You don't have access to this page")).toHaveCount(0);
    });
  }

  test("queue_display opens the queue screen after login, without the app menu", async ({
    page,
  }) => {
    await page.goto("/");
    await signIn(page, USERS.queue_display);
    await expect(page.getByRole("region", { name: "Waiting patients" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page).toHaveURL(/\/queue-screen$/);
    await expect(page.locator(".app .header")).toHaveCount(0);
  });

  test("the next person on a shared computer gets their own page", async ({ page }) => {
    await page.goto("/login");
    await signIn(page, USERS.reception);
    await expectLanding(page, "/giniflow/station/reception");
    await page.locator(".hdr-user").click();
    await page.locator(".hdr-account").getByRole("button", { name: "Logout" }).click();
    await signIn(page, USERS.obt_one);
    await expectLanding(page, "/ghm?tab=by_date");
  });

  test("a link opened while signed out still opens after login", async ({ page }) => {
    await page.goto("/find");
    await signIn(page, USERS.obt_one);
    await expectLanding(page, "/find");
  });
});
