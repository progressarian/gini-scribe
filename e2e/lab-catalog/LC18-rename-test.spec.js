import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { getPool, one, query } from "../helpers/db.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { LAB_REPORTS, removeLabCatalog, seedLabCatalog } from "../fixtures/labCatalog.mjs";
import { catalogIdsFor, catalogRowsFor } from "../../server/services/giniflow/labCatalog.js";
import { fileOnlyTests } from "../../server/services/giniflow/labResults.js";
import { addCatalogTest, listCatalog } from "../../server/services/giniflow/testCatalog.js";
import { catalogTestsFor } from "../../server/services/billing/testMatch.js";
import { machineRouter } from "../../server/services/labBridge/machines.js";
import { catalogTestIdByName } from "../../server/services/labLabels/reportSampleTypes.js";
import { sweepOutsideStage } from "../../server/services/giniflow/outsideStage.js";
import { getTestPanels } from "../../server/services/giniflow/moStation.js";
import {
  orderTestPricesFor,
  testCategoriesFor,
  testPricesForVisit,
} from "../../server/services/pricing.js";

const [LIPID] = LAB_REPORTS;
const ids = {};

const cleanUp = async () => {
  await query(`DELETE FROM flow_step_catalog WHERE id = 'lc18'`);
  await query(`DELETE FROM giniflow_test_panels WHERE panel_key = 'lc18'`);
  await query(`DELETE FROM giniflow_test_catalog WHERE test_name LIKE 'LC18%'`);
  await removeLabCatalog(query);
};

const addTest = async (name, category = "lab", reportId = null) =>
  (
    await one(
      `INSERT INTO giniflow_test_catalog (test_name, price, category, source, lab_report_id)
       VALUES ($1, 250, $2, 'e2e', $3) RETURNING id`,
      [name, category, reportId],
    )
  ).id;

const read = async (id) =>
  (await (await apiAs("admin")).get(`/api/lab-catalog/tests/${id}`)).json();

const rename = async (id, name, { role = "admin", stamp } = {}) => {
  const response = await (
    await apiAs(role)
  ).put(`/api/lab-catalog/tests/${id}/name`, {
    data: { name, expectedUpdatedAt: stamp ?? (await read(id)).updatedAt },
  });
  return { status: response.status(), body: await response.json().catch(() => null) };
};

test.describe.serial("LC18 renaming a test", () => {
  test.beforeAll(async () => {
    await cleanUp();
    await seedLabCatalog(query);
    ids.lab = await addTest("LC18 Old Sugar", "lab", LIPID.id);
    ids.other = await addTest("LC18 Other");
    ids.machine = await addTest("LC18 Old Scan", "machine");
    await query(
      `INSERT INTO giniflow_test_panels (panel_key, label, icon, test_names, display_order)
       VALUES ('lc18', 'LC18', '', ARRAY['LC18 Old Sugar'], 99)`,
    );
    await query(
      `INSERT INTO flow_step_catalog
       SELECT (jsonb_populate_record(f, '{"id": "lc18", "name": "LC18 machine",
                "order_test_name": "LC18 Old Scan", "bill_names": ["LC18 Old Scan"]}')).*
         FROM flow_step_catalog f WHERE f.id = 'abi'`,
    );
  });
  test.afterAll(cleanUp);

  test("1. a clash, a stale page, a blank name and a role without access are refused", async () => {
    const clash = await rename(ids.lab, "lc18 other");
    expect(clash.status).toBe(409);
    expect(clash.body.error).toBe('A test called "LC18 Other" already exists');
    expect((await rename(ids.lab, "LC18 X", { stamp: "2020-01-01T00:00:00.000Z" })).status).toBe(
      409,
    );
    expect((await rename(ids.lab, " ")).status).toBe(400);
    expect((await rename(ids.lab, "--")).status).toBe(400);
    expect((await rename(ids.lab, "LC18 X", { role: "nurse" })).status).toBe(403);
    expect((await read(ids.lab)).name).toBe("LC18 Old Sugar");
  });

  test("2. on screen: edit the name and see it in the heading and history", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, `/settings/tests/${ids.lab}?tab=fields`, () =>
      page.getByRole("heading", { level: 2, name: "LC18 Old Sugar", exact: true }),
    );
    await page.getByRole("button", { name: "Edit name" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Save name" })).toBeDisabled();
    await dialog.getByLabel("Test name").fill("LC18 Other");
    await dialog.getByRole("button", { name: "Save name" }).click();
    await expect(dialog).toContainText('A test called "LC18 Other" already exists');
    await dialog.getByLabel("Test name").fill("LC18  New Sugar ");
    if (process.env.LC18_SHOT) await page.screenshot({ path: process.env.LC18_SHOT });
    await dialog.getByRole("button", { name: "Save name" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "LC18 New Sugar", exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "History" }).click();
    await expect(page.getByRole("cell", { name: "LC18 Old Sugar → LC18 New Sugar" })).toBeVisible();
  });

  test("3. orders under the old name still find the test everywhere", async () => {
    const db = getPool();
    const names = ["LC18 Old Sugar", "LC18 New Sugar"];
    const fields = await catalogRowsFor(names, {}, db);
    const found = await catalogIdsFor(names, db);
    const billed = await catalogTestsFor(db, names);
    const prices = await orderTestPricesFor(names, null, db);
    const categories = await testCategoriesFor(names, db);
    for (const name of names) {
      expect(fields.get(name)).toHaveLength(LIPID.fields.length);
      expect(found.get(name)).toBe(ids.lab);
      expect(billed.get(name)).toBe(ids.lab);
      expect(prices[name]).toBe(250);
      expect(categories[name]).toBe("lab");
      expect(await catalogTestIdByName(db, name)).toBe(ids.lab);
    }
    expect(await testPricesForVisit(null, ["LC18 Old Sugar"], db)).toEqual({
      "LC18 Old Sugar": 250,
    });
    await query(`UPDATE giniflow_test_catalog SET results_as_file = TRUE WHERE id = $1`, [ids.lab]);
    expect(await fileOnlyTests(names, db)).toEqual(new Set(names));
    await query(`UPDATE giniflow_test_catalog SET results_as_file = FALSE WHERE id = $1`, [
      ids.lab,
    ]);
    await machineRouter({ testNames: names }, db);
    await sweepOutsideStage(db, { dryRun: true });
    expect((await listCatalog(db)).filter((t) => t.id === ids.lab)).toHaveLength(1);
    const { panels } = await getTestPanels(db);
    expect(panels.find((p) => p.key === "lc18").tests).toEqual(["LC18 New Sugar"]);
  });

  test("4. an earlier name cannot be taken by another test or added again", async () => {
    const taken = await rename(ids.other, "LC18 Old Sugar");
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe(
      '"LC18 Old Sugar" is an earlier name of the test "LC18 New Sugar"',
    );
    const added = await addCatalogTest("LC18 Old Sugar", {}, getPool());
    expect(added).toMatchObject({ name: "LC18 New Sugar", created: false });
    expect((await rename(ids.lab, "LC18 Old Sugar")).status).toBe(200);
    expect((await rename(ids.lab, "LC18 New Sugar")).status).toBe(200);
  });

  test("5. a machine test keeps its machine under both names", async () => {
    expect((await rename(ids.machine, "LC18 New Scan")).status).toBe(200);
    const step = await one(
      `SELECT order_test_name, bill_names FROM flow_step_catalog WHERE id = 'lc18'`,
    );
    expect(step.order_test_name).toBe("LC18 New Scan");
    expect(step.bill_names.sort()).toEqual(["LC18 New Scan", "LC18 Old Scan"]);
  });
});
