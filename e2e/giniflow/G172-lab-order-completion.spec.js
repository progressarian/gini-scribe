import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs } from "../helpers/auth.mjs";
import { buildCatalogTest, unique } from "../helpers/builders.mjs";
import { USERS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

const mo = await import("../../server/services/giniflow/moStation.js");

const db = getPool();
const MACHINE_TESTS = ["2D Echo", "ABI"];

test.describe.serial("G172 an order closes only when every test on it is done", () => {
  let ids;
  let labTests;
  const added = [];
  const saved = [];

  const order = (visitId, tests) =>
    mo.orderTests(visitId, { urgency: "today", tests, actorId: USERS.admin.id }, db);

  const moveTo = (orderId, status) =>
    query(
      `UPDATE giniflow_lab_orders
          SET payment_status = 'paid', amount_paid = amount_total, sample_status = $2
        WHERE id = $1`,
      [orderId, status],
    );

  const statusOf = async (orderId) =>
    (await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [orderId]))
      .sample_status;

  const save = async (role, orderId, testName) => {
    saved.push(orderId);
    const api = await apiAs(role);
    return api.post(`/api/giniflow/lab/${orderId}/results`, {
      data: { rows: [{ testName, value: "5" }] },
    });
  };

  test.beforeAll(async () => {
    ids = await setUp(newTag());
    labTests = [unique("G172A"), unique("G172B")];
    for (const name of labTests) await buildCatalogTest({ test_name: name, category: "lab" });
    for (const name of MACHINE_TESTS) {
      if (await one(`SELECT 1 FROM giniflow_test_catalog WHERE test_name = $1`, [name])) continue;
      await buildCatalogTest({ test_name: name, category: "machine" });
      added.push(name);
    }
  });

  test.afterAll(async () => {
    await query(
      `DELETE FROM lab_results WHERE lab_order_id IN
         (SELECT o.id FROM giniflow_lab_orders o
            JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
           WHERE t.test_name = ANY($1) OR o.id = ANY($2))`,
      [labTests, saved],
    );
    await tearDown(ids);
    await query(`DELETE FROM giniflow_test_catalog WHERE test_name = ANY($1)`, [
      [...labTests, ...added],
    ]);
  });

  test("1. one saved test leaves the order open and names the test still waiting", async () => {
    const { visit } = await extraVisit(ids, "Partial");
    const { orderId } = await order(visit, labTests);
    await moveTo(orderId, "processing");

    const first = await save("lab_admin", orderId, labTests[0]);
    expect(first.status(), await first.text()).toBe(200);
    expect((await first.json()).waitingFor).toEqual([labTests[1]]);
    expect(await statusOf(orderId)).toBe("processing");

    const second = await save("lab_admin", orderId, labTests[1]);
    expect((await second.json()).waitingFor).toEqual([]);
    expect(await statusOf(orderId)).toBe("uploaded");
  });

  test("2. tests for two machines become one order for each station", async () => {
    const { visit } = await extraVisit(ids, "Machines");
    const { orders } = await order(visit, MACHINE_TESTS);
    expect(orders.map((o) => o.tests).sort()).toEqual([["2D Echo"], ["ABI"]]);

    const idOf = (name) => orders.find((o) => o.tests.includes(name)).orderId;
    for (const { orderId } of orders) await moveTo(orderId, "in_progress");

    const echo = await apiAs("echo_tech");
    expect((await echo.get(`/api/giniflow/lab/${idOf("2D Echo")}/results`)).status()).toBe(200);
    expect((await echo.get(`/api/giniflow/lab/${idOf("ABI")}/results`)).status()).toBe(403);
    expect((await save("echo_tech", idOf("ABI"), "Finding")).status()).toBe(403);
    expect((await save("machine_tech", idOf("ABI"), "Finding")).status()).toBe(200);
    expect((await save("echo_tech", idOf("2D Echo"), "Ejection fraction")).status()).toBe(200);
    expect(await statusOf(idOf("ABI"))).toBe("reported");
    expect(await statusOf(idOf("2D Echo"))).toBe("reported");
  });

  test("3. station staff still cannot read a lab order", async () => {
    const { visit } = await extraVisit(ids, "Lab");
    const { orderId } = await order(visit, [labTests[0]]);
    for (const role of ["echo_tech", "xray_tech"]) {
      const api = await apiAs(role);
      expect((await api.get(`/api/giniflow/lab/${orderId}/results`)).status()).toBe(403);
    }
  });
});
