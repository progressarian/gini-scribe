import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { CONSULTANTS, USERS } from "../../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const cards = await import("../../../server/services/billing/membershipCards.js");
const plans = await import("../../../server/services/billing/membershipPlans.js");

const db = getPool();
const tag = newTag();
const admin = { actorId: USERS.admin.id, ip: "10.9.7.7", role: "admin" };
let ids;
let plan;
const made = {};

async function card(label, consultUsed, dietitianUsed = 0) {
  const { patient } = await extraVisit(ids, label);
  const created = await cards.createCard(
    {
      patient_id: patient,
      plan_id: plan.id,
      started_on: "2026-01-10",
      consult_used: consultUsed,
      dietitian_used: dietitianUsed,
      reason: "E2E paper receipt",
    },
    admin,
    db,
  );
  return { ...created, patient };
}

const open = (page) =>
  gotoReady(page, "/billing/memberships", () => page.getByRole("heading", { name: "Memberships" }));
const search = (page) => page.getByLabel("Search", { exact: true });
const rows = (page) => page.getByRole("table", { name: "Membership cards" }).locator("tbody tr");

test.describe.serial("E5 memberships page", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    plan = await plans.createPlan(
      {
        code: `M${tag}`.toUpperCase(),
        name: `Gold ${tag}`,
        price: 5000,
        consult_count: 4,
        dietitian_count: 2,
        lab_discount_pct: 10,
        lab_excludes_outsourced: false,
      },
      admin,
      db,
    );
    made.booked = await card("MemberBooked", 1);
    made.used = await card("MemberUsed", 4, 2);
    for (const days of [3, 10, 17, 24]) {
      await query(
        `INSERT INTO appointments (patient_id, patient_name, file_no, appointment_date, visit_type,
                                   doctor_id, status)
         SELECT id, name, file_no, CURRENT_DATE + $2::int, 'Follow Up', $3, 'scheduled'
           FROM patients WHERE id = $1`,
        [made.booked.patient, days, CONSULTANTS.banshali.id],
      );
    }
  });

  test.afterAll(async () => {
    if (plan) {
      await query(
        `DELETE FROM membership_card_uses WHERE card_id IN
           (SELECT id FROM membership_cards WHERE plan_id = $1)`,
        [plan.id],
      );
      await query(`DELETE FROM membership_cards WHERE plan_id = $1`, [plan.id]);
    }
    await tearDown(ids);
    if (plan) {
      await query(`DELETE FROM discount_rules WHERE membership_plan_id = $1`, [plan.id]);
      await query(`DELETE FROM membership_plans WHERE id = $1`, [plan.id]);
      await query(`DELETE FROM service_items WHERE id = $1`, [plan.service_item_id]);
    }
  });

  test("1. search, status tabs and the appointments filter narrow the list", async ({ page }) => {
    await loginAs(page, "admin");
    await open(page);
    await search(page).fill(tag);
    await expect(rows(page)).toHaveCount(2);
    const totals = page.getByRole("group", { name: "Totals for these memberships" });
    await expect(totals).toContainText("still pending6");
    const booked = rows(page).filter({ hasText: made.booked.card_no });
    await expect(booked).toContainText("3 of 4");
    await booked.getByText("4 more").click();
    await expect(booked.getByRole("listitem")).toHaveCount(4);

    await page.getByRole("tab", { name: "Used up", exact: true }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(made.used.card_no);
    await page.getByRole("tab", { name: "Active", exact: true }).click();
    await expect(rows(page)).toContainText(made.booked.card_no);

    await page.getByLabel("Appointments", { exact: true }).click();
    await page.getByRole("option", { name: "No pending appointment" }).click();
    await expect(page.getByText("No memberships found")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(search(page)).toHaveValue("");
  });

  test("2. a card opens, edits and goes back with the search kept", async ({ page }) => {
    await loginAs(page, "admin");
    await open(page);
    await search(page).fill(tag);
    const { card_no: cardNo } = made.booked;
    await page.getByRole("button", { name: new RegExp(`^Open card ${cardNo}`) }).click();
    await expect(page.getByRole("region", { name: `Membership card ${cardNo}` })).toBeVisible();
    await page.getByRole("button", { name: "← All cards" }).click();
    await expect(search(page)).toHaveValue(tag);
    await page.getByRole("button", { name: new RegExp(`^Edit card ${cardNo}`) }).click();
    await page.getByLabel("Total consultations").fill("6");
    await page.getByLabel("Reason for the change").fill("Two extra as goodwill");
    await page.getByRole("button", { name: "Review changes" }).click();
    const popup = page.getByRole("dialog");
    await expect(popup).toContainText(`Update card ${cardNo}?`);
    await expect(popup).toContainText("4 → 6");
    await popup.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Card updated.")).toBeVisible();
    await expect(page.getByRole("region", { name: `Membership card ${cardNo}` })).toContainText(
      "5 of 6 consultations left",
    );
  });

  test("3. reception sees the members but can't add or edit", async ({ page }) => {
    await loginAs(page, "reception");
    await open(page);
    await search(page).fill(tag);
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Add membership" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Edit card/ })).toHaveCount(0);
  });
});
