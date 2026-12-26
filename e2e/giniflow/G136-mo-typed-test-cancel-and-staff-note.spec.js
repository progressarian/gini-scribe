import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { desk, extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { chooseOption } from "../helpers/pickers.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const typed = `Zz Typed ${tag}`;
const note = `Collect fasting sample ${tag}`;
let ids;
let made;

const ordered = async () =>
  (
    await query(
      `SELECT o.id AS order_id, o.internal_note, t.id, t.test_name
         FROM giniflow_lab_orders o
         JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 ORDER BY t.test_name`,
      [made.visit],
    )
  ).rows;

test.describe.serial("G136 typed tests order, cancel with a reason, staff-only note", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "TypedTest", { healthray: false });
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
    await tearDown(ids);
  });

  test("1. the MO orders a typed test with a note, edits it, and cancels with a reason", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 TypedTest ${tag}`).first(),
    );
    await page.getByText(`P4 TypedTest ${tag}`).first().click();

    const section = page.locator(".dp-sec").filter({ hasText: "Tests to order" });
    await section.getByRole("searchbox", { name: "Search tests" }).fill(typed);
    await section.getByRole("button", { name: "Add for this patient" }).click();
    await section.getByRole("textbox", { name: "Staff note (optional)" }).fill(note);
    await section.getByRole("button", { name: "Confirm", exact: true }).click();
    await page.getByRole("button", { name: /^Order for / }).click();

    await expect.poll(async () => (await ordered()).map((t) => t.test_name)).toEqual([typed]);
    expect((await ordered())[0].internal_note).toBe(note);

    const list = section.getByLabel("Tests already ordered");
    await expect(list).toContainText(typed);
    await expect(list).toContainText(note);

    await list.getByRole("button", { name: "Edit note" }).click();
    await list.getByRole("textbox", { name: "Staff note" }).fill(`${note} updated`);
    await list.getByRole("button", { name: "Save note" }).click();
    await expect.poll(async () => (await ordered())[0].internal_note).toBe(`${note} updated`);

    await list.getByRole("button", { name: `✕ Cancel ${typed}` }).click();
    const form = list.getByRole("form", { name: `Cancel ${typed}` });
    await chooseOption(
      form.getByRole("button", { name: /^Reason/ }),
      "Other — write your own reason",
    );
    await expect(form.getByRole("button", { name: `Cancel ${typed}` })).toBeDisabled();
    await form.getByRole("textbox", { name: "Note" }).fill("added on the wrong patient");
    await form.getByRole("button", { name: `Cancel ${typed}` }).click();

    await expect.poll(async () => (await ordered()).length).toBe(0);
    const { rows } = await query(
      `SELECT reason, note, source FROM giniflow_test_cancellations WHERE visit_id = $1`,
      [made.visit],
    );
    expect(rows).toEqual([
      { reason: "other", note: "added on the wrong patient", source: "station" },
    ]);
  });

  test("2. a missing reason and a paid test are refused", async () => {
    const admin = await apiAs("admin");
    const base = `/api/giniflow/stations/mo/${made.visit}/tests`;
    const res = await admin.post(base, { data: { urgency: "today", tests: [ids.hba1cName] } });
    expect(res.status(), await res.text()).toBe(200);
    const [line] = await ordered();
    const remove = `${base}/${line.order_id}/remove`;

    const noReason = await admin.post(remove, { data: { testId: line.id } });
    expect(noReason.status()).toBe(400);

    await query(`UPDATE giniflow_lab_orders SET payment_status = 'paid' WHERE id = $1`, [
      line.order_id,
    ]);
    const paid = await admin.post(remove, {
      data: { testId: line.id, reason: "billed_by_mistake" },
    });
    expect(paid.status()).toBe(409);
    expect(await ordered()).toHaveLength(1);
  });

  test("3. the staff note reaches the lab, doctor and billing screens", async ({ page }) => {
    const admin = await apiAs("admin");
    const [line] = await ordered();
    await query(`UPDATE giniflow_lab_orders SET payment_status = 'pending' WHERE id = $1`, [
      line.order_id,
    ]);
    const saved = await admin.put(
      `/api/giniflow/stations/mo/${made.visit}/tests/${line.order_id}/note`,
      { data: { note } },
    );
    expect(saved.status(), await saved.text()).toBe(200);

    const consult = await admin.get(`/api/giniflow/stations/doctor/${made.visit}`);
    expect(consult.status()).toBe(200);
    expect((await consult.json()).orders[0].team_note.text).toBe(note);

    const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
    const { openDraft } = await import("../../server/services/billing/bills.js");
    const bill = await openDraft(made.visit, desk, db);
    expect(bill.lines.map((l) => l.team_note?.text).filter(Boolean)).toEqual([note]);

    await loginAs(page, "lab");
    await gotoReady(page, "/giniflow/station/lab", () => page.getByText(note).first());
    await expect(page.getByText(note).first()).toBeVisible();
  });
});
