import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { chooseOption } from "../helpers/pickers.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const medicine = `Zz Reject ${tag}`;
let ids;
let made;

const openVisit = async (page) => {
  await loginAs(page, "admin");
  const rx = page.locator("#s-rx");
  await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => rx);
  return rx;
};

test.describe.serial("G218 the doctor station uses the shared controls", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Controls", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.visit,
    ]);
    const api = await apiAs("admin");
    const added = await api.post(`/api/giniflow/stations/doctor/${made.visit}/prescription/items`, {
      data: {
        medicineName: medicine,
        dose: "5 mg",
        frequency: "OD",
        timingCategories: ["after_breakfast"],
        changeType: "new",
        form: "TAB",
      },
    });
    expect(added.ok(), await added.text()).toBe(true);
    await api.dispose();
  });

  test.afterAll(async () => {
    if (made) await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
    await tearDown(ids);
  });

  test("1. no browser-drawn dropdown is left, in the page or in the medicine forms", async ({
    page,
  }, info) => {
    const rx = await openVisit(page);
    await expect(rx.locator(".rx-name", { hasText: medicine })).toBeVisible();
    await expect(page.getByRole("group", { name: "Next visit after" })).toBeVisible();
    await expect(page.locator("select")).toHaveCount(0);
    await rx.getByRole("button", { name: "Edit", exact: true }).first().click();
    const editor = rx.locator(".rx-edit");
    await expect(editor).toBeVisible();
    await expect(page.locator("select")).toHaveCount(0);
    await editor.screenshot({ path: info.outputPath("editor.png") });
    await editor.getByRole("button", { name: /^Route/ }).click();
    await expect(page.getByRole("option", { name: "Topical" })).toBeVisible();
    await page.screenshot({ path: info.outputPath("route-open.png") });
    await page.getByRole("option", { name: "SC", exact: true }).click();
    await expect(editor.getByRole("button", { name: /^Route/ })).toContainText("SC");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await saved()).route).toBe("SC");
  });

  test("2. the next visit and the add form fit their boxes", async ({ page }, info) => {
    const rx = await openVisit(page);
    await rx
      .getByRole("button", { name: /add (a )?medicine/i })
      .first()
      .click();
    const form = rx.locator(".rx-add");
    await chooseOption(form.getByRole("button", { name: /^Medicine type/ }), "TAB");
    await form.screenshot({ path: info.outputPath("add.png") });
    const box = page.locator(".cp-next-box").first();
    await box.scrollIntoViewIfNeeded();
    await box.screenshot({ path: info.outputPath("next-visit.png") });
  });

  test("3. rejecting a medicine asks for the reason in the app's own dialog", async ({
    page,
  }, info) => {
    await query(
      `UPDATE giniflow_rx_items SET approval_status = 'pending'
        WHERE medicine_name = $1`,
      [medicine],
    );
    const rx = await openVisit(page);
    await rx.getByRole("button", { name: "Reject", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", { name: "Reject medicine" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel("Why is it not being prescribed?").fill("Low kidney function");
    await dialog.screenshot({ path: info.outputPath("reject.png") });
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(saved).toBeNull();
  });
});

function saved() {
  return one(`SELECT route FROM giniflow_rx_items WHERE medicine_name = $1`, [medicine]);
}
