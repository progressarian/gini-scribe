import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { getPool, one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import {
  LAB_FIELDS,
  LAB_REPORTS,
  removeLabCatalog,
  seedLabCatalog,
} from "../fixtures/labCatalog.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { catalogRowsFor } = await import("../../server/services/giniflow/labCatalog.js");
const { readTest } = await import("../../server/services/labCatalog/read.js");

const RFT = LAB_REPORTS[2];
const HEADING = 990701;
const GFR = 990702;
const NAME = "LC20 GFR";
const ids = {};

const removeGroup = () =>
  query(`DELETE FROM lab_test_catalog WHERE id = ANY($1::bigint[])`, [[GFR, HEADING]]);

const requiredOnBench = async (db = getPool()) =>
  (await catalogRowsFor(["RFT"], {}, db)).get("RFT").find((p) => p.testName === NAME).required;

const requiredInSettings = async (db = getPool()) =>
  (await readTest(ids.catalog, db)).report.fields.find((f) => f.name === NAME).required;

const newOrder = async () => {
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total, amount_paid,
                                      sample_status, kind)
     VALUES ($1, 'today', 'paid', 300, 300, 'processing', 'lab') RETURNING id`,
    [ids.visit],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price, status)
     VALUES ($1, 'RFT', 300, 'processing')`,
    [order.id],
  );
  return order.id;
};

const approveWithoutGfr = async (order) => {
  const api = await apiAs("admin");
  const path = `/api/giniflow/lab/${order}/results`;
  const form = await (await api.get(path)).json();
  const value = (field, text) => ({
    testId: String(field.id),
    testName: field.name,
    unit: field.unit,
    panelName: "RFT",
    value: text,
  });
  const response = await api.post(`${path}/approve`, {
    data: {
      rows: [value(LAB_FIELDS.bun, "12"), value(LAB_FIELDS.creatinine, "1.0")],
      fingerprint: form.report?.fingerprint ?? null,
      draftVersion: form.lab?.draftVersion ?? null,
    },
  });
  expect(response.status(), await response.text()).toBe(200);
  await api.dispose();
  return (await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [order]))
    .sample_status;
};

test.describe.serial("LC20 a field inside a heading can be made not required", () => {
  test.beforeAll(async () => {
    await removeGroup();
    await seedLabCatalog(query);
    await query(
      `INSERT INTO lab_test_catalog (id, parent_test_id, sequence, name, unit, input_type, source)
       VALUES ($1, NULL, NULL, 'LC20 Heading', NULL, 'group', 'manual'),
              ($2, $1, 1, $3, 'mL/min/1.73m', 'numeric', 'manual')`,
      [HEADING, GFR, NAME],
    );
    await query(
      `INSERT INTO lab_report_tests (report_id, test_id, sequence, is_required)
       VALUES ($1, $2, 50, FALSE)`,
      [RFT.id, HEADING],
    );
    ids.catalog = (await one(`SELECT id FROM giniflow_test_catalog WHERE test_name = 'RFT'`)).id;
    ids.visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in') RETURNING id`,
        [PATIENTS.general.id],
      )
    ).id;
  });

  test.afterAll(async () => {
    await query(
      `DELETE FROM lab_results WHERE lab_order_id IN
         (SELECT id FROM giniflow_lab_orders WHERE visit_id = $1)`,
      [ids.visit],
    );
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
    await removeGroup();
    await removeLabCatalog(query);
  });

  test("1. it starts required, so the report waits for it", async () => {
    expect(await requiredInSettings()).toBe(true);
    expect(await requiredOnBench()).toBe(true);
    expect(await approveWithoutGfr(await newOrder())).toBe("processing");
  });

  test("2. admin unticks Required in Settings and it is kept in the history", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto(`/settings/tests/${ids.catalog}`);
    const row = page.getByRole("row", { name: new RegExp(NAME) });
    await expect(row.locator('[data-label="Required"]')).toHaveText("Yes");
    await page.getByRole("button", { name: `Edit ${NAME}`, exact: true }).click();
    const tick = page.getByRole("checkbox", { name: /^Required/ });
    await expect(tick).toBeChecked();
    await tick.uncheck();
    await page.getByRole("button", { name: "Save field" }).click();
    await expect(row.locator('[data-label="Required"]')).toHaveText("No");
    expect(await requiredOnBench()).toBe(false);
    const api = await apiAs("admin");
    const history = await (await api.get(`/api/lab-catalog/tests/${ids.catalog}/history`)).json();
    expect(history.find((h) => h.action === "required")).toMatchObject({
      before: { is_required: true },
      after: { is_required: false },
    });
    await api.dispose();
  });

  test("3. the same report now completes without it", async () => {
    expect(await approveWithoutGfr(await newOrder())).not.toBe("processing");
  });

  test("4. before the column exists, fields inside a heading stay required", async () => {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      await client.query(`ALTER TABLE lab_test_catalog DROP COLUMN is_required`);
      expect(await requiredOnBench(client)).toBe(true);
      expect(await requiredInSettings(client)).toBeNull();
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
