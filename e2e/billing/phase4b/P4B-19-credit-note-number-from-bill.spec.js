import { test, expect } from "@playwright/test";
import { one, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { closePdfViewer, expectPdfInViewer } from "../../helpers/pdfViewer.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption } from "../../helpers/pickers.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
import { dropShifts, finalBill, inCash, openDeskShift, prepareCategory } from "./p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
const SETTINGS = "/settings/billing";
const INBOX = "/desk-requests";
let ids;
let fixtureSeries;

const actions = (page) => page.getByRole("region", { name: "Bill actions" });
const refunds = (page) => page.getByRole("region", { name: "Refunds" });
const dialog = (page) => page.getByRole("dialog");
const waitingRow = (page, billNo) =>
  page
    .getByRole("table", { name: "Billing requests" })
    .getByRole("row")
    .filter({ hasText: `Bill ${billNo}` })
    .filter({ has: page.getByRole("button", { name: /^Reject request for/ }) });
const creditSeries = () =>
  one(`SELECT prefix, number_width, next_no FROM bill_series WHERE series = 'CN' AND fy = $1`, [
    ids.fy,
  ]);

async function openBill(page, bill) {
  await gotoReady(page, `${RECEPTION}?tab=bill&visit=${bill.visit_id}&bill=${bill.id}`, () =>
    actions(page),
  );
}

async function openInbox(page) {
  await loginAs(page, "admin");
  await gotoReady(page, INBOX, () => page.getByRole("heading", { name: "Billing requests" }));
}

test.describe.serial("P4B-19 a credit note is numbered from its bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(0);
    ids.bill = (await finalBill(ids, "CnSetup", [{ item: ids.brace }], { pay: inCash })).bill;
    fixtureSeries = await creditSeries();
    await query(`DELETE FROM bill_series WHERE series = 'CN' AND fy = $1`, [ids.fy]);
  });

  test.afterAll(async () => {
    try {
      await query(`DELETE FROM bills WHERE original_bill_id = $1`, [ids.bill.id]).catch(() => {});
      if (fixtureSeries) {
        await query(
          `INSERT INTO bill_series (series, fy, prefix, number_width, next_no)
           VALUES ('CN', $1, $2, $3, $4) ON CONFLICT (series, fy) DO NOTHING`,
          [ids.fy, fixtureSeries.prefix, fixtureSeries.number_width, fixtureSeries.next_no],
        );
      }
    } finally {
      await tearDown(ids);
      await dropShifts();
    }
  });

  test("1. reception asks for a refund at the counter", async ({ page }) => {
    await loginAs(page, "reception");
    await openBill(page, ids.bill);
    await actions(page).getByRole("button", { name: "Refund…" }).click();
    await chooseOption(dialog(page).getByLabel("Refund by"), "As paid");
    await chooseOption(dialog(page).getByRole("button", { name: /^Reason/ }), "Long waiting time");
    await dialog(page).getByRole("button", { name: "Send request" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(refunds(page)).toContainText("Refund requested — waiting for admin.");
  });

  test("2. with no CN series set up, the admin approves and the credit note takes the bill number with -CN", async ({
    page,
  }) => {
    expect(await creditSeries()).toBeNull();
    await openInbox(page);
    await waitingRow(page, ids.bill.bill_no)
      .getByRole("button", { name: `Approve refund on bill ${ids.bill.bill_no}` })
      .click();
    await dialog(page).getByRole("button", { name: "Approve refund" }).click();
    await expect(dialog(page)).toHaveCount(0);
    const note = await one(
      `SELECT c.bill_no, c.series FROM billing_requests r JOIN bills c ON c.id = r.credit_note_id
        WHERE r.bill_id = $1 AND r.kind = 'refund' AND r.status = 'approved'`,
      [ids.bill.id],
    );
    expect(note).toEqual({ bill_no: `${ids.bill.bill_no}-CN`, series: "CN" });
    expect(await creditSeries(), "no CN series row is needed or created").toBeNull();
  });

  test("3. Billing settings shows only the Bills series, with no financial year to pick", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await gotoReady(page, SETTINGS, () => page.getByRole("region", { name: "Number series" }));
    const card = page.getByRole("region", { name: "Number series" });
    await expect(card.getByLabel("Financial year")).toHaveCount(0);
    await expect(card.getByLabel("Bills prefix")).toBeVisible();
    await expect(card.getByLabel("Credit notes prefix")).toHaveCount(0);
    await expect(card.getByLabel("Receipts prefix")).toHaveCount(0);
    await expect(card.getByLabel("Deposits prefix")).toHaveCount(0);
  });

  test("5. reception pays the cash back from the open shift and the refund receipt prints", async ({
    page,
    request,
  }) => {
    const cn = `${ids.bill.bill_no}-CN`;
    await loginAs(page, "reception");
    await openBill(page, ids.bill);
    await expect(refunds(page)).toContainText(`Credit note ${cn}`);
    const payOut = refunds(page).getByRole("group", { name: `Pay out on ${cn}` });
    const go = payOut.getByRole("button", { name: /^Pay out ₹/ });
    await expect(go).toBeEnabled();
    await go.click();
    await expect(refunds(page)).toContainText(`on ${cn}.`);
    await expect(refunds(page)).toContainText("Paid back");
    const paid = await one(
      `SELECT x.mode, x.amount FROM payments x JOIN bills c ON c.id = x.bill_id
        WHERE c.original_bill_id = $1 AND x.direction = 'out'`,
      [ids.bill.id],
    );
    expect(paid.mode).toBe("cash");
    await refunds(page).getByRole("button", { name: "Print refund receipt" }).click();
    const href = await expectPdfInViewer(page, "/refund-receipt.pdf?token=");
    await closePdfViewer(page);
    const pdf = await request.get(new URL(href, page.url()).toString());
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
  });
});
