import { test, expect } from "@playwright/test";
import { getPool, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { closePdfViewer, expectPdfInViewer } from "../../helpers/pdfViewer.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { USERS } from "../../fixtures/data.mjs";
import { fromPaise } from "../../../src/components/billing/format.js";
import { desk, extraVisit, newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const payments = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");

const db = getPool();
const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
let ids;
let payLaterBefore = false;

const setPayLater = (on) => query(`UPDATE billing_settings SET allow_pay_later = $1`, [on]);

const closeShifts = () =>
  query(`DELETE FROM cash_shifts WHERE user_id = $1`, [USERS.reception.id]).catch(() => {});

async function freshBill(label) {
  const made = await extraVisit(ids, label);
  made.bill = (await bills.openDraft(made.visit, desk, db)).id;
  await bills.addLine(made.bill, { item_id: ids.brace }, desk, db);
  await bills.setCategory(made.bill, { category: ids.paid }, desk, db);
  return made;
}

const pad = (page) => page.getByRole("region", { name: "Totals and payment" });

const open = (page, visitId) =>
  gotoReady(page, `${RECEPTION}?tab=bill&visit=${visitId}`, () => pad(page));

const mode = (page, index) => pad(page).getByLabel("Mode").nth(index);

const totalRow = (page, label) =>
  pad(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });

const duesOf = async (billId) =>
  (await payments.listDues({}, db)).filter((row) => row.bill_id === billId);

test.describe.serial("P4C-71 split payment with pay later", () => {
  test.describe.configure({ retries: 1 });

  test.beforeAll(async () => {
    payLaterBefore =
      (await query(`SELECT allow_pay_later FROM billing_settings`)).rows[0]?.allow_pay_later ??
      false;
    ids = await setUp(tag);
    await setPayLater(true);
    await closeShifts();
    await shifts.openShift({ opening_cash: 0 }, desk, db);
  });

  test.afterAll(async () => {
    await setPayLater(payLaterBefore).catch(() => {});
    await tearDown(ids);
    await closeShifts();
  });

  test("1. part paid in cash and the rest as pay later finalises with that balance due", async ({
    page,
  }) => {
    const made = await freshBill("Split");
    ids.split = made;
    await loginAs(page, "reception");
    await open(page, made.visit);
    await expect(totalRow(page, "Amount Due").getByRole("cell")).toHaveText(fromPaise(80000));

    await mode(page, 0).selectOption("cash");
    await pad(page).getByLabel("Amount Received").fill("500");
    await pad(page).getByRole("button", { name: "Split payment" }).click();
    await mode(page, 1).selectOption({ label: "Pay later" });
    await expect(pad(page).getByLabel("Amount to Pay Later")).toHaveValue("300");
    await expect(pad(page).locator(".bc-pay__laterdue dd")).toHaveText(fromPaise(30000));
    await expect(pad(page).getByLabel("Remaining balance")).toHaveText(fromPaise(0));
    await expect(pad(page).getByRole("checkbox", { name: "Pay later" })).toHaveCount(0);

    await pad(page)
      .getByRole("button", { name: /Take payment & print/ })
      .click();
    await expectPdfInViewer(page, `/api/billing/bills/${made.bill}/bill.pdf`);
    await closePdfViewer(page);

    const saved = await bills.readBill(made.bill, db);
    expect(saved.status).toBe("final");
    expect(saved.pay_later).toBe(true);
    expect(saved.totals.paid).toBe(50000);
    made.billNo = saved.bill_no;
    expect(saved.totals.payable - saved.totals.paid).toBe(30000);
    const taken = (
      await query(
        `SELECT mode, amount::numeric AS amount FROM payments WHERE bill_id = $1 AND direction = 'in'`,
        [made.bill],
      )
    ).rows;
    expect(taken).toEqual([{ mode: "cash", amount: "500.00" }]);

    await expect(
      pad(page).getByText(
        `Payment taken. Bill ${saved.bill_no} made final. ${fromPaise(30000)} left to pay later on bill ${saved.bill_no}.`,
      ),
    ).toBeVisible();
    await expect(totalRow(page, "Amount Due (pay later)").getByRole("cell")).toHaveText(
      fromPaise(30000),
    );

    const dues = await duesOf(made.bill);
    expect(dues).toHaveLength(1);
    expect(dues[0]).toMatchObject({ paid: 50000, outstanding: 30000, pay_later: true });
  });

  test("2. the pay later amount must make up the rest before the bill can finalise", async ({
    page,
  }) => {
    const made = await freshBill("Short");
    await loginAs(page, "reception");
    await open(page, made.visit);

    await mode(page, 0).selectOption("card");
    await pad(page).getByLabel("Amount Received").fill("600");
    await pad(page).getByRole("button", { name: "Split payment" }).click();
    await mode(page, 1).selectOption({ label: "Pay later" });
    await pad(page).getByLabel("Amount to Pay Later").fill("100");

    const go = pad(page).getByRole("button", { name: /Take payment/ });
    await expect(go).toBeDisabled();
    const shortText = `The payments and pay later add up to ${fromPaise(70000)} — they must add up to ${fromPaise(80000)}.`;
    await expect(pad(page).getByRole("alert").filter({ hasText: shortText })).toBeVisible();
    await pad(page).locator(".bc-pay__gowrap").hover();
    await expect(pad(page).getByRole("tooltip")).toContainText(
      `The payments and pay later add up to ${fromPaise(70000)} — they must add up to ${fromPaise(80000)}.`,
    );
    await expect(mode(page, 0).locator("option", { hasText: "Pay later" })).toHaveCount(0);

    await pad(page)
      .getByRole("button", { name: /^Fill payment 2/ })
      .click();
    await expect(pad(page).getByLabel("Amount to Pay Later")).toHaveValue("200");
    await expect(go).toBeEnabled();
    await go.click();
    await expectPdfInViewer(page, `/api/billing/bills/${made.bill}/bill.pdf`);

    const saved = await bills.readBill(made.bill, db);
    expect(saved.status).toBe("final");
    expect(saved.pay_later).toBe(true);
    expect(saved.totals.paid).toBe(60000);
  });

  test("3. pay later on its own finalises with nothing taken", async ({ page }) => {
    const made = await freshBill("AllLater");
    await loginAs(page, "reception");
    await open(page, made.visit);

    await mode(page, 0).selectOption({ label: "Pay later" });
    await expect(pad(page).getByLabel("Amount to Pay Later")).toHaveValue("800");
    await pad(page).getByRole("button", { name: "Finalise & print" }).click();
    await expectPdfInViewer(page, `/api/billing/bills/${made.bill}/bill.pdf`);

    const saved = await bills.readBill(made.bill, db);
    expect(saved.status).toBe("final");
    expect(saved.pay_later).toBe(true);
    expect(saved.totals.paid).toBe(0);
    expect(
      (await query(`SELECT id FROM payments WHERE bill_id = $1`, [made.bill])).rows,
    ).toHaveLength(0);
  });

  test("4. pay later is not offered as a split when it isn't allowed", async ({ page }) => {
    const made = await freshBill("Off");
    await setPayLater(false);
    try {
      await loginAs(page, "reception");
      await open(page, made.visit);
      await expect(mode(page, 0).locator("option", { hasText: "Pay later" })).toHaveCount(0);
    } finally {
      await setPayLater(true);
    }
  });

  test("5. the pay later balance is collected afterwards and leaves the dues list", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    await open(page, ids.split.visit);
    await expect(
      page.getByRole("button", { name: new RegExp(`^P4 Split ${tag}.*${fromPaise(30000)} due`) }),
    ).toBeVisible();
    await page.getByRole("button", { name: `Open bill ${ids.split.billNo}` }).click();
    await expect(totalRow(page, "Amount Due (pay later)").getByRole("cell")).toHaveText(
      fromPaise(30000),
    );
    await expect(mode(page, 0).locator("option", { hasText: "Pay later" })).toHaveCount(0);

    await mode(page, 0).selectOption("upi");
    await pad(page).getByLabel("Amount Received").fill("300");
    await pad(page).getByRole("button", { name: "Take payment", exact: false }).click();
    await expect(pad(page).getByText("Payment taken.")).toBeVisible();
    await expect(totalRow(page, "Amount Due").getByRole("cell")).toHaveText(fromPaise(0));

    const saved = await bills.readBill(ids.split.bill, db);
    expect(saved.totals.paid).toBe(80000);
    expect(await duesOf(ids.split.bill)).toHaveLength(0);
  });
});
