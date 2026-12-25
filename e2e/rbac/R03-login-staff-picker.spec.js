import { test, expect } from "@playwright/test";
import { CONSULTANTS, PIN, USERS } from "../fixtures/data.mjs";

const nameField = (page) => page.getByRole("combobox", { name: "Your name" });
const pinField = (page) => page.getByLabel("PIN", { exact: true });
const screenshot = (page, name) => page.screenshot({ path: `e2e/.artifacts/${name}.png` });

test.describe("R03 login staff picker", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
  });

  test("1. opening the field lists every category with its people", async ({ page }) => {
    await nameField(page).click();
    const consultants = page.getByRole("group", { name: "Consultants" });
    await expect(consultants.getByRole("option", { name: CONSULTANTS.rahul.name })).toBeVisible();
    const laboratory = page.getByRole("group", { name: "Laboratory" });
    await expect(laboratory.getByRole("option", { name: USERS.lab.name })).toHaveCount(1);
    await screenshot(page, "login-list");
    await consultants.getByRole("option", { name: CONSULTANTS.rahul.name }).click();
    await expect(nameField(page)).toHaveValue(CONSULTANTS.rahul.name);
    await nameField(page).click();
    await expect(page.getByRole("option", { selected: true })).toBeInViewport();
    await screenshot(page, "login-selected");
  });

  test("2. typing filters people under their category and Enter selects", async ({ page }) => {
    await nameField(page).pressSequentially("rah");
    await expect(page.getByRole("group", { name: "Consultants" })).toBeVisible();
    await expect(page.getByRole("option")).toHaveCount(1);
    await screenshot(page, "login-search");
    await nameField(page).press("Enter");
    await expect(nameField(page)).toHaveValue(CONSULTANTS.rahul.name);
    await expect(pinField(page)).toBeFocused();
  });

  test("3. a role or specialty finds people, and no match is explained", async ({ page }) => {
    await nameField(page).fill("nurse");
    await expect(page.getByRole("option", { name: USERS.nurse.name })).toBeVisible();
    await nameField(page).fill("diabet");
    await expect(page.getByRole("option", { name: CONSULTANTS.rahul.name })).toBeVisible();
    await nameField(page).fill("zzzz");
    await expect(page.getByText(/No one matches/)).toBeVisible();
  });

  test("4. the list works from the keyboard", async ({ page }) => {
    await nameField(page).press("ArrowDown");
    await expect(page.getByRole("listbox")).toBeVisible();
    await nameField(page).press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await nameField(page).press("ArrowDown");
    await nameField(page).press("Enter");
    await expect(nameField(page)).toHaveValue(USERS.admin.name);
  });

  test("5. missing fields and a wrong PIN are explained, then login works", async ({ page }) => {
    const login = page.getByRole("button", { name: "Login" });
    await login.click();
    await expect(page.getByText("Select your name from the list.")).toBeVisible();
    await expect(page.getByText("Enter your 4-digit PIN.")).toBeVisible();
    await nameField(page).fill(USERS.reception.name);
    await page.getByRole("option", { name: USERS.reception.name, exact: true }).click();
    await pinField(page).fill("0000");
    await login.click();
    await expect(page.locator(".login-error")).toBeVisible();
    await expect(nameField(page)).toHaveValue(USERS.reception.name);
    await screenshot(page, "login-error");
    await pinField(page).fill(PIN);
    await pinField(page).press("Enter");
    await expect(page).toHaveURL(/\/giniflow\/station\/reception(\?|$)/);
  });

  test("6. a failed staff list can be retried", async ({ page }) => {
    await page.route("**/api/doctors", (route) => route.abort());
    await page.reload();
    await nameField(page).click();
    await expect(page.getByText("Unable to load the staff list.")).toBeVisible();
    await page.unroute("**/api/doctors");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("group", { name: "Consultants" })).toBeVisible();
  });

  test("7. the picker fits a phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await nameField(page).click();
    await expect(page.getByRole("group", { name: "Consultants" })).toBeVisible();
    await screenshot(page, "login-phone");
  });
});
