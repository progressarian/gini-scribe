import { test, expect, request } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { approveOnScreen, approveTyped } from "../helpers/labResults.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { processIntake } = await import("../../server/services/labBridge/process.js");
const { MISSING_RESULTS_SQL } = await import("../../server/services/giniflow/missingResults.js");

const tag = newTag();
const named = (name) => `G179 ${name} ${tag}`;
const LIPID = named("Lipid");
const MIXED = named("Mixed");
const CHEMISTRY = named("c 311");
const IMMUNO = named("e 411");
const PARAMS = {
  chol: { name: named("Chol"), model: "cobas-c311", code: "G179C", report: LIPID },
  trig: { name: named("Trig"), model: "cobas-c311", code: "G179T", report: LIPID },
  sum: { name: named("Sum"), report: LIPID },
  extra: { name: named("Extra"), report: LIPID, optional: true },
  salt: { name: named("Salt"), model: "cobas-c311", code: "G179S", report: MIXED },
  hormone: { name: named("Hormone"), model: "cobas-e411", code: "G179H", report: MIXED },
};
const ids = { params: {}, analyzers: {}, orders: [] };
let floor;

const shot = (page, name) =>
  process.env.E2E_SHOTS && page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` });

async function paidOrder(label, status = "processing") {
  const made = await extraVisit(floor, label, { healthray: false });
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role) VALUES ($1, 'checked_in', 'reception')`,
    [made.visit],
  );
  await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
    made.visit,
  ]);
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total, amount_paid,
                                      sample_status, kind)
     VALUES ($1, 'today', 'paid', 500, 500, 'sample_received', 'lab') RETURNING id`,
    [made.visit],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
     VALUES ($1, $2, 250), ($1, $3, 250)`,
    [id, LIPID, MIXED],
  );
  const lab = await apiAs("lab");
  const plan = await (
    await lab.post(`/api/giniflow/stations/lab/labels/order/${id}/prepare`)
  ).json();
  await lab.dispose();
  await query(`UPDATE giniflow_lab_orders SET sample_status = $2 WHERE id = $1`, [id, status]);
  ids.orders.push(id);
  return { id, name: `P4 ${label} ${tag}`, accession: plan.samples[0].accessionNo };
}

async function machineSends(model, accession, values) {
  const api = await request.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { "x-bridge-key": ids.key },
  });
  const response = await api.post("/api/lab-bridge/results", {
    data: {
      idempotencyKey: `g179-${Math.random().toString(36).slice(2, 12)}`,
      analyzerId: ids.analyzers[model],
      sample: {
        sampleId: accession,
        qc: false,
        results: Object.entries(values).map(([key, value]) => ({
          code: PARAMS[key].code,
          value: String(value),
          numeric: value,
          rerun: false,
          alarms: [],
        })),
      },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  await processIntake((await response.json()).intakeId);
  await api.dispose();
}

async function approve(orderId) {
  const { rows } = await query(
    `SELECT id FROM lab_analyzer_results WHERE lab_order_id = $1 AND status = 'pending'`,
    [orderId],
  );
  const api = await apiAs("lab_admin");
  const response = await api.post("/api/lab-analyzer-review/verify", {
    data: { ids: rows.map((row) => Number(row.id)) },
  });
  expect(response.ok(), await response.text()).toBe(true);
  await api.dispose();
}

const statusOf = async (id) =>
  (await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [id])).sample_status;

const rowOf = (page, order) => page.locator(".lab-pt").filter({ hasText: order.name });

async function openPane(page, order) {
  await loginAs(page, "lab_admin");
  await gotoReady(page, "/giniflow/station/lab/processing", () => rowOf(page, order));
  await page.getByRole("button", { name: order.name, exact: true }).click();
  return page.getByRole("dialog", { name: "Lab order" });
}

test.describe.serial("G179 results show as each machine sends them", () => {
  test.beforeAll(async () => {
    floor = await setUp(tag);
    const serum = (await one(`SELECT id FROM lab_sample_types WHERE suffix = 'S'`)).id;
    const reports = {};
    for (const name of [LIPID, MIXED]) {
      reports[name] = (
        await one(`INSERT INTO lab_report_catalog (name) VALUES ($1) RETURNING id`, [name])
      ).id;
      await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2)`, [reports[name], serum]);
    }
    let sequence = 0;
    for (const [key, param] of Object.entries(PARAMS)) {
      const formula = key === "sum" ? `#${ids.params.chol} + #${ids.params.trig}` : null;
      ids.params[key] = (
        await one(
          `INSERT INTO lab_test_catalog (name, unit, input_type, formula)
           VALUES ($1, 'mg/dL', 'numeric', $2) RETURNING id`,
          [param.name, formula],
        )
      ).id;
      await query(
        `INSERT INTO lab_report_tests (report_id, test_id, sequence, is_required)
         VALUES ($1, $2, $3, $4)`,
        [reports[param.report], ids.params[key], (sequence += 1), !param.optional],
      );
      if (!param.model) continue;
      await query(
        `INSERT INTO lab_analyzer_test_map (model_id, host_code, lab_test_catalog_id, notes)
         SELECT id, $2, $3, 'G179' FROM lab_analyzer_models WHERE code = $1`,
        [param.model, param.code, ids.params[key]],
      );
    }
    const key = generateBridgeKey();
    ids.key = key.key;
    ids.bridge = (
      await one(
        `INSERT INTO lab_bridges (name, api_key_prefix, api_key_hash, last_heartbeat_at)
         VALUES ($1, $2, $3, now()) RETURNING id`,
        [named("PC"), key.prefix, key.hash],
      )
    ).id;
    for (const [model, name, port] of [
      ["cobas-c311", CHEMISTRY, "5191"],
      ["cobas-e411", IMMUNO, "5192"],
    ]) {
      ids.analyzers[model] = (
        await one(
          `INSERT INTO lab_analyzers (bridge_id, model_id, name, transport, port, mode, link_state, last_seen_at)
           SELECT $1, id, $3, 'tcp-server', $4, 'results_only', 'connected', now()
             FROM lab_analyzer_models WHERE code = $2 RETURNING id`,
          [ids.bridge, model, name, port],
        )
      ).id;
    }
  });

  test.afterAll(async () => {
    const analyzers = Object.values(ids.analyzers);
    await query(`DELETE FROM lab_analyzer_results WHERE analyzer_id = ANY($1::int[])`, [analyzers]);
    await query(`DELETE FROM lab_bridge_intake WHERE analyzer_id = ANY($1::int[])`, [analyzers]);
    await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'G179'`);
    await query(`DELETE FROM lab_analyzers WHERE id = ANY($1::int[])`, [analyzers]);
    await query(`DELETE FROM lab_bridges WHERE id = $1`, [ids.bridge]);
    await query(`DELETE FROM lab_results WHERE lab_order_id = ANY($1::uuid[])`, [ids.orders]);
    await query(`DELETE FROM lab_report_catalog WHERE name LIKE $1`, [`G179%${tag}`]);
    await query(`DELETE FROM lab_test_catalog WHERE name LIKE $1`, [`G179%${tag}`]);
    await tearDown(floor);
  });

  test("1. the first machine's values appear by themselves, the rest stay pending", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    const order = await paidOrder("Q1");
    ids.first = order;
    const pane = await openPane(page, order);
    await expect(pane).toContainText("0 of 2 results in");
    await machineSends("cobas-c311", order.accession, { chol: 180, trig: 120, salt: 4 });
    await expect(pane).toContainText("3 to approve", { timeout: 25_000 });
    await expect(pane.getByLabel(`${PARAMS.salt.name} result`)).toHaveValue("4");
    await expect(pane.getByText(`Not approved · ${CHEMISTRY}`)).toHaveCount(3);
    await expect(pane.getByLabel(`${PARAMS.hormone.name} result`)).toHaveValue("");

    await approve(order.id);
    await expect(pane).toContainText("1 of 2 results in · 3 of 4 values", { timeout: 25_000 });
    await expect(pane.getByText(`Not approved · ${CHEMISTRY}`)).toHaveCount(0);
    expect(await statusOf(order.id)).toBe("processing");
    await shot(page, "progress-pane");
    await page.keyboard.press("Escape");
    await expect(rowOf(page, order)).toContainText("1 of 2 results in");
    await expect(rowOf(page, order)).toContainText(`Pending: ${MIXED}`);
    const pill = (name) => rowOf(page, order).locator(".lab-pill").filter({ hasText: name });
    await expect(pill(LIPID)).toContainText("result in");
    await expect(pill(LIPID)).toHaveClass(/b-grn/);
    await expect(pill(MIXED)).toContainText("processing");
    await expect(pill(MIXED)).toHaveClass(/b-pu/);
    await shot(page, "progress-card");
  });

  test("2. the second machine's value completes the order and the calculated value is saved", async () => {
    await machineSends("cobas-e411", ids.first.accession, { hormone: 7 });
    expect(await statusOf(ids.first.id)).toBe("processing");
    await approve(ids.first.id);
    expect(await statusOf(ids.first.id)).toBe("uploaded");
    const sum = await one(
      `SELECT result::float AS result FROM lab_results WHERE lab_order_id = $1 AND test_name = $2`,
      [ids.first.id, PARAMS.sum.name],
    );
    expect(sum.result).toBe(300);
  });

  test("3. a typed value for part of a panel does not complete the order", async () => {
    const order = await paidOrder("Q3");
    ids.typed = order;
    const type = (keys) =>
      approveTyped(
        order.id,
        keys.map((key) => ({
          testId: String(ids.params[key]),
          testName: PARAMS[key].name,
          value: "5",
          panelName: PARAMS[key].report,
        })),
      );
    expect((await type(["chol", "salt", "hormone"])).waitingFor).toEqual([LIPID]);
    expect(await statusOf(order.id)).toBe("processing");
    expect((await type(["trig"])).waitingFor).toEqual([]);
    expect(await statusOf(order.id)).toBe("uploaded");
  });

  test("4. a value that arrives while someone is typing is kept, and so is what they typed", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const order = await paidOrder("Q4");
    const pane = await openPane(page, order);
    const typed = pane.getByLabel(`${PARAMS.hormone.name} result`);
    await typed.fill("9");
    await machineSends("cobas-c311", order.accession, { chol: 150, trig: 90 });
    await approve(order.id);
    await expect(pane.getByLabel(`${PARAMS.chol.name} result`)).toHaveValue("150", {
      timeout: 25_000,
    });
    await expect(typed).toHaveValue("9");
    await expect(pane.getByText(/Saving removes/)).toHaveCount(0);
    await approveOnScreen(page);
    await expect(page.locator(".toast.show")).toContainText(`Still waiting for ${MIXED}`);
    const { rows } = await query(
      `SELECT test_name FROM lab_results WHERE lab_order_id = $1 ORDER BY test_name`,
      [order.id],
    );
    expect(rows.map((row) => row.test_name)).toEqual(
      ["chol", "hormone", "sum", "trig"].map((key) => PARAMS[key].name).sort(),
    );
    ids.partial = order;
  });

  test("4b. an order left in processing with every value approved can be completed", async ({
    page,
  }) => {
    const order = ids.typed;
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'processing' WHERE id = $1`, [
      order.id,
    ]);
    const pane = await openPane(page, order);
    await expect(pane).toContainText("2 of 2 results in");
    await expect(pane.getByRole("button", { name: "Complete without the rest" })).toHaveCount(0);
    await pane.getByRole("button", { name: "Complete order" }).click();
    await expect(page.locator(".toast.show")).toContainText("Order completed");
    expect(await statusOf(order.id)).toBe("uploaded");
    const early = await query(
      `SELECT 1 FROM giniflow_lab_order_events
        WHERE lab_order_id = $1 AND status = 'completed_early'`,
      [order.id],
    );
    expect(early.rowCount).toBe(0);
  });

  test("5. uploading with results pending asks first; completing early is a clear choice", async ({
    page,
  }) => {
    const order = ids.partial;
    const pane = await openPane(page, order);
    await expect(pane.getByRole("button", { name: "Complete without the rest" })).toBeVisible();
    await query(`UPDATE giniflow_lab_orders SET sample_status = 'results_ready' WHERE id = $1`, [
      order.id,
    ]);
    await page.reload();
    await page.getByRole("button", { name: order.name, exact: true }).click();
    await pane.getByLabel("Lab report file").setInputFiles({
      name: "part.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4"),
    });
    const warning = page.getByRole("dialog").filter({ hasText: "Some results are still pending" });
    await expect(warning).toContainText(PARAMS.salt.name);
    await shot(page, "progress-warning");
    await warning.getByRole("button", { name: "Wait for the rest" }).click();
    expect(await statusOf(order.id)).toBe("results_ready");

    await pane.getByRole("button", { name: "Complete without the rest" }).click();
    const confirm = page.getByRole("dialog").filter({ hasText: "Complete with results missing?" });
    await expect(confirm).toContainText(PARAMS.salt.name);
    await confirm.getByRole("button", { name: "Complete without the rest" }).click();
    await expect(page.locator(".toast.show")).toContainText(
      `Completed without ${PARAMS.salt.name}`,
    );
    expect(await statusOf(order.id)).toBe("uploaded");
    const event = await one(
      `SELECT meta FROM giniflow_lab_order_events
        WHERE lab_order_id = $1 AND status = 'completed_early'`,
      [order.id],
    );
    expect(event.meta.missing).toEqual([PARAMS.salt.name]);

    const missing = async () =>
      (
        await one(
          `SELECT ${MISSING_RESULTS_SQL("v", "p")} AS names
             FROM giniflow_lab_orders o
             JOIN giniflow_visits v ON v.id = o.visit_id
             JOIN patients p ON p.id = v.patient_id
            WHERE o.id = $1`,
          [order.id],
        )
      ).names;
    expect(await missing()).toEqual([PARAMS.salt.name]);
    await pane.getByLabel(`${PARAMS.salt.name} result`).fill("5");
    await approveOnScreen(page);
    await expect.poll(missing).toEqual([]);
  });

  test("6. an order with no results cannot be completed early, nor by the collection staff", async () => {
    const order = await paidOrder("Q6");
    const admin = await apiAs("lab_admin");
    expect((await admin.post(`/api/giniflow/lab/${order.id}/complete`)).status()).toBe(409);
    await admin.dispose();
    const lab = await apiAs("lab");
    expect((await lab.post(`/api/giniflow/lab/${order.id}/complete`)).status()).toBe(403);
    await lab.dispose();
  });

  test("7. a hospital case shows the same progress and completes on the last value", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const made = await extraVisit(floor, "Q7", { healthray: false });
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role) VALUES ($1, 'checked_in', 'reception')`,
      [made.visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    const caseNo = `179${tag}`;
    await query(
      `INSERT INTO lab_cases (case_no, patient_case_no, case_uid, lab_case_id, patient_id,
                              appointment_id, test_names, case_date, case_status, raw_list_json)
       VALUES ($1, 'G' || $1, $1, 179001, $2, $3, $4, $5::date, 'Registered', '{}'::jsonb)`,
      [caseNo, made.patient, made.appointment, [LIPID, MIXED], floor.day],
    );
    try {
      await query(
        `INSERT INTO giniflow_lab_case_actions (case_no, action, actor_role)
         VALUES ($1, 'sample_taken', 'lab'), ($1, 'sample_received', 'lab_admin'), ($1, 'processing', 'lab_admin')`,
        [caseNo],
      );
      const lab = await apiAs("lab");
      const plan = await (
        await lab.post(`/api/giniflow/stations/lab/labels/case/${caseNo}/prepare`)
      ).json();
      await lab.dispose();
      const approveCase = async () => {
        const { rows } = await query(
          `SELECT id FROM lab_analyzer_results WHERE lab_case_no = $1 AND status = 'pending'`,
          [`G${caseNo}`],
        );
        const api = await apiAs("lab_admin");
        const response = await api.post("/api/lab-analyzer-review/verify", {
          data: { ids: rows.map((row) => Number(row.id)) },
        });
        expect(response.ok(), await response.text()).toBe(true);
        await api.dispose();
      };
      const doneAction = () =>
        query(
          `SELECT 1 FROM giniflow_lab_case_actions WHERE case_no = $1 AND action = 'results_ready'`,
          [caseNo],
        );
      const accession = plan.samples[0].accessionNo;
      await machineSends("cobas-c311", accession, { chol: 180, trig: 120, salt: 4 });
      await approveCase();
      expect((await doneAction()).rows).toHaveLength(0);
      await loginAs(page, "lab_admin");
      const row = page.locator(".lab-pt").filter({ hasText: `P4 Q7 ${tag}` });
      await gotoReady(page, "/giniflow/station/lab/processing", () => row);
      await expect(row).toContainText("1 of 2 results in");
      await machineSends("cobas-e411", accession, { hormone: 7 });
      await expect(row).toContainText("1 to approve", { timeout: 25_000 });
      await approveCase();
      expect((await doneAction()).rows).toHaveLength(1);
    } finally {
      await query(`DELETE FROM lab_analyzer_results WHERE lab_case_no = $1`, [`G${caseNo}`]);
      await query(`DELETE FROM giniflow_lab_samples WHERE case_no = $1`, [`G${caseNo}`]);
      await query(`DELETE FROM lab_results WHERE lab_case_no = $1`, [caseNo]);
      await query(`DELETE FROM giniflow_lab_case_actions WHERE case_no = $1`, [caseNo]);
      await query(`DELETE FROM lab_cases WHERE case_no = $1`, [caseNo]);
    }
  });
});
