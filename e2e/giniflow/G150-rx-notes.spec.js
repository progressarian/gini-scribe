import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let made;
let other;

const savedNotes = async () => {
  const { rows } = await query(`SELECT rx_notes FROM giniflow_care_plans WHERE visit_id = $1`, [
    made.visit,
  ]);
  return rows[0]?.rx_notes ?? null;
};

test.describe.serial("G150 prescription notes", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "RxNotes", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [made.visit],
    );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM giniflow_plan_suggestions WHERE visit_id = ANY($1)`, [
      [made?.visit, other?.visit].filter(Boolean),
    ]);
    await query(`DELETE FROM giniflow_care_plans WHERE visit_id = ANY($1)`, [
      [made?.visit, other?.visit].filter(Boolean),
    ]);
    await tearDown(ids);
  });

  test("1. the MO station shows Notes after the next-visit plan and no suggest or typed-medicine sections", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 RxNotes ${tag}`).first(),
    );
    await page.getByText(`P4 RxNotes ${tag}`).first().click();

    const notes = page.locator("#s-rx-notes");
    await expect(notes).toBeVisible();
    await expect(page.getByText("Suggest to the doctor")).toHaveCount(0);
    await expect(page.getByText("Medicines typed by doctor")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ Type a medicine" })).toHaveCount(0);

    const notesBox = await notes.boundingBox();
    const rxBox = await page.locator("#s-rx").boundingBox();
    const planBox = await page.locator(".mo-suggest").boundingBox();
    const referralBox = await page.locator("#s-rx-referral").boundingBox();
    expect(notesBox.y).toBeGreaterThan(rxBox.y);
    expect(notesBox.y).toBeGreaterThan(planBox.y);
    expect(notesBox.y).toBeLessThan(referralBox.y);

    await notes.getByLabel("Notes for the prescription").fill("Review sugar log\nCall if dizzy");
    await expect(notes.getByText("Saved")).toBeVisible();
    await expect.poll(savedNotes).toBe("Review sugar log\nCall if dizzy");
  });

  test("2. the doctor endpoint reads and replaces the same notes", async () => {
    const api = await apiAs("admin");
    const read = await api.get(`/api/giniflow/stations/doctor/${made.visit}/rx-text/notes`);
    expect(read.ok()).toBeTruthy();
    expect((await read.json()).text).toBe("Review sugar log\nCall if dizzy");

    const cleared = await api.put(`/api/giniflow/stations/doctor/${made.visit}/rx-text/notes`, {
      data: { text: "   " },
    });
    expect(cleared.ok()).toBeTruthy();
    expect(await savedNotes()).toBeNull();

    const tooLong = await api.put(`/api/giniflow/stations/mo/${made.visit}/rx-text/notes`, {
      data: { text: "x".repeat(4001) },
    });
    expect(tooLong.status()).toBe(400);

    const unknown = await api.get(`/api/giniflow/stations/mo/${made.visit}/rx-text/secret`);
    expect(unknown.status()).toBe(404);
    await api.dispose();
  });

  test("3. Referral sits below the care-plan suggestions, suggests earlier referrals and saves", async ({
    page,
  }) => {
    const earlier = `Dr Zz Cardio ${tag}, Fortis Mohali`;
    other = await extraVisit(ids, "RxRefOld", { healthray: false });
    const api = await apiAs("admin");
    const seeded = await api.put(`/api/giniflow/stations/mo/${other.visit}/rx-text/referral`, {
      data: { text: earlier },
    });
    expect(seeded.ok()).toBeTruthy();
    await api.dispose();

    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 RxNotes ${tag}`).first(),
    );
    await page.getByText(`P4 RxNotes ${tag}`).first().click();

    const referral = page.locator("#s-rx-referral");
    await expect(referral).toBeVisible();
    const suggestBox = await page.locator(".mo-suggest").boundingBox();
    expect((await referral.boundingBox()).y).toBeGreaterThan(suggestBox.y);

    await referral.getByLabel("Referred to").fill(`zz cardio ${tag}`);
    await referral.getByRole("button", { name: earlier }).click();
    await expect(referral.getByLabel("Referred to")).toHaveValue(earlier);
    await expect(referral.getByText("Saved")).toBeVisible();
    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT referral_note FROM giniflow_care_plans WHERE visit_id = $1`,
          [made.visit],
        );
        return rows[0]?.referral_note ?? null;
      })
      .toBe(earlier);
  });

  test("4. the MO's next-visit suggestion keeps optional monitoring instructions", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 RxNotes ${tag}`).first(),
    );
    await page.getByText(`P4 RxNotes ${tag}`).first().click();

    const suggest = page.locator(".mo-suggest");
    await expect(suggest.getByLabel(/Monitoring instructions/)).toHaveCount(0);
    await suggest.getByLabel(/SMBG/).check();
    await suggest.getByLabel(/Monitoring instructions/).fill("Fasting sugar twice a week");
    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT value->>'monitoringNote' AS note FROM giniflow_plan_suggestions
            WHERE visit_id = $1 AND field = 'next_visit'`,
          [made.visit],
        );
        return rows[0]?.note ?? null;
      })
      .toBe("Fasting sugar twice a week");
  });

  test("5. Needs admission is ticked by the MO and reaches the Rx counter", async ({ page }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 RxNotes ${tag}`).first(),
    );
    await page.getByText(`P4 RxNotes ${tag}`).first().click();

    await page
      .locator(".mo-suggest")
      .getByLabel(/Needs admission/)
      .check();
    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT value->>'needsAdmission' AS flag FROM giniflow_plan_suggestions
            WHERE visit_id = $1 AND field = 'next_visit'`,
          [made.visit],
        );
        return rows[0]?.flag ?? null;
      })
      .toBe("true");

    const api = await apiAs("admin");
    const rx = await api.get(`/api/giniflow/stations/rx/${made.visit}`);
    expect(rx.ok()).toBeTruthy();
    expect((await rx.json()).needsAdmission).toBe(true);
    await api.dispose();
  });
});
