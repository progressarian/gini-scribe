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

const openMoRx = async (page) => {
  await loginAs(page, "admin");
  await gotoReady(page, "/giniflow/station/mo", () => page.getByText(`P4 MoTimes ${tag}`).first());
  await page.getByText(`P4 MoTimes ${tag}`).first().click();
  return page.locator("#s-rx");
};

test.describe.serial("G143 medicine dose times and permanent delete", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "MoTimes", { healthray: false });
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
    if (made) await query(`DELETE FROM medications WHERE patient_id = $1`, [made.patient]);
    await tearDown(ids);
  });

  test("1. a BD medicine offers two optional times and saves the suggested ones", async ({
    page,
  }) => {
    const rx = await openMoRx(page);
    await rx
      .getByRole("button", { name: /add (a )?medicine/i })
      .first()
      .click();
    const form = rx.locator(".rx-add");
    const name = `Zz Times ${tag}`;
    await form.getByPlaceholder("Search — brand or molecule").fill(name);
    await form.getByRole("button", { name: `+ Add “${name}”` }).click();

    await form.locator("label", { hasText: "Frequency" }).locator("select").selectOption("BD");
    const first = form.getByRole("combobox", { name: "Dose 1 time" });
    const second = form.getByRole("combobox", { name: "Dose 2 time" });
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();

    await form.getByRole("button", { name: "Suggest from timing" }).click();
    await expect(first).toHaveValue("08:30 AM");
    await expect(second).toHaveValue("09:00 PM");

    await first.fill("7");
    const list = form.getByRole("listbox");
    await expect(list.getByRole("option", { name: "07:30 AM" })).toBeVisible();
    await expect(list.getByRole("option", { name: "09:00 AM" })).toHaveCount(0);
    await list.getByRole("option", { name: "07:30 AM" }).click();
    await expect(first).toHaveValue("07:30 AM");
    await expect(form.getByRole("listbox")).toHaveCount(0);

    await first.click();
    await first.press("ArrowDown");
    await first.press("Enter");
    await expect(first).toHaveValue("08:30 AM");

    await second.fill("25");
    await expect(form.getByRole("alert")).toHaveText("Type a time like 8:30 am or 21:00");
    await second.fill("930 pm");
    await second.press("Enter");
    await expect(second).toHaveValue("09:30 PM");

    await form.getByRole("button", { name: "+ Add to prescription" }).click();
    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT times_of_day, time_of_day::text AS t FROM giniflow_rx_items
            WHERE visit_id = $1 AND medicine_name = $2`,
          [made.visit, name],
        );
        return rows[0] ? `${rows[0].times_of_day?.join(",")}|${rows[0].t}` : null;
      })
      .toBe("08:30,21:30|08:30:00");
    await expect(rx.locator(".rx-col-timing em", { hasText: "08:30 AM · 09:30 PM" })).toBeVisible();
  });

  test("2. delete asks first, cancelling keeps it, confirming removes it", async ({ page }) => {
    const rx = await openMoRx(page);
    const name = `Zz Times ${tag}`;
    const del = rx.getByRole("button", { name: `Delete ${name} permanently` });

    await del.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(`Delete ${name} permanently?`)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rx.getByText(name).first()).toBeVisible();

    await del.click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete permanently" }).click();
    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT count(*)::int AS n FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name = $2`,
          [made.visit, name],
        );
        return rows[0].n;
      })
      .toBe(0);
  });

  test("3. a medicine typed for an outside doctor saves its times", async ({ page }) => {
    const rx = await openMoRx(page);
    await rx.getByRole("button", { name: "+ Type a medicine" }).click();
    const form = rx.locator(".rx-add");
    const name = `Zz Outside ${tag}`;
    await form.getByRole("textbox", { name: "Medicine" }).fill(name);
    await form.locator("label", { hasText: "Frequency" }).locator("select").selectOption("BD");
    await form.locator("label", { hasText: "Prescribed by" }).locator("input").fill("Dr Cardio");
    await form.getByRole("combobox", { name: "Dose 1 time" }).fill("7 am");
    await form.getByRole("combobox", { name: "Dose 2 time" }).fill("19:30");
    await form.getByRole("button", { name: "Add", exact: true }).click();

    await expect
      .poll(async () => {
        const { rows } = await query(
          `SELECT times_of_day, time_of_day::text AS t FROM medications
            WHERE patient_id = $1 AND name = $2 AND is_active`,
          [made.patient, name],
        );
        return rows[0] ? `${rows[0].times_of_day?.join(",")}|${rows[0].t}` : null;
      })
      .toBe("07:00,19:30|07:00:00");
    await expect(rx.locator(".rx-ext", { hasText: name })).toContainText("07:00 AM, 07:30 PM");
  });

  test("4. the visit page add and edit medication endpoints keep times", async () => {
    const api = await apiAs("admin");
    const name = `Zz Visit ${tag}`;
    const added = await api.post(`/api/visit/${made.patient}/medication`, {
      data: { name, frequency: "BD", times_of_day: ["21:00", "08:00", "bad"] },
    });
    expect(added.ok()).toBeTruthy();
    const row = await added.json();
    expect(row.times_of_day).toEqual(["08:00", "21:00"]);
    expect(row.time_of_day).toBe("08:00:00");

    const edited = await api.patch(`/api/visit/${made.patient}/medication/${row.id}`, {
      data: { times_of_day: ["07:15"] },
    });
    expect((await edited.json()).times_of_day).toEqual(["07:15"]);

    const cleared = await api.patch(`/api/visit/${made.patient}/medication/${row.id}`, {
      data: { times_of_day: [] },
    });
    const after = await cleared.json();
    expect(after.times_of_day).toBeNull();
    expect(after.time_of_day).toBeNull();

    const untouched = await api.patch(`/api/visit/${made.patient}/medication/${row.id}`, {
      data: { dose: "500mg" },
    });
    expect((await untouched.json()).times_of_day).toBeNull();
    await api.dispose();
  });
});
