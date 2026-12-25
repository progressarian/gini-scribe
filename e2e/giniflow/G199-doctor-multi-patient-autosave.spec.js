import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const PATIENTS = ["TabOne", "TabTwo", "Pipe"];
const made = {};
let ids;

const url = (label) => `/giniflow/station/doctor/${made[label].visit}`;
const medicine = (label) => `G199 ${label} ${tag}`;

const statusOf = async (label) =>
  (await one(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [made[label].visit]))
    .current_status;

const diagnosesOf = async (label) =>
  (
    await query(
      `SELECT body FROM patient_diagnosis_text_versions WHERE patient_id = $1 ORDER BY id DESC LIMIT 1`,
      [made[label].patient],
    )
  ).rows[0]?.body ?? null;

const doseOf = async (label) =>
  (
    await one(`SELECT dose FROM giniflow_rx_items WHERE visit_id = $1 AND medicine_name = $2`, [
      made[label].visit,
      medicine(label),
    ])
  ).dose;

const weightOf = async (label) => {
  const api = await apiAs("rahul");
  try {
    const table = await (
      await api.get(`/api/giniflow/stations/doctor/${made[label].visit}/rx-parameters`)
    ).json();
    return table.rows.find((r) => r.key === "weight")?.values.at(-1) ?? null;
  } finally {
    await api.dispose();
  }
};

const parts = (page) => ({
  diagnoses: page.getByRole("textbox", { name: "Diagnoses", exact: true }),
  weight: page.locator("#s-rx-parameters").getByRole("textbox", { name: "Today's Weight" }),
  dose: page.locator(".rx-edit").getByRole("textbox", { name: "Dose" }),
  badge: page.locator(".consult-room .station-bar-tools .badge").first(),
  save: page.getByRole("button", { name: "Save", exact: true }).first(),
});

const openConsult = async (page, label) => {
  await gotoReady(page, url(label), () => parts(page).weight);
  await expect(parts(page).diagnoses).toBeEditable();
};

const openMedicine = async (page, label) =>
  page
    .locator(".rx-row, li, tr")
    .filter({ hasText: medicine(label) })
    .first()
    .getByRole("button", { name: /^(Edit|Adjust)$/ })
    .click();

const fillAll = async (page, label, { diagnoses, weight, dose }) => {
  await openMedicine(page, label);
  await parts(page).diagnoses.fill(diagnoses);
  await parts(page).weight.fill(weight);
  await parts(page).dose.fill(dose);
  await expect(parts(page).badge).toHaveText("Unsaved changes");
};

test.describe.serial("G199 the consultant works on several patients at once", () => {
  test.setTimeout(90_000);

  test.beforeAll(async () => {
    ids = await setUp(tag);
    for (const label of PATIENTS) {
      const status = label === "Pipe" ? "sd_pending" : "ready_for_doctor";
      made[label] = await extraVisit(ids, label, {
        healthray: false,
        doctorId: CONSULTANTS.rahul.id,
      });
      await query(
        `UPDATE giniflow_visits SET current_status = $2, results_status = 'ready' WHERE id = $1`,
        [made[label].visit, status],
      );
      await query(
        `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
         VALUES ($1, 'checked_in', 'reception', NOW() - interval '60 minutes'),
                ($1, $2, 'reception', NOW() - interval '20 minutes')`,
        [made[label].visit, status],
      );
    }
  });

  test.afterAll(async () => {
    for (const m of Object.values(made)) {
      for (const table of [
        "rx_parameter_overrides",
        "vitals",
        "diagnosis_removal_history",
        "diagnoses",
      ])
        await query(`DELETE FROM ${table} WHERE patient_id = $1`, [m.patient]);
    }
    await tearDown(ids);
  });

  test("1. two ready patients opened in two tabs are both in the room", async ({
    page,
    context,
  }) => {
    await loginAs(page, "rahul");
    const second = await context.newPage();
    await loginAs(second, "rahul");
    await openConsult(page, "TabOne");
    await expect.poll(() => statusOf("TabOne")).toBe("with_doctor");
    await openConsult(second, "TabTwo");
    await expect.poll(() => statusOf("TabTwo")).toBe("with_doctor");
    expect(await statusOf("TabOne")).toBe("with_doctor");
    await expect(second.locator(".toast")).toHaveCount(0);

    await parts(page).diagnoses.fill("Type 2 diabetes");
    await parts(second).diagnoses.fill("Hypothyroidism");
    await parts(page).save.click();
    await parts(second).save.click();
    await expect.poll(() => diagnosesOf("TabOne")).toBe("Type 2 diabetes");
    await expect.poll(() => diagnosesOf("TabTwo")).toBe("Hypothyroidism");
  });

  test("2. a pipeline patient is only viewed, and another consultant is refused", async ({
    page,
  }) => {
    await loginAs(page, "rahul");
    await openConsult(page, "Pipe");
    await page.waitForTimeout(1500);
    expect(await statusOf("Pipe")).toBe("sd_pending");

    const other = await apiAs("beant");
    const refused = await other.post(`/api/giniflow/stations/doctor/${made.TabOne.visit}/start`);
    expect(refused.status()).toBe(403);
    await other.dispose();
  });

  test("3. diagnoses, the table and an open medicine save by themselves", async ({ page }) => {
    const api = await apiAs("rahul");
    for (const label of ["TabOne", "TabTwo"]) {
      const added = await api.post(
        `/api/giniflow/stations/doctor/${made[label].visit}/prescription/items`,
        {
          data: {
            medicineName: medicine(label),
            pharmacyMatch: medicine(label),
            dose: "500 mg",
            frequency: "OD",
            changeType: "new",
          },
        },
      );
      expect(added.status(), await added.text()).toBe(200);
    }
    await api.dispose();

    await loginAs(page, "rahul");
    await openConsult(page, "TabOne");
    const started = Date.now();
    await fillAll(page, "TabOne", {
      diagnoses: "Type 2 diabetes\nHypertension",
      weight: "81.5",
      dose: "850 mg",
    });
    await page.waitForResponse(
      (r) => r.url().endsWith("/diagnosis-text") && r.request().method() === "PUT" && r.ok(),
      { timeout: 25_000 },
    );
    expect(Date.now() - started).toBeGreaterThan(13_000);
    await expect.poll(() => doseOf("TabOne"), { timeout: 20_000 }).toBe("850 mg");
    await expect.poll(() => weightOf("TabOne")).toBe("81.5");
    expect(await diagnosesOf("TabOne")).toBe("Type 2 diabetes\nHypertension");
    await expect(parts(page).badge).toHaveText(/^Draft · saved /);
    await expect(parts(page).dose).toHaveValue("850 mg");

    await page.reload();
    await expect(parts(page).diagnoses).toHaveValue("Type 2 diabetes\nHypertension");
    await expect(parts(page).weight).toHaveValue("81.5");
  });

  test("4. Save writes all three straight away", async ({ page }) => {
    await loginAs(page, "rahul");
    await openConsult(page, "TabTwo");
    await fillAll(page, "TabTwo", { diagnoses: "Goitre", weight: "64", dose: "250 mg" });
    await parts(page).save.click();
    await expect(page.locator(".consult-room .toast")).toHaveText("All changes saved", {
      timeout: 8_000,
    });
    expect(await diagnosesOf("TabTwo")).toBe("Goitre");
    expect(await doseOf("TabTwo")).toBe("250 mg");
    expect(await weightOf("TabTwo")).toBe("64");
  });

  test("5. text typed while a save is running is kept, and a failed save says so", async ({
    page,
  }) => {
    await loginAs(page, "rahul");
    await openConsult(page, "TabTwo");
    const { diagnoses, weight, save } = parts(page);
    const slow = async (route) => {
      if (route.request().method() === "PUT") await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    };
    await page.route("**/diagnosis-text", slow);
    await page.route("**/rx-parameters", slow);
    await diagnoses.fill("Goitre\nAnaemia");
    await weight.fill("65");
    await save.click();
    await diagnoses.fill("Goitre\nAnaemia\nVitamin D deficiency");
    await weight.fill("66");
    await expect.poll(() => diagnosesOf("TabTwo")).toBe("Goitre\nAnaemia");
    await expect(page.locator(".consult-room .toast")).toBeVisible();
    await expect(diagnoses).toHaveValue("Goitre\nAnaemia\nVitamin D deficiency");
    await expect(weight).toHaveValue("66");
    await page.unrouteAll({ behavior: "wait" });
    await save.click();
    await expect.poll(() => diagnosesOf("TabTwo")).toBe("Goitre\nAnaemia\nVitamin D deficiency");
    await expect.poll(() => weightOf("TabTwo")).toBe("66");

    await page.route("**/rx-parameters", (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({ status: 500, json: {} })
        : route.continue(),
    );
    await weight.fill("67");
    await save.click();
    await expect(page.locator(".consult-room .toast")).toContainText("Not everything was saved");
    await expect(weight).toHaveValue("67");
  });
});
