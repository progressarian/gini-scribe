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
    await query(`DELETE FROM giniflow_care_plans WHERE visit_id = $1`, [made?.visit]);
    await tearDown(ids);
  });

  test("1. the MO station shows Notes above the prescription and no suggest or typed-medicine sections", async ({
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
    expect(notesBox.y).toBeLessThan(rxBox.y);

    await notes.getByLabel("Notes for the prescription").fill("Review sugar log\nCall if dizzy");
    await expect(notes.getByText("Saved")).toBeVisible();
    await expect.poll(savedNotes).toBe("Review sugar log\nCall if dizzy");
  });

  test("2. the doctor endpoint reads and replaces the same notes", async () => {
    const api = await apiAs("admin");
    const read = await api.get(`/api/giniflow/stations/doctor/${made.visit}/rx-notes`);
    expect(read.ok()).toBeTruthy();
    expect((await read.json()).notes).toBe("Review sugar log\nCall if dizzy");

    const cleared = await api.put(`/api/giniflow/stations/doctor/${made.visit}/rx-notes`, {
      data: { notes: "   " },
    });
    expect(cleared.ok()).toBeTruthy();
    expect(await savedNotes()).toBeNull();

    const tooLong = await api.put(`/api/giniflow/stations/mo/${made.visit}/rx-notes`, {
      data: { notes: "x".repeat(4001) },
    });
    expect(tooLong.status()).toBe(400);
    await api.dispose();
  });
});
