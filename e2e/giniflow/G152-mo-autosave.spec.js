import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let made;
const name = `P4 MoAuto ${tag}`;

const openStation = async (page) => {
  await loginAs(page, "admin");
  await gotoReady(page, "/giniflow/station/mo", () => page.getByText(name).first());
  await page.getByText(name).first().click();
};

test.describe.serial("G152 the MO station autosaves 10 seconds after a change", () => {
  test.setTimeout(90_000);

  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "MoAuto", { healthray: false });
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
    if (made) await query(`DELETE FROM vitals WHERE patient_id = $1`, [made.patient]);
    await tearDown(ids);
  });

  test("1. workup entries save on their own without pressing Save", async ({ page }) => {
    await openStation(page);
    const tests = page.locator(".dp-sec").filter({ hasText: "🔬 Tests to order" });
    await tests.getByRole("searchbox", { name: "Search tests" }).fill(`Zz Auto ${tag}`);
    await tests.getByRole("button", { name: "+ Add for this patient" }).click();
    await tests.getByRole("textbox", { name: /Staff note/ }).fill("autosaved note");

    const bar = page.locator(".mo-actions");
    await expect(bar.getByRole("status")).toHaveText("Unsaved changes");

    const started = Date.now();
    await page.waitForResponse(
      (r) => r.url().endsWith("/draft") && r.request().method() === "PUT" && r.ok(),
      { timeout: 20_000 },
    );
    expect(Date.now() - started).toBeGreaterThan(8_000);
    await expect(bar.getByRole("status")).toContainText(/^Saved /);
    await expect(page.locator(".toast")).toHaveCount(0);

    await page.reload();
    await expect(tests.getByRole("textbox", { name: /Staff note/ })).toHaveValue("autosaved note");
  });

  test("2. history saves on its own and the editor stays open", async ({ page }) => {
    await openStation(page);
    const history = page.locator("#s-patient-history");
    await history.getByRole("button", { name: "Add history" }).click();
    await history.getByRole("textbox").fill("Diabetic since 2012");
    await expect(history.getByRole("status")).toHaveText("Not saved yet");

    await expect(history.getByRole("status")).toHaveCount(0, { timeout: 20_000 });
    await expect(history.getByRole("textbox")).toBeEnabled();
    await expect(history.getByRole("textbox")).toHaveValue("Diabetic since 2012");

    const { rows } = await query(
      `SELECT body FROM patient_mo_history_versions WHERE patient_id = $1 ORDER BY id`,
      [made.patient],
    );
    expect(rows.map((r) => r.body)).toEqual(["Diabetic since 2012"]);

    await history.getByRole("textbox").fill("Diabetic since 2012\nStent in 2025");
    await expect(history.getByRole("status")).toHaveCount(0, { timeout: 20_000 });
    const after = await query(
      `SELECT body FROM patient_mo_history_versions WHERE patient_id = $1 ORDER BY id`,
      [made.patient],
    );
    expect(after.rows.map((r) => r.body)).toEqual([
      "Diabetic since 2012",
      "Diabetic since 2012\nStent in 2025",
    ]);
  });

  test("3. a weight and BP typed in the parameter table become today's vitals", async ({
    page,
  }) => {
    await openStation(page);
    const table = page.locator("#s-rx-parameters");
    await table.getByRole("button", { name: "Edit rows" }).click();
    await table.getByRole("textbox", { name: "Today's Weight" }).fill("72.5");
    await table.getByRole("textbox", { name: "Today's BP" }).fill("134/86");

    await expect
      .poll(
        async () =>
          (
            await query(
              `SELECT weight::float AS weight, bp_sys, bp_dia, source
                 FROM giniflow_vitals WHERE visit_id = $1 ORDER BY recorded_at DESC LIMIT 1`,
              [made.visit],
            )
          ).rows[0] || null,
        { timeout: 25_000 },
      )
      .toEqual({ weight: 72.5, bp_sys: 134, bp_dia: 86, source: "mo_table" });

    await expect
      .poll(
        async () =>
          (
            await query(
              `SELECT COUNT(*)::int AS n FROM vitals
                WHERE patient_id = $1 AND weight = 72.5 AND bp_sys = 134 AND bp_dia = 86`,
              [made.patient],
            )
          ).rows[0].n,
      )
      .toBe(1);

    await page.reload();
    await expect(page.locator(".mo-vitals")).toContainText("72.5");
  });

  test("4. an open medicine row saves on its own and stays open", async ({ page }) => {
    await openStation(page);
    const api = await apiAs("admin");
    const added = await api.post(`/api/giniflow/stations/mo/${made.visit}/prescription/items`, {
      data: {
        medicineName: `G152 Metfor ${tag}`,
        pharmacyMatch: `G152 Metfor ${tag}`,
        dose: "500 mg",
        frequency: "OD",
        changeType: "new",
      },
    });
    expect(added.status(), await added.text()).toBe(200);
    await page.reload();

    const row = page
      .locator(".rx-row, li, tr")
      .filter({ hasText: `G152 Metfor ${tag}` })
      .first();
    await row.getByRole("button", { name: /^(Edit|Adjust)$/ }).click();
    const editor = page.locator(".rx-edit");
    await editor.getByRole("textbox", { name: "Dose" }).fill("1000 mg");

    await expect
      .poll(
        async () =>
          (
            await one(
              `SELECT dose FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name = $2`,
              [made.visit, `G152 Metfor ${tag}`],
            )
          ).dose,
        { timeout: 25_000 },
      )
      .toBe("1000 mg");
    await expect(editor.getByRole("textbox", { name: "Dose" })).toHaveValue("1000 mg");
  });

  test("5. a staff note on an ordered test saves on its own", async ({ page }) => {
    const order = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, sample_status, kind)
       VALUES ($1, 'today', 'pending', 'pending', 'lab') RETURNING id`,
      [made.visit],
    );
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, 'HbA1c', 0)`,
      [order.id],
    );

    await openStation(page);
    await page.getByRole("button", { name: "+ Staff note" }).first().click();
    await page.getByRole("textbox", { name: "Staff note", exact: true }).fill("collect fasting");

    await expect
      .poll(
        async () =>
          (await one(`SELECT internal_note FROM giniflow_lab_orders WHERE id = $1`, [order.id]))
            .internal_note,
        { timeout: 25_000 },
      )
      .toBe("collect fasting");
  });
});
