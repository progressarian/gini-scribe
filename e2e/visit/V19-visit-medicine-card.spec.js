import { test, expect } from "@playwright/test";
import { query, registerEnumArrayParsers } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { buildCard } = await import("../../server/services/giniflow/medicineCard.js");

const tag = newTag();
const made = {};
let ids;

const med = (patientId, name, { when, frequency = "OD", change = null, external = null }) =>
  query(
    `INSERT INTO medications (patient_id, name, dose, frequency, when_to_take, change_type,
                              external_doctor, is_active)
     VALUES ($1, $2, '1 tab', $3, $4::when_to_take_pill[], $5, $6, true)`,
    [patientId, `${name} ${tag}`, frequency, [when].flat(), change, external],
  );

const cardUrl = (who, file = "medicine-card", appointment = who.appointment) =>
  `/api/visit/${who.patient}/${file}?appointment_id=${appointment}`;

async function get(url) {
  const api = await apiAs("admin");
  const response = await api.get(url);
  const result = {
    status: response.status(),
    type: response.headers()["content-type"],
    body: await response.body(),
  };
  await api.dispose();
  return result;
}

const openCard = async (page, who) => {
  await loginAs(page, "admin");
  const card = page.getByRole("region", { name: "Medicine card" });
  await gotoReady(
    page,
    `/visit?patient=${who.patient}&appt=${who.appointment}&tab=medcard`,
    () => card,
    { timeout: 30000 },
  );
  return card;
};

test.describe.serial("V19 the visit page shows the Rx station's medicine card", () => {
  test.beforeAll(async () => {
    await registerEnumArrayParsers();
    ids = await setUp(tag);
    made.full = await extraVisit(ids, "VisitCard", { healthray: false });
    made.empty = await extraVisit(ids, "VisitNoCard", { healthray: false });
    await med(made.full.patient, "Thyronorm", { when: "Fasting" });
    await med(made.full.patient, "Magnesium", { when: "After breakfast", change: "new" });
    await med(made.full.patient, "Reclimet", { when: "Before dinner", change: "changed" });
    await med(made.full.patient, "Awiqli", { when: "After breakfast", frequency: "Weekly" });
    await med(made.full.patient, "Fortnight", { when: "At bedtime", frequency: "Fortnightly" });
    await med(made.full.patient, "Twice", {
      when: ["After breakfast", "After dinner"],
      frequency: "BD",
    });
    await med(made.full.patient, "Outside", { when: "At bedtime", external: "Dr Cardio" });
  });

  test.afterAll(async () => {
    await query(`DELETE FROM medications WHERE name LIKE $1`, [`%${tag}`]);
    await tearDown(ids);
  });

  test("1. the page gets the same card the Rx station builds", async () => {
    const { status, body } = await get(cardUrl(made.full));
    expect(status).toBe(200);
    const station = await buildCard(made.full.patient, db, { visitId: made.full.visit });
    expect(JSON.parse(body)).toEqual(JSON.parse(JSON.stringify(station)));
  });

  test("2. another patient's appointment is refused", async () => {
    const other = made.empty.appointment;
    expect((await get(cardUrl(made.full, "medicine-card", other))).status).toBe(404);
    expect((await get(cardUrl(made.full, "medicine-card.pdf", other))).status).toBe(404);
  });

  test("3. the card opens as a PDF with or without an appointment", async () => {
    for (const url of [
      cardUrl(made.full, "medicine-card.pdf"),
      `/api/visit/${made.full.patient}/medicine-card.pdf`,
    ]) {
      const { status, type, body } = await get(url);
      expect(status).toBe(200);
      expect(type).toContain("application/pdf");
      expect(body.subarray(0, 4).toString()).toBe("%PDF");
    }
  });

  test("4. on screen: groups by time of day, change tags and the card viewer", async ({ page }) => {
    const card = await openCard(page, made.full);
    for (const label of [
      "Empty Stomach",
      "After Breakfast",
      "Before Dinner",
      "Bedtime",
      "Weekly",
      "Once in 14 days",
    ])
      await expect(card.getByText(label, { exact: true })).toBeVisible();
    const row = (name) => card.locator(".test-row").filter({ hasText: `${name} ${tag}` });
    await expect(row("Awiqli")).toHaveCount(1);
    await expect(row("Twice")).toHaveCount(2);
    await expect(row("Magnesium").getByText("New", { exact: true })).toBeVisible();
    await expect(row("Reclimet").getByText("Changed", { exact: true })).toBeVisible();
    await expect(row("Outside").getByText("Ext", { exact: true })).toBeVisible();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/visit-medcard.png` });
    await card.getByRole("button", { name: "View medicine card" }).click();
    await expect(page.getByText(/^Medicine card — P4 VisitCard/).first()).toBeVisible();
    await expect(page.getByText("Post-visit summary")).toHaveCount(0);
    await expect(page.getByText("HealthRay synced")).toHaveCount(0);
  });

  test("5. with no medicines the card says so and cannot be opened", async ({ page }) => {
    const card = await openCard(page, made.empty);
    await expect(card.getByText("No active medicines")).toBeVisible();
    await expect(card.getByRole("button", { name: "View medicine card" })).toBeDisabled();
  });
});
