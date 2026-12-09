import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;

test.describe.serial("G142 predefined remarks fill the medicine remarks field", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. tapping adds and removes remarks, and they are saved with the medicine", async ({
    page,
  }) => {
    const made = await extraVisit(ids, "MoRemarks", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, 'checked_in', 'reception', NOW() - interval '20 minutes'),
              ($1, 'vitals_done', 'vitals', NOW() - interval '5 minutes')`,
      [made.visit],
    );

    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/station/mo", () =>
      page.getByText(`P4 MoRemarks ${tag}`).first(),
    );
    await page.getByText(`P4 MoRemarks ${tag}`).first().click();

    const rx = page.locator("#s-rx");
    await rx
      .getByRole("button", { name: /add (a )?medicine/i })
      .first()
      .click();
    const form = rx.locator(".rx-add");
    const name = `Zz Remark ${tag}`;
    await form.getByPlaceholder("Search — brand or molecule").fill(name);
    await form.getByRole("button", { name: `+ Add “${name}”` }).click();

    const remarks = form.getByRole("textbox", { name: "Remarks" });
    const before = form.getByRole("button", { name: "Take 15 minutes before breakfast" });
    const water = form.getByRole("button", { name: "Take with a full glass of water" });

    await remarks.fill("Monitor sugar");
    await before.click();
    await water.click();
    await expect(remarks).toHaveValue(
      "Monitor sugar; Take 15 minutes before breakfast; Take with a full glass of water",
    );
    await expect(before).toHaveAttribute("aria-pressed", "true");
    await water.click();
    await expect(remarks).toHaveValue("Monitor sugar; Take 15 minutes before breakfast");

    await form.getByRole("button", { name: "+ Add to prescription" }).click();
    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT reason FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name = $2`,
          [made.visit, name],
        );
        return rows[0]?.reason;
      })
      .toBe("Monitor sugar; Take 15 minutes before breakfast");
  });
});
