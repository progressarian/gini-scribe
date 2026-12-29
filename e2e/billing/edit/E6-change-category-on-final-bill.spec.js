import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { closePdfViewer } from "../../helpers/pdfViewer.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, extraVisit, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const billEdit = await import("../../../server/services/billing/billEdit.js");

const db = getPool();
const tag = newTag();
let ids;
let bill;
let screen;

async function finalBill(visit, category) {
  const draft = await bills.openDraft(visit, desk, db);
  for (const line of draft.lines) await bills.removeLine(draft.id, line.id, {}, desk, db);
  await bills.addLine(draft.id, { item_id: ids.brace }, desk, db);
  const ready = await bills.setCategory(draft.id, { category }, desk, db);
  await bills.clearHealthrayAndFinalise(
    draft.id,
    { version: ready.version, paid: { mode: "cash" } },
    desk,
    db,
  );
  return bills.readBill(draft.id, db);
}

const profileOf = async (patient) =>
  (await one(`SELECT scheme_code FROM patients WHERE id = $1`, [patient])).scheme_code;

const start = async () =>
  billEdit.startEdit(bill.id, { version: (await bills.readBill(bill.id, db)).version }, desk, db);

test.describe.serial("E6 change the category on a final bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    ids.screen = await extraVisit(ids, "Cat");
    for (const [code, rate] of [
      [ids.paid, 600],
      [ids.pensioner, 900],
      [ids.referral, 700],
    ]) {
      await query(
        `INSERT INTO category_item_rates (service_item_id, scheme_code, rate, valid_from)
         VALUES ($1, $2, $3, $4::date)`,
        [ids.brace, code, rate, ids.day],
      );
    }
    bill = await finalBill(ids.visit, ids.paid);
    screen = await finalBill(ids.screen.visit, ids.paid);
  });

  test.afterAll(async () => {
    await query(
      `UPDATE bills SET edit_started_at = NULL, edit_snapshot = NULL WHERE visit_id = ANY($1)`,
      [[ids.visit, ids.screen.visit]],
    );
    await query(`DELETE FROM category_item_rates WHERE service_item_id = $1`, [ids.brace]);
    await tearDown(ids);
  });

  test("1. a closed final bill refuses a new category", async () => {
    expect(bill.totals).toMatchObject({ payable: 60000, paid: 60000 });
    await refused(
      bills.setCategory(bill.id, { category: ids.pensioner }, desk, db),
      409,
      /choose Edit bill/,
      "changing the category without editing",
    );
  });

  test("2. discarding puts back the category, price and profile", async () => {
    await start();
    const changed = await bills.setCategory(bill.id, { category: ids.pensioner }, desk, db);
    expect(changed).toMatchObject({ category: ids.pensioner, profile_saved: false });
    expect(changed.totals.payable).toBe(90000);
    expect(await profileOf(ids.patient)).toBe(ids.paid);
    const back = await billEdit.discardEdit(bill.id, { version: changed.version }, desk, db);
    expect(back).toMatchObject({
      category: ids.paid,
      category_label: bill.category_label,
      payer_name: bill.payer_name,
    });
    expect(back.totals.payable).toBe(60000);
    const again = await billEdit.discardEdit(bill.id, { version: changed.version }, desk, db);
    expect(again).toMatchObject({ editing: null, version: back.version, category: ids.paid });
  });

  test("3. a category that brings the bill below what was collected is refused", async () => {
    const started = await start();
    await refused(
      bills
        .setCategory(bill.id, { category: ids.pensioner }, desk, db)
        .then(() => query(`UPDATE bills SET paid_amount = 900 WHERE id = $1`, [bill.id]))
        .then(() => bills.setCategory(bill.id, { category: ids.paid }, desk, db)),
      409,
      /Refund this bill first/,
      "dropping below the money taken",
    );
    await query(`UPDATE bills SET paid_amount = 600 WHERE id = $1`, [bill.id]);
    expect(started.editing).not.toBeNull();
    const current = await bills.readBill(bill.id, db);
    await billEdit.discardEdit(bill.id, { version: current.version }, desk, db);
  });

  test("4. a category that needs a referral can't be saved without it", async () => {
    await start();
    const changed = await bills.setCategory(bill.id, { category: ids.referral }, desk, db);
    await refused(
      billEdit.saveEdit(bill.id, { version: changed.version, reason: "Wrong pick" }, desk, db),
      409,
      /needs the referral number/,
      "saving without the referral",
    );
    await billEdit.discardEdit(bill.id, { version: changed.version }, desk, db);
  });

  test("5. saving keeps the bill number, records both categories and updates the profile", async () => {
    await start();
    const changed = await bills.setCategory(bill.id, { category: ids.pensioner }, desk, db);
    const preview = await billEdit.previewEdit(bill.id, db);
    expect(preview.category).toEqual({
      before: bill.category_label,
      after: changed.category_label,
    });
    expect(preview.due).toBe(30000);
    const saved = await billEdit.saveEdit(
      bill.id,
      { version: changed.version, reason: "Wrong category picked at the desk" },
      desk,
      db,
    );
    expect(saved).toMatchObject({
      bill_no: bill.bill_no,
      category: ids.pensioner,
      revision_no: 1,
      editing: null,
    });
    expect(saved.totals).toMatchObject({ payable: 90000, paid: 60000 });
    expect(await profileOf(ids.patient)).toBe(ids.pensioner);
    const revision = await one(
      `SELECT before->'bill'->>'scheme_code' AS was, after->'bill'->>'scheme_code' AS now
         FROM bill_revisions WHERE bill_id = $1`,
      [bill.id],
    );
    expect(revision).toEqual({ was: ids.paid, now: ids.pensioner });
  });

  test("6. a bill whose claim is already paid keeps its category", async () => {
    const { id: settlement } = await one(
      `INSERT INTO claim_settlements (payer_name, received_on, reference, amount)
       VALUES ($1, $2::date, $3, 100) RETURNING id`,
      [`CGHS ${tag}`, ids.day, `E6-${tag}`],
    );
    await query(
      `UPDATE bills SET claim_status = 'cleared', claim_settlement_id = $2,
              claim_amount = 100, actual_amount = actual_amount + 100 WHERE id = $1`,
      [bill.id, settlement],
    );
    const started = await start();
    await refused(
      bills.setCategory(bill.id, { category: ids.paid }, desk, db),
      409,
      /already paid the claim/,
      "changing a claimed bill",
    );
    await billEdit.discardEdit(bill.id, { version: started.version }, desk, db);
    await query(
      `UPDATE bills SET claim_status = 'none', claim_settlement_id = NULL,
              claim_amount = 0, actual_amount = actual_amount - 100 WHERE id = $1`,
      [bill.id],
    );
    await query(`DELETE FROM claim_settlements WHERE id = $1`, [settlement]);
  });

  test("7. reception corrects the category from the patient header", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, `/giniflow/station/billing?visit=${ids.screen.visit}`, () =>
      page.getByRole("button", { name: `Open bill ${screen.bill_no}` }),
    );
    await page.getByRole("button", { name: `Open bill ${screen.bill_no}` }).click();
    const header = page.getByRole("region", { name: "Patient", exact: true });
    const { name } = await one(`SELECT name FROM patients WHERE id = $1`, [screen.patient_id]);
    await page.getByRole("searchbox", { name: "Search today's patients" }).fill("nobody-has-this");
    await expect(header.getByRole("heading")).toHaveText(name);
    await header.getByRole("button", { name: "Change category" }).click();
    const bar = page.getByRole("group", { name: "Editing a final bill" });
    await expect(bar).toBeVisible();
    await header.getByLabel("Category", { exact: true }).click();
    await page.getByRole("option", { name: "Pensioner", exact: true }).last().click();
    await bar.getByRole("textbox").fill("Wrong category picked");
    await expect(bar.getByRole("button", { name: "Save changes…" })).toBeDisabled();
    await header.getByRole("button", { name: "Confirm category" }).click();
    await expect(header.locator(".bc-head__cat")).toContainText("Pensioner");
    await page.screenshot({ path: "e2e/.artifacts/e6-category.png" });
    await bar.getByRole("button", { name: "Save changes…" }).click();
    const popup = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(popup).toContainText("Pensioner");
    await expect(popup).toContainText(name);
    await expect(popup).toContainText("₹900");
    await popup.getByRole("button", { name: "Save and print" }).click();
    await expect(bar).toBeHidden();
    await closePdfViewer(page);
    await expect(header.locator(".bc-head__cat")).toContainText("Pensioner");
  });
});
