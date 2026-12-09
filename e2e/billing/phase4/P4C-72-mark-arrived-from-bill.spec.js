import { test, expect } from "@playwright/test";
import { getPool, one } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { closePdfViewer, pdfViewer } from "../../helpers/pdfViewer.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { newTag, setUp, tearDown } from "./p4-bills-fixture.mjs";
import {
  draftWith,
  dropShifts,
  inCash,
  openDeskShift,
  payOn,
  prepareCategory,
} from "../phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const reception = await import("../../../server/services/giniflow/receptionStation.js");

const tag = newTag();
const RECEPTION = "/giniflow/station/reception";
let ids;
const visits = {};

const actions = (page) => page.getByRole("region", { name: "Bill actions" });
const arrivalNote = (page) =>
  page.locator(".workflow-note").filter({ hasText: "is not marked arrived" });
const askDialog = (page, label) =>
  page.getByRole("dialog").filter({ hasText: `Has P4 ${label} ${tag} arrived?` });
const checkInPanel = (page) => page.getByRole("dialog", { name: "Check in" });
const statusOf = async (visit) =>
  (await one(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [visit])).current_status;

async function paidDraft(label) {
  const made = await draftWith(ids, label, [{ item: ids.dressing }]);
  await payOn(made.bill.id, inCash(made.bill));
  visits[label] = made.visit;
  return made.visit;
}

async function openBill(page, label) {
  await loginAs(page, "reception");
  await gotoReady(page, `${RECEPTION}?tab=bill&visit=${visits[label]}`, () => actions(page));
}

async function finaliseAndClosePrint(page) {
  await actions(page).getByRole("button", { name: "Finalise & print" }).click();
  await expect(pdfViewer(page)).toBeVisible();
  await expect(page.getByRole("dialog").filter({ hasText: "arrived?" })).toHaveCount(0);
  await closePdfViewer(page);
}

test.describe.serial("P4C-72 mark a patient arrived from the bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(1000);
    await paidDraft("ArriveLater");
    await paidDraft("ArriveNow");
    await paidDraft("OnFloor");
    await reception.markArrived(visits.OnFloor, null, getPool());
  });

  test.afterAll(async () => {
    try {
      await tearDown(ids);
    } finally {
      await dropShifts();
    }
  });

  test("1. a booked patient's bill says they are not marked arrived and opens check-in", async ({
    page,
  }) => {
    await openBill(page, "ArriveLater");
    await expect(arrivalNote(page)).toContainText(`P4 ArriveLater ${tag}`);
    await arrivalNote(page).getByRole("button", { name: "✓ Mark arrived" }).click();
    await expect(checkInPanel(page)).toBeVisible();
    await expect(checkInPanel(page)).toContainText(`P4 ArriveLater ${tag}`);
    await page.screenshot({ path: "e2e/.artifacts/P4C-72-checkin-from-bill.png" });
    await page.mouse.click(5, 300);
    await expect(checkInPanel(page)).toHaveCount(0);
    expect(await statusOf(visits.ArriveLater)).toBe("booked");
  });

  test("2. after the bill is final and printed, Coming later leaves the patient booked", async ({
    page,
  }) => {
    await openBill(page, "ArriveLater");
    await finaliseAndClosePrint(page);
    const ask = askDialog(page, "ArriveLater");
    await expect(ask).toBeVisible();
    await page.screenshot({ path: "e2e/.artifacts/P4C-72-ask-after-bill.png" });
    await ask.getByRole("button", { name: "Coming later" }).click();
    await expect(ask).toHaveCount(0);
    await expect(checkInPanel(page)).toHaveCount(0);
    expect(await statusOf(visits.ArriveLater)).toBe("booked");
    await expect(arrivalNote(page)).toBeVisible();
  });

  test("3. Mark arrived in the popup checks the patient in without asking for the bill again", async ({
    page,
  }) => {
    await openBill(page, "ArriveNow");
    await finaliseAndClosePrint(page);
    const ask = askDialog(page, "ArriveNow");
    await ask.getByRole("button", { name: "✓ Mark arrived" }).click();
    const panel = checkInPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("button", { name: /Collect|bill later/i })).toHaveCount(0);
    await panel.getByRole("button", { name: /^Check in/ }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => statusOf(visits.ArriveNow)).not.toBe("booked");
    await expect(arrivalNote(page)).toHaveCount(0);
  });

  test("4. a patient already on the floor gets neither the note nor the popup", async ({
    page,
  }) => {
    await openBill(page, "OnFloor");
    await expect(arrivalNote(page)).toHaveCount(0);
    await finaliseAndClosePrint(page);
    await page.waitForTimeout(500);
    await expect(page.getByRole("dialog").filter({ hasText: "arrived?" })).toHaveCount(0);
  });
});
