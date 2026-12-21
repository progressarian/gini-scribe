import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";

const patient = PATIENTS.general;
const ids = { orders: [] };

const call = async (role, method, path, data) => {
  const api = await apiAs(role);
  const response = await api[method](`/api${path}`, data === undefined ? {} : { data });
  return { status: response.status(), body: await response.json().catch(() => null) };
};

const newOrder = async (...tests) => {
  const order = (
    await query(`INSERT INTO giniflow_lab_orders (visit_id) VALUES ($1) RETURNING id`, [ids.visit])
  ).rows[0].id;
  for (const name of tests) {
    await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
      order,
      name,
    ]);
  }
  ids.orders.push(order);
  return order;
};

const prepare = (order) =>
  call("lab", "post", `/giniflow/stations/lab/labels/order/${order}/prepare`);

const tubes = (plan) =>
  Object.fromEntries(plan.samples.map((s) => [s.sampleType.suffix, [...s.tests].sort()]));

const testRow = async (name) =>
  (await call("lab_admin", "get", "/lab-labels/test-sample-types")).body.find(
    (row) => row.name === name,
  );

const cleanUp = async () => {
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM giniflow_test_catalog WHERE test_name LIKE 'LL03%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LL03%'`);
};

test.describe.serial("LL03 sample type per orderable test", () => {
  test.beforeAll(async () => {
    await cleanUp();
    ids.types = Object.fromEntries(
      (await query(`SELECT suffix, id FROM lab_sample_types`)).rows.map((r) => [r.suffix, r.id]),
    );
    const report = (
      await query(`INSERT INTO lab_report_catalog (name) VALUES ('LL03 Lipid') RETURNING id`)
    ).rows[0].id;
    await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [report, ids.types.S]);
    const catalog = await query(
      `INSERT INTO giniflow_test_catalog (test_name, price, lab_report_id) VALUES
         ('LL03 Lipid', 100, $1), ('LL03 Glucose', 50, NULL), ('LL03 Zinc', 70, NULL)
       RETURNING id, test_name`,
      [report],
    );
    ids.tests = Object.fromEntries(catalog.rows.map((r) => [r.test_name, r.id]));
    ids.visit = (
      await query(
        `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, CURRENT_DATE) RETURNING id`,
        [patient.id],
      )
    ).rows[0].id;
  });

  test.afterAll(cleanUp);

  test("1. lab admin sees every lab test A–Z with the sample type its report gives", async () => {
    expect((await call("lab", "get", "/lab-labels/test-sample-types")).status).toBe(403);
    const list = await call("lab_admin", "get", "/lab-labels/test-sample-types");
    expect(list.status).toBe(200);
    const mine = list.body.filter((row) => row.name.startsWith("LL03"));
    expect(mine.map((row) => row.name)).toEqual(["LL03 Glucose", "LL03 Lipid", "LL03 Zinc"]);
    expect(mine[1]).toMatchObject({ sampleTypeIds: [], reportSampleTypeIds: [ids.types.S] });
    expect(mine[0]).toMatchObject({ sampleTypeIds: [], reportSampleTypeIds: [] });
  });

  test("2. a test's own sample type wins over its report's", async () => {
    const lipid = ids.tests["LL03 Lipid"];
    expect(
      (
        await call("lab", "put", `/lab-labels/test-sample-types/${lipid}`, {
          sampleTypeIds: [ids.types.W],
        })
      ).status,
    ).toBe(403);
    const saved = await call("lab_admin", "put", `/lab-labels/test-sample-types/${lipid}`, {
      sampleTypeIds: [ids.types.W],
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ testId: lipid, sampleTypeIds: [ids.types.W] });
    const audit = await query(
      `SELECT after FROM lab_catalog_audit WHERE entity = 'test_sample_type' AND entity_id = $1`,
      [lipid],
    );
    expect(audit.rows.at(-1).after).toMatchObject({ sampleTypeIds: [ids.types.W] });

    const plan = (await prepare(await newOrder("LL03 Lipid", "LL03 Glucose"))).body;
    expect(tubes(plan)).toEqual({ W: ["LL03 Lipid"] });
    expect(plan.unassigned).toEqual(["LL03 Glucose"]);

    await call("lab_admin", "put", `/lab-labels/test-sample-types/${lipid}`, {
      sampleTypeIds: [],
    });
    const back = (await prepare(await newOrder("LL03 Lipid"))).body;
    expect(tubes(back)).toEqual({ S: ["LL03 Lipid"] });
  });

  test("3. choosing a tube at print time can be kept for next time", async () => {
    const order = await newOrder("LL03 Glucose", "LL03 Zinc");
    expect((await prepare(order)).body.unassigned).toEqual(["LL03 Glucose", "LL03 Zinc"]);
    const assign = (body) =>
      call("lab", "post", `/giniflow/stations/lab/labels/order/${order}/assign`, body);

    const kept = await assign({
      testName: "LL03 Glucose",
      sampleTypeId: ids.types.F,
      remember: true,
    });
    expect(kept.status).toBe(200);
    expect(kept.body.remembered).toBe(true);
    const once = await assign({ testName: "LL03 Zinc", sampleTypeId: ids.types.S });
    expect(once.body.remembered).toBe(false);
    expect(tubes(once.body)).toEqual({ F: ["LL03 Glucose"], S: ["LL03 Zinc"] });
    expect(once.body.unassigned).toEqual([]);

    expect((await testRow("LL03 Glucose")).sampleTypeIds).toEqual([ids.types.F]);
    expect((await testRow("LL03 Zinc")).sampleTypeIds).toEqual([]);

    const next = (await prepare(await newOrder("LL03 Glucose", "LL03 Zinc"))).body;
    expect(tubes(next)).toEqual({ F: ["LL03 Glucose"] });
    expect(next.unassigned).toEqual(["LL03 Zinc"]);
  });

  test("4. moving a test to another tube sticks for that order only", async () => {
    const order = await newOrder("LL03 Lipid", "LL03 Glucose");
    expect(tubes((await prepare(order)).body)).toEqual({
      F: ["LL03 Glucose"],
      S: ["LL03 Lipid"],
    });
    const moved = await call("lab", "post", `/giniflow/stations/lab/labels/order/${order}/assign`, {
      testName: "LL03 Lipid",
      sampleTypeId: ids.types.F,
    });
    expect(moved.status).toBe(200);
    expect(tubes(moved.body)).toEqual({ F: ["LL03 Glucose", "LL03 Lipid"] });
    expect(tubes((await prepare(order)).body)).toEqual({ F: ["LL03 Glucose", "LL03 Lipid"] });

    const again = await call("lab", "post", `/giniflow/stations/lab/labels/order/${order}/assign`, {
      testName: "LL03 Lipid",
      sampleTypeId: ids.types.W,
    });
    expect(tubes(again.body)).toEqual({ F: ["LL03 Glucose"], W: ["LL03 Lipid"] });

    const other = (await prepare(await newOrder("LL03 Lipid"))).body;
    expect(tubes(other)).toEqual({ S: ["LL03 Lipid"] });

    const stranger = await call(
      "lab",
      "post",
      `/giniflow/stations/lab/labels/order/${order}/assign`,
      { testName: "LL03 Not On Order", sampleTypeId: ids.types.S },
    );
    expect(stranger.status).toBe(404);
  });

  test("5. Settings → Lab → Tests → sample type lists tests and keeps rows in place", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await page.goto("/settings/lab/test-sample-types");
    await page.getByLabel("Search tests").fill("LL03");
    const matrix = page.getByRole("table", { name: "Sample type for each test" });
    const names = () => matrix.getByRole("rowheader").allTextContents();
    const row = (name) => matrix.getByRole("row").filter({ hasText: name });
    expect(await names()).toEqual(["LL03 Glucose", "LL03 Lipid", "LL03 Zinc"]);
    await expect(row("LL03 Lipid")).toContainText("SerumAutomatic, from its report");
    await expect(row("LL03 Zinc")).toContainText("Not setStaff choose at collection");
    const zincUrine = page.getByRole("checkbox", { name: "LL03 Zinc: Urine" });
    await zincUrine.check();
    await expect(zincUrine).toBeChecked();
    await expect(row("LL03 Zinc")).toContainText("UrineChosen here");
    const overflow = () =>
      matrix.evaluate((el) => el.parentElement.scrollWidth - el.parentElement.clientWidth);
    expect(await overflow()).toBe(0);
    await page.screenshot({ path: "e2e/.artifacts/LL03-tests.png", fullPage: true });
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    expect(await overflow()).toBe(0);
    await page.screenshot({ path: "e2e/.artifacts/LL03-tests-390.png", fullPage: true });
    await page.setViewportSize(size);
    expect(await names()).toEqual(["LL03 Glucose", "LL03 Lipid", "LL03 Zinc"]);
    await expect
      .poll(async () => (await testRow("LL03 Zinc")).sampleTypeIds)
      .toEqual([ids.types.U]);
    await zincUrine.uncheck();
    await expect(zincUrine).not.toBeChecked();
    await expect.poll(async () => (await testRow("LL03 Zinc")).sampleTypeIds).toEqual([]);
  });
});
