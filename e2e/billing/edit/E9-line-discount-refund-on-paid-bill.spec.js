import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { query } from "../../helpers/db.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  db,
  dropShifts,
  finalBill,
  inCash,
  lineFor,
  openDeskShift,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const credits = await import("../../../server/services/billing/creditNotes.js");
const deposits = await import("../../../server/services/billing/deposits.js");

const tag = newTag();
let ids;

const paidBill = async (label) =>
  (await finalBill(ids, label, [{ item: ids.brace }, { item: ids.dressing }], { pay: inCash }))
    .bill;

const paidOut = (billId) =>
  query(
    `SELECT p.mode, p.amount::float AS amount, p.reference
       FROM payments p JOIN bills n ON n.id = p.bill_id
      WHERE n.original_bill_id = $1 AND p.direction = 'out'`,
    [billId],
  ).then((r) => r.rows);

async function discountLine(page, bill, line, percent) {
  await loginAs(page, "reception");
  const actions = page.getByRole("region", { name: "Bill actions" });
  await gotoReady(
    page,
    `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
    () => actions,
    { timeout: 30000 },
  );
  await actions.getByRole("button", { name: "Edit bill" }).click();
  const input = page.getByRole("textbox", { name: `Discount for ${line.bill_name}` });
  await input.fill(String(percent));
  await input.press("Enter");
  return page.getByRole("region", { name: "Bill lines" }).getByRole("alert");
}

test.describe.serial("E9 a line discount on a paid bill refunds the difference", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(5000);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await dropShifts();
  });

  test("1. the counter offers the refund and pays it back by UPI", async ({ page }) => {
    const bill = await paidBill("LineUpi");
    const line = lineFor(bill, ids.brace);
    const back = line.patient_payable * 0.25;
    const alert = await discountLine(page, bill, line, 25);
    await expect(alert).toContainText(`25% off ${line.bill_name}`);
    await expect(alert).toContainText(`₹${back / 100}`);
    await alert.screenshot({ path: test.info().outputPath("offer.png") });
    await alert.getByRole("button", { name: "Give discount and refund…" }).click();

    const dialog = page.getByRole("dialog");
    const give = dialog.getByRole("button", { name: "Give discount" });
    await expect(dialog).toContainText(line.bill_name);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(give).toBeDisabled();
    await expect(dialog.getByLabel(/Refund in cash now/)).toBeVisible();
    await expect(dialog.getByLabel(/Keep in the patient's deposit/)).toBeVisible();
    await dialog.getByLabel(/Refund by UPI now/).check();
    await dialog.getByLabel("UPI transaction ID (optional)").fill("UPI-778");
    await page.screenshot({ path: test.info().outputPath("choices.png") });
    await give.click();
    await expect(page.getByText(new RegExp(`₹${back / 100} refunded by UPI`))).toBeVisible();

    expect(await paidOut(bill.id)).toEqual([
      { mode: "upi", amount: back / 100, reference: "UPI-778" },
    ]);
    const after = await bills.readBill(bill.id, db);
    expect(after.editing).toBeFalsy();
    expect(after.credits).toMatchObject({ credited: back, balance: 0, to_pay_back: 0 });
  });

  test("2. the same discount can be kept in the deposit instead", async ({ page }) => {
    const bill = await paidBill("LineDep");
    const line = lineFor(bill, ids.brace);
    const alert = await discountLine(page, bill, line, 25);
    await alert.getByRole("button", { name: "Give discount and refund…" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Keep in the patient's deposit/).check();
    await dialog.getByRole("button", { name: "Give discount" }).click();
    await expect(page.getByText(/kept in the patient's deposit\./)).toBeVisible();
    expect((await deposits.getDeposit(bill.patient_id, db)).balance).toBe(
      line.patient_payable * 0.25,
    );
  });

  test("3. only that line is discounted, and the same % is not given twice", async () => {
    const bill = await paidBill("LineOnce");
    const line = lineFor(bill, ids.dressing);
    const asked = { kind: "percent", value: 25, line_id: line.id, payback: "cash" };
    const preview = await credits.previewFinalDiscount(bill.id, asked, db);
    expect(preview.lines.map((entry) => entry.line_id)).toEqual([line.id]);
    const made = await credits.discountFinalBill(bill.id, asked, desk, db);
    expect(made.paid_in_cash).toBe(line.patient_payable * 0.25);
    await refused(
      credits.discountFinalBill(bill.id, asked, desk, db),
      409,
      /nothing more to give/,
      "a second 25%",
    );
  });

  test("4. a package discount is shared over that package's lines only", async () => {
    const bill = await paidBill("Package");
    const line = lineFor(bill, ids.brace);
    await query(`UPDATE bill_lines SET package_item_id = $2 WHERE id = $1`, [line.id, ids.brace]);
    const preview = await credits.previewFinalDiscount(
      bill.id,
      { kind: "percent", value: 10, package_item_id: ids.brace },
      db,
    );
    expect(preview.lines.map((entry) => entry.line_id)).toEqual([line.id]);
    expect(preview.amount).toBe(line.patient_payable * 0.1);
  });
});
