import { test, expect } from "@playwright/test";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { query } from "../../helpers/db.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { desk, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import {
  admin,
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
const settings = await import("../../../server/services/billing/billingSettings.js");

const tag = newTag();
let ids;
let payLaterWas;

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

const discountInput = (page, line) =>
  page.getByRole("textbox", { name: `Discount for ${line.bill_name}` });
const offer = (page) => page.getByRole("region", { name: "Bill lines" }).getByRole("alert");

async function openEdit(page, bill) {
  await loginAs(page, "reception");
  const actions = page.getByRole("region", { name: "Bill actions" });
  await gotoReady(
    page,
    `/giniflow/station/reception?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`,
    () => actions,
    { timeout: 30000 },
  );
  await actions.getByRole("button", { name: "Edit bill" }).click();
}

async function typeDiscount(page, line, percent) {
  await discountInput(page, line).fill(String(percent));
  await discountInput(page, line).press("Enter");
}

const both = (bill) => [lineFor(bill, ids.brace), lineFor(bill, ids.dressing)];
const asked = (first, second) => ({
  items: [
    { kind: "percent", value: 10, line_id: first.id },
    { kind: "percent", value: 15, line_id: second.id },
  ],
});
const expected = (first, second) =>
  Math.round(first.patient_payable * 0.1) + Math.round(second.patient_payable * 0.15);
const notesOf = (billId) =>
  query(`SELECT id, patient_payable::float AS amount FROM bills WHERE original_bill_id = $1`, [
    billId,
  ]).then((r) => r.rows);

test.describe.serial("E10 different discounts on several items of a paid bill, one refund", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(5000);
    payLaterWas = (await settings.getSettings(db)).allow_pay_later;
    await settings.updateSettings({ allow_pay_later: true }, admin, db);
  });

  test.afterAll(async () => {
    await settings.updateSettings({ allow_pay_later: payLaterWas }, admin, db);
    await tearDown(ids);
    await dropShifts();
  });

  test("1. each item keeps its own discount and one credit note refunds them all", async ({
    page,
  }) => {
    const bill = await paidBill("TwoCash");
    const [first, second] = both(bill);
    const back = expected(first, second);
    await openEdit(page, bill);
    await typeDiscount(page, first, 10);
    await expect(offer(page)).toContainText(`10% off ${first.bill_name}`);
    await typeDiscount(page, second, 15);
    await expect(offer(page)).toContainText(`15% off ${second.bill_name}`);
    await expect(offer(page)).toContainText(`10% off ${first.bill_name}`);
    await expect(discountInput(page, first)).toHaveValue("10");
    await expect(discountInput(page, second)).toHaveValue("15");
    await expect(page.getByText(/Give the difference back as a credit note/)).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("several.png") });
    await offer(page).getByRole("button", { name: "Give 2 discounts and refund…" }).click();

    const dialog = page.getByRole("dialog");
    const give = dialog.getByRole("button", { name: "Give discount" });
    await expect(dialog).toContainText(`10% off ${first.bill_name}`);
    await expect(dialog).toContainText(`15% off ${second.bill_name}`);
    await expect(give).toBeDisabled();
    await dialog.screenshot({ path: test.info().outputPath("several-dialog.png") });
    await dialog.getByLabel(/Refund in cash now/).check();
    await give.click();
    await expect(page.getByText(/refunded in cash\./)).toBeVisible();

    expect(await notesOf(bill.id)).toEqual([expect.objectContaining({ amount: back / 100 })]);
    expect(await paidOut(bill.id)).toEqual([
      expect.objectContaining({ mode: "cash", amount: back / 100 }),
    ]);
    expect((await bills.readBill(bill.id, db)).credits).toMatchObject({
      credited: back,
      to_pay_back: 0,
    });
  });

  test("2. one item can be removed or changed before the refund", async ({ page }) => {
    const bill = await paidBill("Change");
    const [first, second] = both(bill);
    await openEdit(page, bill);
    await typeDiscount(page, first, 10);
    await expect(offer(page)).toContainText(`10% off ${first.bill_name}`);
    await typeDiscount(page, second, 15);
    await expect(offer(page)).toContainText(`15% off ${second.bill_name}`);
    await typeDiscount(page, second, 20);
    await expect(offer(page)).toContainText(`20% off ${second.bill_name}`);
    await expect(offer(page)).not.toContainText(`15% off ${second.bill_name}`);
    await offer(page)
      .getByRole("button", { name: `Remove 10% off ${first.bill_name}` })
      .click();
    await expect(discountInput(page, first)).toHaveValue("");
    await expect(discountInput(page, second)).toHaveValue("20");
    await typeDiscount(page, second, 0);
    await expect(offer(page)).toHaveCount(0);
    expect(await notesOf(bill.id)).toEqual([]);
  });

  test("3. a discount already taken in the same edit is kept when the next needs a refund", async ({
    page,
  }) => {
    const { bill } = await finalBill(
      ids,
      "PartPaid",
      [{ item: ids.brace }, { item: ids.dressing }],
      {
        payLater: true,
        pay: (draft) => [
          {
            mode: "cash",
            amount: (draft.totals.payable - lineFor(draft, ids.brace).patient_payable * 0.1) / 100,
          },
        ],
      },
    );
    const [first, second] = both(bill);
    await openEdit(page, bill);
    await typeDiscount(page, first, 10);
    await expect(
      page.getByRole("region", { name: "Bill lines" }).getByText(/^−₹/).first(),
    ).toBeVisible();
    await expect(offer(page)).toHaveCount(0);
    await typeDiscount(page, second, 15);
    await expect(offer(page)).toContainText(`10% off ${first.bill_name}`);
    await expect(offer(page)).toContainText(`15% off ${second.bill_name}`);
    await offer(page).getByRole("button", { name: "Give 2 discounts and refund…" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Keep in the patient's deposit/).check();
    await dialog.getByRole("button", { name: "Give discount" }).click();
    await expect(page.getByText(/kept in the patient's deposit\./)).toBeVisible();
    expect((await deposits.getDeposit(bill.patient_id, db)).balance).toBe(
      Math.round(second.patient_payable * 0.15),
    );
    expect((await bills.readBill(bill.id, db)).credits.credited).toBe(expected(first, second));
  });

  test("4. the server shares one note over the items and refuses a repeat or an overlap", async () => {
    const bill = await paidBill("Server");
    const [first, second] = both(bill);
    const wanted = asked(first, second);
    const preview = await credits.previewFinalDiscount(bill.id, wanted, db);
    expect(preview.items.map((item) => item.amount)).toEqual([
      Math.round(first.patient_payable * 0.1),
      Math.round(second.patient_payable * 0.15),
    ]);
    expect(preview.pay_back).toBe(expected(first, second));
    await refused(
      credits.previewFinalDiscount(bill.id, { items: [wanted.items[0], wanted.items[0]] }, db),
      400,
      /twice/,
      "the same line twice",
    );
    await refused(
      credits.previewFinalDiscount(bill.id, { items: [{ kind: "percent", value: 5 }] }, db),
      400,
      /needs its item/,
      "an item with no line",
    );
    await query(`UPDATE bill_lines SET package_item_id = $2 WHERE id = $1`, [first.id, ids.brace]);
    await refused(
      credits.previewFinalDiscount(
        bill.id,
        { items: [wanted.items[0], { kind: "percent", value: 5, package_item_id: ids.brace }] },
        db,
      ),
      400,
      /twice/,
      "a package and its own line",
    );
    await query(`UPDATE bill_lines SET package_item_id = NULL WHERE id = $1`, [first.id]);

    const made = await credits.discountFinalBill(
      bill.id,
      { ...wanted, payback: "deposit" },
      desk,
      db,
    );
    expect(made.kept_as_deposit).toBe(expected(first, second));
    expect((await deposits.getDeposit(bill.patient_id, db)).balance).toBe(expected(first, second));
    await refused(
      credits.discountFinalBill(
        bill.id,
        { items: [{ ...wanted.items[0], value: 30 }, wanted.items[1]], payback: "cash" },
        desk,
        db,
      ),
      409,
      /nothing more to give/,
      "one item already has its discount",
    );
    expect(await notesOf(bill.id)).toHaveLength(1);
  });
});
