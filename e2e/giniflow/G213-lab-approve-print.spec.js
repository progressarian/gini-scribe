import { test, expect, request } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { pdfText } from "../helpers/pdf.mjs";
import { USERS } from "../fixtures/data.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { generateBridgeKey } = await import("../../server/services/labBridge/keys.js");
const { processIntake } = await import("../../server/services/labBridge/process.js");
process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";
const { issueLabReport } = await import("../../server/services/lab/labReportIssue.js");
const { approveLabResults, verifyAndUpdateReports } =
  await import("../../server/services/giniflow/labApprove.js");
const { typedOrderReport } = await import("../../server/services/giniflow/labTypedReport.js");

const tag = newTag();
const named = (name) => `G213 ${name} ${tag}`;
const LIPID = named("Lipid");
const MIXED = named("Mixed");
const CHEMISTRY = named("c 311");
const IMMUNO = named("e 411");
const PARAMS = {
  chol: { name: named("Chol"), model: "cobas-c311", code: "G213C", report: LIPID },
  trig: { name: named("Trig"), model: "cobas-c311", code: "G213T", report: LIPID },
  sum: { name: named("Sum"), report: LIPID },
  extra: {
    name: named("Extra"),
    model: "cobas-c311",
    code: "G213E",
    report: LIPID,
    optional: true,
  },
  salt: { name: named("Salt"), model: "cobas-c311", code: "G213S", report: MIXED },
  hormone: { name: named("Hormone"), model: "cobas-e411", code: "G213H", report: MIXED },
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
      idempotencyKey: `g213-${Math.random().toString(36).slice(2, 12)}`,
      analyzerId: ids.analyzers[model],
      sample: {
        sampleId: accession,
        qc: false,
        results: Object.entries(values).map(([key, value]) => ({
          code: PARAMS[key].code,
          value: String(value),
          numeric: Number.isFinite(value) ? value : null,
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

const statusOf = async (id) =>
  (await one(`SELECT sample_status FROM giniflow_lab_orders WHERE id = $1`, [id])).sample_status;

const rowOf = (page, order) => page.locator(".lab-pt").filter({ hasText: order.name });

async function openPane(page, order) {
  await loginAs(page, "lab_admin");
  await gotoReady(page, "/giniflow/station/lab/processing", () => rowOf(page, order));
  await page.getByRole("button", { name: order.name, exact: true }).click();
  return page.getByRole("dialog", { name: "Lab order" });
}

const resultsPath = (id) => `/api/giniflow/lab/${id}/results`;

async function call(role, method, path, data) {
  const api = await apiAs(role);
  const response = await api[method](path, data ? { data } : {});
  const type = response.headers()["content-type"] || "";
  const body = type.includes("json") ? await response.json() : await response.body();
  await api.dispose();
  return { status: response.status(), body };
}

const form = async (id, role = "lab_admin") => (await call(role, "get", resultsPath(id))).body;

const rowFor = (key, value) => ({
  testId: String(ids.params[key]),
  testName: PARAMS[key].name,
  value: String(value),
  panelName: PARAMS[key].report,
});

const approveBody = (data, rows, extra = {}) => ({
  rows,
  clearedIds: [],
  machineIds: data.lab.machine.map((result) => result.id),
  draftVersion: data.lab.draftVersion,
  fingerprint: data.report.fingerprint,
  ...extra,
});

const published = async (id) =>
  (
    await query(
      `SELECT test_name, COALESCE(result::float::text, result_text) AS value
         FROM lab_results WHERE lab_order_id = $1 ORDER BY test_name`,
      [id],
    )
  ).rows.map((row) => [row.test_name, row.value]);

const named4 = (values) =>
  Object.entries(values)
    .map(([key, value]) => [PARAMS[key].name, value])
    .sort(([a], [b]) => (a < b ? -1 : 1));

const uploads = [];
const realFetch = globalThis.fetch;
const paperTrail = (id) =>
  one(
    `SELECT (SELECT count(*)::int FROM lab_reports WHERE lab_order_id = $1) AS reports,
            (SELECT count(*)::int FROM documents d JOIN giniflow_visits v ON v.patient_id = d.patient_id
               JOIN giniflow_lab_orders o ON o.visit_id = v.id WHERE o.id = $1) AS documents,
            (SELECT count(*)::int FROM report_share_links l JOIN giniflow_visits v ON v.patient_id = l.patient_id
               JOIN giniflow_lab_orders o ON o.visit_id = v.id WHERE o.id = $1 AND l.purpose = 'print_qr') AS links`,
    [id],
  );

test.describe.serial("G213 lab values stay in the lab until one Approve", () => {
  test.beforeAll(async () => {
    await query(`DELETE FROM app_kv WHERE key = 'lab_machine_order'`);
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
         SELECT id, $2, $3, 'G213' FROM lab_analyzer_models WHERE code = $1`,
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
      ["cobas-c311", CHEMISTRY, "5193"],
      ["cobas-e411", IMMUNO, "5194"],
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
    globalThis.fetch = realFetch;
    await query(`DELETE FROM app_kv WHERE key = 'lab_machine_order'`);
    const { rows: people } = await query(
      `SELECT v.patient_id AS id FROM giniflow_visits v JOIN giniflow_lab_orders o ON o.visit_id = v.id
        WHERE o.id = ANY($1::uuid[])`,
      [ids.orders],
    );
    for (const table of ["report_share_links", "lab_reports", "patient_notifications", "documents"])
      await query(`DELETE FROM ${table} WHERE patient_id = ANY($1::int[])`, [
        people.map((row) => row.id),
      ]);
    const analyzers = Object.values(ids.analyzers);
    await query(`DELETE FROM lab_analyzer_results WHERE analyzer_id = ANY($1::int[])`, [analyzers]);
    await query(`DELETE FROM lab_bridge_intake WHERE analyzer_id = ANY($1::int[])`, [analyzers]);
    await query(`DELETE FROM lab_analyzer_test_map WHERE notes = 'G213'`);
    await query(`DELETE FROM lab_analyzers WHERE id = ANY($1::int[])`, [analyzers]);
    await query(`DELETE FROM lab_bridges WHERE id = $1`, [ids.bridge]);
    await query(`DELETE FROM lab_results WHERE lab_order_id = ANY($1::uuid[])`, [ids.orders]);
    await query(`DELETE FROM lab_report_catalog WHERE name LIKE $1`, [`G213%${tag}`]);
    await query(`DELETE FROM lab_test_catalog WHERE name LIKE $1`, [`G213%${tag}`]);
    await tearDown(floor);
  });

  test("1. the default machine order is D-10, Sysmex, c 311, e 411, and it can be changed", async () => {
    const path = "/api/lab-analyzers/machine-order";
    const codes = (await query(`SELECT id, code FROM lab_analyzer_models WHERE is_active`)).rows;
    const first = await call("admin", "get", path);
    const order = first.body.machines.map((m) => codes.find((c) => c.id === m.modelId).code);
    expect(order.slice(0, 4)).toEqual(["biorad-d10", "sysmex-xn330", "cobas-c311", "cobas-e411"]);
    expect((await call("lab", "get", path)).status).toBe(403);
    const modelIds = first.body.machines.map((m) => m.modelId);
    expect((await call("admin", "put", path, { modelIds: modelIds.slice(1) })).status).toBe(409);
    const turned = [...modelIds].reverse();
    const saved = await call("admin", "put", path, { modelIds: turned });
    expect(saved.body.machines.map((m) => m.modelId)).toEqual(turned);
    const kept = await one(
      `SELECT details FROM audit_log WHERE action = 'update_lab_machine_order' ORDER BY id DESC LIMIT 1`,
    );
    expect(kept.details).toMatchObject({ before: modelIds, after: turned });
    await call("admin", "put", path, { modelIds });
  });

  test("2. saved and machine values are for the lab only", async () => {
    const order = await paidOrder("A1");
    ids.first = order;
    const typed = await call("lab_admin", "post", resultsPath(order.id), {
      rows: [rowFor("salt", 4)],
    });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    await machineSends("cobas-c311", order.accession, { chol: 180, trig: 120 });
    expect(await published(order.id)).toEqual([]);
    expect(await statusOf(order.id)).toBe("processing");
    const lab = await form(order.id);
    expect(lab.results).toEqual([]);
    expect(lab.lab.typed.map((row) => row.testName)).toEqual([PARAMS.salt.name]);
    expect(lab.lab.machine.map((row) => row.text).sort()).toEqual(["120", "180"]);
    expect(lab.lab.machine.map((row) => row.unit)).toEqual(["mg/dL", "mg/dL"]);
    expect(lab.printing.values.all.tests).toEqual([LIPID, MIXED]);
    expect((await call("lab", "post", resultsPath(order.id), { rows: [] })).status).toBe(403);
    for (const role of ["beant", "nurse", "reception"]) {
      const { status, body } = await call(role, "get", resultsPath(order.id));
      if (status === 200) expect(body.lab, role).toBeUndefined();
    }
  });

  test("3. two people saving at once: the second is told, nothing is lost", async () => {
    const stale = await call("lab_admin", "post", resultsPath(ids.first.id), {
      rows: [rowFor("salt", 9)],
    });
    expect(stale.status).toBe(409);
    expect((await form(ids.first.id)).lab.typed[0].value).toBe(4);
  });

  test("4. only the lab admin and admin approve, and only what is on screen", async () => {
    const data = await form(ids.first.id);
    const body = approveBody(data, [rowFor("chol", 180), rowFor("trig", 120), rowFor("salt", 4)]);
    const path = `${resultsPath(ids.first.id)}/approve`;
    for (const role of ["lab", "nurse", "beant", "reception"])
      expect((await call(role, "post", path, body)).status, role).toBe(403);
    const old = { ...body, draftVersion: null };
    expect((await call("lab_admin", "post", path, old)).status).toBe(409);
    const [row] = data.lab.machine;
    await query(`UPDATE lab_analyzer_results SET status = 'superseded' WHERE id = $1`, [row.id]);
    expect((await call("lab_admin", "post", path, body)).status).toBe(409);
    await query(`UPDATE lab_analyzer_results SET status = 'pending' WHERE id = $1`, [row.id]);
    expect(await published(ids.first.id)).toEqual([]);
  });

  test("5. a blocked value stops the approval, an alarm is shown on the form", async () => {
    const data = await form(ids.first.id);
    const path = `${resultsPath(ids.first.id)}/approve`;
    const rows = [rowFor("chol", 180), rowFor("trig", 120), rowFor("salt", 4)];
    const id = data.lab.machine[0].id;
    const { value_text: value } = await one(
      `SELECT value_text FROM lab_analyzer_results WHERE id = $1`,
      [id],
    );
    await query(`UPDATE lab_analyzer_results SET value_text = '' WHERE id = $1`, [id]);
    const blocked = await call("lab_admin", "post", path, approveBody(data, rows));
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toContain(data.lab.machine[0].testName);
    await query(
      `UPDATE lab_analyzer_results SET value_text = $2, alarms = ARRAY['LOW SAMPLE'] WHERE id = $1`,
      [id, value],
    );
    const alarmed = await form(ids.first.id);
    const shown = alarmed.lab.machine.find((result) => result.id === id);
    expect(shown.blocked).toBeNull();
    expect(shown.alarm).toBe("Analyzer alarm LOW SAMPLE — check the value before approving");
    expect(await published(ids.first.id)).toEqual([]);
    await query(`UPDATE lab_analyzer_results SET alarms = '{}' WHERE id = $1`, [id]);
  });

  test("5b. a value typed by hand over an analyzer error is no longer blocked", async () => {
    const data = await form(ids.first.id);
    const path = `${resultsPath(ids.first.id)}/approve`;
    const rows = [rowFor("chol", 180), rowFor("trig", 120), rowFor("salt", 4)];
    const { id } = data.lab.machine[0];
    const { value_text: value } = await one(
      `SELECT value_text FROM lab_analyzer_results WHERE id = $1`,
      [id],
    );
    await query(`UPDATE lab_analyzer_results SET instrument_flag = 'A' WHERE id = $1`, [id]);
    const errored = await call("lab_admin", "post", path, approveBody(data, rows));
    expect(errored.status).toBe(409);
    expect(errored.body.error).toMatch(/reported an error/);
    const retype = (next, was) =>
      call("lab_admin", "post", `/api/lab-analyzer-review/results/${id}/value`, {
        value: next,
        was,
        reason: "Read from the analyzer printout",
      });
    expect((await retype("999", value)).status).toBe(200);
    expect((await retype(value, "999")).status).toBe(200);
    const typed = await form(ids.first.id);
    const shown = typed.lab.machine.find((result) => result.id === id);
    expect(shown.blocked).toBeNull();
    expect(shown.alarm).toMatch(/typed by hand/);
    expect(await published(ids.first.id)).toEqual([]);
    await query(`UPDATE lab_analyzer_results SET instrument_flag = NULL WHERE id = $1`, [id]);
  });

  test("6. one Approve publishes everything and issues the report once", async () => {
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes("/storage/v1/object/")) return realFetch(url, init);
      uploads.push(Buffer.from(init.body));
      return new Response("{}", { status: 200 });
    };
    const data = await form(ids.first.id);
    const done = await approveLabResults(
      { orderId: ids.first.id },
      {
        ...approveBody(data, [
          rowFor("chol", 180),
          rowFor("trig", 120),
          rowFor("sum", 300),
          rowFor("salt", 4),
        ]),
        actorId: USERS.lab_admin.id,
      },
    );
    expect(done).toMatchObject({
      issued: true,
      reportError: null,
      skipped: [],
      fileSaved: false,
      fileError: null,
    });
    expect(await published(ids.first.id)).toEqual(
      named4({ chol: "180", trig: "120", sum: "300", salt: "4" }),
    );
    const after = await form(ids.first.id);
    expect(after.report.status).toBe("verified");
    expect(after.lab).toMatchObject({ machine: [], typed: [], draftVersion: null });
    expect(await paperTrail(ids.first.id)).toMatchObject({ reports: 1, documents: 1, links: 1 });
    expect(await statusOf(ids.first.id)).toBe("processing");
  });

  test("7. printing some tests changes nothing but the paper", async () => {
    const before = await paperTrail(ids.first.id);
    const part = await typedOrderReport(ids.first.id, { tests: [MIXED] });
    const text = await pdfText(part.pdf);
    expect(text).toContain("Selected tests only");
    expect(text).toContain(PARAMS.salt.name);
    expect(text).not.toContain(PARAMS.chol.name);
    expect(text).not.toContain("Not valid until verified");
    await expect(typedOrderReport(ids.first.id, { tests: ["Nothing"] })).rejects.toThrow(
      /Pick at least one/,
    );
    const { printing } = await form(ids.first.id);
    expect(printing.settings).toMatchObject({ letterhead: true, printedBy: false });
    const paper = async (changes, tests = [LIPID, MIXED]) =>
      pdfText(
        (
          await typedOrderReport(ids.first.id, {
            tests,
            settings: { ...printing.settings, ...changes },
            printedBy: "E2E Printer",
          })
        ).pdf,
      );
    const plain = await paper({ fontSize: 10 });
    expect(plain).toContain("GINI ADVANCED CARE HOSPITAL");
    expect(plain).toContain("Page 1 of 1");
    expect(plain).toContain("Scan to see");
    expect(plain).not.toMatch(/Printed by|Final by|Selected tests only/);
    expect(plain.indexOf(PARAMS.chol.name)).toBeLessThan(plain.indexOf(PARAMS.salt.name));
    const custom = await paper(
      {
        letterhead: false,
        pageNumbers: false,
        qr: false,
        finalBy: true,
        printedBy: true,
        sectionLines: true,
      },
      [MIXED, LIPID],
    );
    expect(custom).not.toMatch(/GINI ADVANCED CARE HOSPITAL|Page 1 of|Scan to see/);
    expect(custom).toContain("Printed by: E2E Printer");
    expect(custom).toContain("Final by: E2E Lab Admin");
    expect(custom.indexOf(PARAMS.salt.name)).toBeLessThan(custom.indexOf(PARAMS.chol.name));
    const split = await paper({ newPagePerTest: true });
    expect(split.split("\f").filter((page) => page.trim())).toHaveLength(2);
    const edited = await call("lab_admin", "post", `/api/giniflow/lab/${ids.first.id}/results`, {
      rows: [rowFor("salt", 5)],
      clearedIds: [],
      draftVersion: null,
    });
    expect(edited.status).toBe(200);
    const again = await form(ids.first.id);
    expect(again.report.status).toBe("verified");
    expect(again.printing.values).toEqual({
      all: { tests: [LIPID, MIXED], signed: false, issuable: false },
      approved: { tests: [LIPID, MIXED], signed: true, issuable: true },
      waiting: { tests: [MIXED], signed: false, issuable: false },
    });
    const paperOf = async (values) =>
      pdfText(
        (
          await typedOrderReport(ids.first.id, {
            tests: [LIPID, MIXED],
            values,
            settings: { ...printing.settings, fontSize: 10 },
          })
        ).pdf,
      );
    const approvedOnly = await paperOf("approved");
    expect(approvedOnly).toMatch(new RegExp(`${PARAMS.salt.name}\\s+4\\b`));
    expect(approvedOnly).toContain("Scan to see");
    expect(approvedOnly).not.toMatch(/Not\s+valid/);
    const waitingOnly = await paperOf("waiting");
    expect(waitingOnly).toMatch(new RegExp(`${PARAMS.salt.name}\\s+5\\b`));
    expect(waitingOnly).not.toContain(PARAMS.chol.name);
    expect(waitingOnly).toContain("Selected tests only");
    const fresh = await typedOrderReport(ids.first.id, {
      tests: [MIXED],
      values: "all",
      settings: printing.settings,
    });
    const freshText = await pdfText(fresh.pdf);
    expect(freshText).toMatch(new RegExp(`${PARAMS.salt.name}\\s+5\\b`));
    expect(freshText).toMatch(/Not\s+valid\s+until/);
    expect(freshText).not.toContain("Scan to see");
    await query(`DELETE FROM lab_result_drafts WHERE lab_order_id = $1`, [ids.first.id]);
    expect(await paperTrail(ids.first.id)).toEqual(before);
    expect(uploads).toHaveLength(1);
  });

  test("7b. the report is updated on the same QR while other values still wait", async () => {
    const qr = () =>
      query(
        `SELECT l.token, r.version, r.snapshot::text AS snapshot
           FROM lab_reports r JOIN report_share_links l ON l.document_id = r.document_id
          WHERE r.lab_order_id = $1 AND l.purpose = 'print_qr' AND l.revoked_at IS NULL
          ORDER BY r.version DESC LIMIT 1`,
        [ids.first.id],
      ).then(({ rows }) => rows[0]);
    const before = await qr();
    await call("lab_admin", "post", `/api/giniflow/lab/${ids.first.id}/results`, {
      rows: [rowFor("salt", 5.5)],
      clearedIds: [],
      draftVersion: null,
    });
    await query(`UPDATE lab_results SET result = 181 WHERE lab_order_id = $1 AND test_name = $2`, [
      ids.first.id,
      PARAMS.chol.name,
    ]);
    const changed = await form(ids.first.id);
    expect(changed.report).toMatchObject({ status: "changed", qrActive: true });
    await issueLabReport(
      { orderId: ids.first.id },
      { fingerprint: changed.report.fingerprint, actorId: null },
    );
    const after = await qr();
    expect(after.token).toBe(before.token);
    expect(after.version).toBe(before.version + 1);
    expect(after.snapshot).toContain('"181"');
    expect(after.snapshot).not.toContain('"5.5"');
    const done = await form(ids.first.id);
    expect(done.report.status).toBe("verified");
    expect(done.lab.typed).toHaveLength(1);
    await query(`DELETE FROM lab_result_drafts WHERE lab_order_id = $1`, [ids.first.id]);
  });

  test("7c. print options set in Lab settings are the start of every print", async () => {
    const path = "/api/lab-report-layout/print-defaults";
    const start = (await call("admin", "get", path)).body;
    const wanted = { ...start, fontSize: 11, printedBy: true, sectionLines: true };
    expect((await call("admin", "put", path, wanted)).body).toEqual(wanted);
    expect((await form(ids.first.id)).printing.settings).toEqual(wanted);
    expect((await call("admin", "put", path, { ...wanted, fontSize: 40 })).status).toBe(400);
    expect((await call("nurse", "put", path, wanted)).status).toBe(403);
    await query(`DELETE FROM app_kv WHERE key = 'lab_print_defaults'`);
  });

  test("8. changing the machine order leaves an approved report approved", async () => {
    const path = "/api/lab-analyzers/machine-order";
    const { machines } = (await call("admin", "get", path)).body;
    const modelIds = machines.map((m) => m.modelId);
    const e411 = (await one(`SELECT id FROM lab_analyzer_models WHERE code = 'cobas-e411'`)).id;
    await call("admin", "put", path, { modelIds: [e411, ...modelIds.filter((id) => id !== e411)] });
    const data = await form(ids.first.id);
    expect(data.report.status).toBe("verified");
    expect(data.printing.values.all.tests).toEqual([MIXED, LIPID]);
    expect(data.suggestions.map((group) => group.test)).toEqual([MIXED, LIPID]);
    await call("admin", "put", path, { modelIds });
  });

  test("9. a later value needs a second approval and amends the report", async () => {
    await machineSends("cobas-e411", ids.first.accession, { hormone: 7 });
    const data = await form(ids.first.id);
    expect(data.lab.machine).toHaveLength(1);
    const approvedOnly = await pdfText(
      (await typedOrderReport(ids.first.id, { tests: [MIXED] })).pdf,
    );
    expect(approvedOnly).toContain(PARAMS.salt.name);
    expect(approvedOnly).not.toContain(PARAMS.hormone.name);
    const done = await approveLabResults(
      { orderId: ids.first.id },
      {
        ...approveBody(data, [
          rowFor("chol", 180),
          rowFor("trig", 120),
          rowFor("sum", 300),
          rowFor("salt", 4),
          rowFor("hormone", 7),
        ]),
        actorId: USERS.lab_admin.id,
      },
    );
    expect(done).toMatchObject({ issued: true, fileSaved: true, fileError: null });
    expect((await form(ids.first.id)).report.version).toBe(3);
    expect(await paperTrail(ids.first.id)).toMatchObject({ documents: 2, links: 1 });
    const { rows: copies } = await query(
      `SELECT d.title FROM documents d JOIN giniflow_visits v ON v.patient_id = d.patient_id
         JOIN giniflow_lab_orders o ON o.visit_id = v.id
        WHERE o.id = $1 AND d.source = 'scribe_lab_print'`,
      [ids.first.id],
    );
    expect(copies).toHaveLength(1);
    expect(copies[0].title).toContain(MIXED);
    const copyText = await pdfText(uploads.at(-1));
    expect(copyText).toContain(PARAMS.hormone.name);
    expect(copyText).toContain(PARAMS.chol.name);
    expect(await statusOf(ids.first.id)).toBe("uploaded");
  });

  test("9b. a value verified on the Analyzer screen updates the same QR by itself", async () => {
    const order = await paidOrder("A6");
    const target = { orderId: order.id };
    const qr = () =>
      query(
        `SELECT l.token, r.version, r.snapshot::text AS snapshot
           FROM lab_reports r JOIN report_share_links l ON l.document_id = r.document_id
          WHERE r.lab_order_id = $1 AND l.purpose = 'print_qr' AND l.revoked_at IS NULL
          ORDER BY r.version DESC`,
        [order.id],
      ).then(({ rows }) => rows[0]);
    const verify = async (mayIssue) => {
      const waiting = (await form(order.id)).lab.machine.map((result) => result.id);
      expect(waiting).toHaveLength(1);
      return verifyAndUpdateReports(waiting, USERS.lab_admin.id, { mayIssue });
    };

    await machineSends("cobas-c311", order.accession, { chol: 170 });
    expect(await verify(true)).toMatchObject({ verified: 1 });
    expect(await qr()).toBeUndefined();
    const ready = await form(order.id);
    await issueLabReport(target, { fingerprint: ready.report.fingerprint, actorId: null });
    const first = await qr();

    await machineSends("cobas-c311", order.accession, { salt: 4 });
    await verify(false);
    expect((await form(order.id)).report.status).toBe("changed");
    expect((await qr()).version).toBe(first.version);

    await machineSends("cobas-e411", order.accession, { hormone: 7 });
    expect((await verify(true)).reportError).toBeUndefined();
    const after = await qr();
    expect(after.token).toBe(first.token);
    expect(after.version).toBe(first.version + 1);
    expect(after.snapshot).toContain(PARAMS.salt.name);
    expect(after.snapshot).toContain(PARAMS.hormone.name);
    expect((await form(order.id)).report.status).toBe("verified");

    const upload = globalThis.fetch;
    globalThis.fetch = async (url, init) =>
      String(url).includes("/storage/v1/object/")
        ? new Response("no", { status: 500 })
        : upload(url, init);
    await machineSends("cobas-c311", order.accession, { trig: 95 });
    const failed = await verify(true);
    globalThis.fetch = upload;
    expect(failed.verified).toBe(1);
    expect(failed.reportError).toBeTruthy();
    expect((await qr()).version).toBe(after.version);
  });

  test("9c. a field kept off the report is saved but not printed, on old and new reports", async () => {
    const target = { orderId: ids.first.id };
    const latest = () =>
      one(
        `SELECT version, snapshot::text AS snapshot FROM lab_reports
          WHERE lab_order_id = $1 ORDER BY version DESC LIMIT 1`,
        [ids.first.id],
      );
    const old = await latest();
    expect(old.snapshot).toContain(PARAMS.chol.name);
    await query(`UPDATE lab_test_catalog SET print_on_report = FALSE WHERE id = $1`, [
      ids.params.chol,
    ]);
    try {
      expect((await form(ids.first.id)).report.status).toBe("verified");
      const reprint = await pdfText((await typedOrderReport(ids.first.id)).pdf);
      expect(reprint).not.toContain(PARAMS.chol.name);
      expect(reprint).toContain(PARAMS.sum.name);
      expect(reprint).not.toMatch(/Not\s+valid/);
      const { rowCount } = await query(
        `UPDATE lab_results SET result = 121, result_text = NULL
          WHERE lab_order_id = $1 AND test_name = $2`,
        [ids.first.id, PARAMS.trig.name],
      );
      expect(rowCount).toBe(1);
      const { report } = await form(ids.first.id);
      const sent = uploads.length;
      await issueLabReport(target, {
        fingerprint: report.fingerprint,
        actorId: USERS.lab_admin.id,
      });
      const issued = await latest();
      expect(issued.version).toBe(old.version + 1);
      expect(issued.snapshot).not.toContain(PARAMS.chol.name);
      const stored = await pdfText(uploads[sent]);
      expect(stored).not.toContain(PARAMS.chol.name);
      expect(stored).toContain(PARAMS.sum.name);
      expect((await published(ids.first.id)).map(([name]) => name)).toContain(PARAMS.chol.name);
    } finally {
      await query(`UPDATE lab_test_catalog SET print_on_report = TRUE WHERE id = $1`, [
        ids.params.chol,
      ]);
    }
  });

  test("9d. a result can be left out of one print, and the paper says it is not the full report", async () => {
    const before = await paperTrail(ids.first.id);
    const { printing } = await form(ids.first.id);
    expect(printing.results.approved[LIPID]).toContain(PARAMS.trig.name);
    const leaveOut = [{ test: LIPID, result: PARAMS.trig.name }];
    const print = (body) =>
      typedOrderReport(ids.first.id, {
        tests: [LIPID],
        values: "approved",
        settings: printing.settings,
        ...body,
      });
    const text = await pdfText((await print({ leaveOut })).pdf);
    expect(text).not.toContain(PARAMS.trig.name);
    expect(text).toContain(PARAMS.sum.name);
    expect(text).toContain("This is not the full report");
    expect(await pdfText((await print({})).pdf)).toContain(PARAMS.trig.name);
    const everything = printing.results.approved[LIPID].map((result) => ({ test: LIPID, result }));
    await expect(print({ leaveOut: everything })).rejects.toThrow(/Pick at least one result/);
    expect(await paperTrail(ids.first.id)).toEqual(before);
  });

  test("10. cancelled tests lose their unapproved values", async () => {
    const order = await paidOrder("A2");
    await call("lab_admin", "post", resultsPath(order.id), {
      rows: [rowFor("chol", 5), rowFor("salt", 6)],
    });
    const { keepDraftRows } = await import("../../server/services/giniflow/labDraftStore.js");
    const { getPool } = await import("../helpers/db.mjs");
    await keepDraftRows(getPool(), { orderId: order.id }, async (rows) =>
      rows.filter((row) => row.testName === PARAMS.salt.name),
    );
    expect((await form(order.id)).lab.typed.map((row) => row.testName)).toEqual([PARAMS.salt.name]);
    await keepDraftRows(getPool(), { orderId: order.id }, null);
    expect((await form(order.id)).lab.typed).toEqual([]);
  });

  test("10b. ticked values are approved alone; the rest stay saved in the lab", async () => {
    const order = await paidOrder("A7");
    const target = { orderId: order.id };
    const path = `${resultsPath(order.id)}/approve`;
    await call("lab_admin", "post", resultsPath(order.id), {
      rows: [rowFor("salt", 4), rowFor("hormone", 7)],
    });
    await machineSends("cobas-c311", order.accession, { chol: 180, trig: 120 });
    const rows = [
      rowFor("chol", 180),
      rowFor("trig", 120),
      rowFor("sum", 300),
      rowFor("salt", 4),
      rowFor("hormone", 7),
    ];
    const pick = (...keys) =>
      keys.map((key) => {
        const { testId, testName, panelName } = rowFor(key, "");
        return { testId, testName, panelName };
      });
    const approve = async (keys) => {
      const data = await form(order.id);
      const machineIds = data.lab.machine
        .filter((result) => keys.some((key) => PARAMS[key].name === result.testName))
        .map((result) => result.id);
      return call(
        "lab_admin",
        "post",
        path,
        approveBody(data, rows, { machineIds, only: pick(...keys) }),
      );
    };

    expect((await approve([])).status).toBe(400);
    const early = await approve(["sum", "chol"]);
    expect(early.status).toBe(409);
    expect(early.body.error).toContain(`Approve ${PARAMS.trig.name} too`);
    expect(await published(order.id)).toEqual([]);

    const one = await approve(["salt"]);
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body).toMatchObject({ issued: false, waiting: 4 });
    expect(await published(order.id)).toEqual(named4({ salt: "4" }));
    let left = await form(order.id);
    expect(left.lab.typed.map((row) => row.testName)).toContain(PARAMS.hormone.name);
    expect(left.lab.typed.map((row) => row.testName)).not.toContain(PARAMS.salt.name);
    expect(left.lab.machine).toHaveLength(2);
    expect(await statusOf(order.id)).toBe("processing");
    expect(await paperTrail(order.id)).toMatchObject({ reports: 0, links: 0 });
    expect((await approve(["salt"])).status).toBe(409);

    const panel = await approve(["chol", "trig", "sum"]);
    expect(panel.status, JSON.stringify(panel.body)).toBe(200);
    expect(await published(order.id)).toEqual(
      named4({ chol: "180", trig: "120", sum: "300", salt: "4" }),
    );
    left = await form(order.id);
    expect(left.lab.machine).toEqual([]);
    expect(left.lab.typed.map((row) => row.testName)).toEqual([PARAMS.hormone.name]);
    expect(await statusOf(order.id)).toBe("processing");

    const done = await approveLabResults(target, {
      ...approveBody(left, rows, { only: pick("hormone") }),
      actorId: USERS.lab_admin.id,
    });
    expect(done).toMatchObject({ issued: true, waiting: 0, reportError: null });
    const after = await form(order.id);
    expect(after.report.status).toBe("verified");
    expect(after.lab.typed).toEqual([]);
    expect(await statusOf(order.id)).toBe("uploaded");
  });

  test("10c. on screen: tick one value, or a whole test from its header, and approve it", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const order = await paidOrder("A8");
    await machineSends("cobas-c311", order.accession, { chol: 150, trig: 90 });
    await call("lab_admin", "post", resultsPath(order.id), {
      rows: [rowFor("salt", 4), rowFor("hormone", 9)],
    });
    const pane = await openPane(page, order);
    const tick = (name) => pane.getByRole("checkbox", { name: `Approve ${name}`, exact: true });
    const whole = pane.getByRole("checkbox", { name: `Approve every value of ${LIPID}` });
    const selected = (count) =>
      pane.getByRole("button", { name: `Approve ${count} selected`, exact: true });

    await expect(tick(PARAMS.sum.name)).toBeDisabled();
    await tick(PARAMS.chol.name).check();
    await expect(tick(PARAMS.sum.name)).not.toBeChecked();
    await expect(whole).toHaveJSProperty("indeterminate", true);
    await expect(selected(1)).toBeEnabled();
    await whole.click();
    await expect(whole).toBeChecked();
    await expect(tick(PARAMS.sum.name)).toBeChecked();
    await expect(selected(3)).toBeEnabled();
    await shot(page, "g213-ticks");
    await whole.click();
    await expect(pane.getByRole("button", { name: /selected$/ })).toHaveCount(0);

    await tick(PARAMS.salt.name).check();
    await selected(1).click();
    await expect(tick(PARAMS.salt.name)).toHaveCount(0);
    expect(await published(order.id)).toEqual(named4({ salt: "4" }));
    await expect(pane.getByLabel(`${PARAMS.hormone.name} result`)).toHaveValue("9");
    await expect(pane.getByRole("button", { name: "Approve all 4 values" })).toBeEnabled();

    await whole.click();
    await selected(3).click();
    await expect(whole).toHaveCount(0);
    expect(await published(order.id)).toEqual(
      named4({ chol: "150", trig: "90", sum: "240", salt: "4" }),
    );
    await expect(pane.getByRole("button", { name: "Approve all 1 value" })).toBeEnabled();
    await page.setViewportSize({ width: 390, height: 900 });
    expect(await pane.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
    await shot(page, "g213-ticks-390");
  });

  test("11. the sidebar: machine values in the boxes, every field shown, save, print, approve", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const order = await paidOrder("A3");
    const pane = await openPane(page, order);
    await expect(pane.getByText("Results so far")).toHaveCount(0);
    for (const param of Object.values(PARAMS).filter((item) => !item.optional))
      await expect(pane.getByLabel(`${param.name} result`)).toBeVisible();
    await expect(pane.getByText("+ Add back (1)")).toBeVisible();
    await expect(pane.getByLabel(`${PARAMS.extra.name} result`)).toHaveCount(0);
    await pane.getByRole("button", { name: `Add back a field of ${LIPID}` }).click();
    await page.getByRole("option", { name: PARAMS.extra.name }).click();
    await expect(pane.getByLabel(`${PARAMS.extra.name} result`)).toBeVisible();

    await machineSends("cobas-c311", order.accession, { chol: 150, trig: 90 });
    const chol = pane.getByLabel(`${PARAMS.chol.name} result`);
    await expect(chol).toHaveValue("150", { timeout: 25_000 });
    await chol.fill("155");
    await pane.getByText(`Not approved · ${CHEMISTRY}`).first().click();
    await expect(pane.getByLabel(`${PARAMS.sum.name} result`)).toHaveValue("245");
    await expect(page.getByRole("dialog", { name: /^Edit/ })).toHaveCount(0);
    await chol.fill("150");
    await chol.press("Enter");
    await expect(chol).toHaveValue("150");
    await expect(pane.getByText(`Not approved · ${CHEMISTRY}`).first()).toBeVisible();
    await expect(pane.getByLabel(`${PARAMS.sum.name} result`)).toHaveValue("240");

    await pane.getByLabel(`${PARAMS.hormone.name} result`).fill("9");
    await pane.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".toast.show")).toContainText("not shown to the doctor");
    await expect(pane.getByRole("button", { name: "All values saved" })).toBeDisabled();
    expect(await published(order.id)).toEqual([]);
    await shot(page, "g213-pane-1440");

    await pane.getByRole("button", { name: "Print", exact: true }).click();
    const print = page.getByRole("dialog", { name: "Print report" });
    await expect(print).toContainText(order.name);
    await expect(print).toContainText("Exactly as it prints");
    await expect(print.locator("canvas.pdf-js-page").first()).toBeVisible();
    for (const spot of [
      print.getByRole("heading", { name: "Print report" }),
      print.getByRole("heading", { name: "Preview" }),
      print.getByText("Changes here are for this print only"),
    ]) {
      await spot.click();
      await expect(print).toBeVisible();
      await expect(pane).toBeVisible();
    }
    await expect(print).toContainText("2 of 2 tests selected");
    for (const name of ["Final by", "QR code", "Signature"])
      await expect(print.getByLabel(new RegExp(`^${name} \\(after approval\\)`))).toBeDisabled();
    await expect(print.getByText("Share report")).toHaveCount(0);
    await shot(page, "g213-print");
    const without = page.waitForRequest(
      (req) => req.url().endsWith("/print.pdf") && req.postDataJSON().leaveOut.length === 1,
    );
    await print.getByLabel(PARAMS.chol.name, { exact: true }).uncheck();
    expect((await without).postDataJSON().leaveOut).toEqual([
      { test: LIPID, result: PARAMS.chol.name },
    ]);
    await expect(print).toContainText("Exactly as it prints");
    await shot(page, "g213-print-results");
    await print.getByLabel(PARAMS.chol.name, { exact: true }).check();
    const main = print.getByRole("button", { name: /^Print/ });
    await print.getByRole("button", { name: "Values" }).click();
    await expect(page.getByRole("option", { name: "Approved only", exact: true })).toBeDisabled();
    await page.getByRole("option", { name: "Not approved only" }).click();
    await expect(print).toContainText("Exactly as it prints");
    await print.getByLabel("Select all").uncheck();
    await expect(main).toBeDisabled();
    await print.getByLabel("Select all").check();
    await print.getByRole("button", { name: `Move ${MIXED} up` }).click();
    await print.getByLabel(LIPID).first().uncheck();
    const sent = page.waitForRequest(
      (req) => req.url().endsWith("/print.pdf") && !req.postDataJSON().settings.letterhead,
    );
    await print.getByLabel("Letter head").uncheck();
    expect((await sent).postDataJSON().tests).toEqual([MIXED]);
    await expect(print.getByRole("button", { name: "Print 1 test" })).toBeEnabled();
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const wide = await print.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(wide, `print window ${width}px scrolls sideways`).toBe(false);
      await expect(print.locator("canvas.pdf-js-page").first()).toBeVisible();
      await expect(print.getByText("Rendering PDF…")).toHaveCount(0);
      await shot(page, `g213-print-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press("Escape");
    await expect(print).toHaveCount(0);
    await expect(pane).toBeVisible();

    await expect(pane).toContainText(`No values yet for: ${MIXED} (${PARAMS.salt.name})`);
    const approve = pane.getByRole("button", { name: "Approve all 4 values" });
    await query(`UPDATE lab_analyzer_results SET alarms = '{TEST}' WHERE lab_order_id = $1`, [
      order.id,
    ]);
    await page.reload();
    await page.getByRole("button", { name: order.name, exact: true }).click();
    await expect(pane.getByText(/Analyzer alarm TEST/).first()).toBeVisible();
    await shot(page, "g213-approve");
    await approve.click();
    await expect(pane.getByRole("button", { name: /^(Approve all|Approving)/ })).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(await published(order.id)).toEqual(
      named4({ chol: "150", trig: "90", sum: "240", hormone: "9" }),
    );
    const { rows: alarmed } = await query(
      `SELECT r.status, r.override_reason, r.override_by,
              (SELECT count(*)::int FROM lab_catalog_audit a
                WHERE a.entity = 'analyzer_result' AND a.entity_id = r.id::text
                  AND a.action = 'verify_anyway') AS audited
         FROM lab_analyzer_results r WHERE r.lab_order_id = $1 AND r.alarms <> '{}'`,
      [order.id],
    );
    expect(alarmed.length).toBeGreaterThan(0);
    for (const row of alarmed)
      expect(row).toEqual({
        status: "verified",
        override_reason: "Approved on the results form, no reason written",
        override_by: USERS.lab_admin.id,
        audited: 1,
      });
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const wide = await pane.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(wide, `${width}px scrolls sideways`).toBe(false);
      await shot(page, `g213-pane-${width}`);
    }
  });

  test("11b. an optional field with no machine value waits under Add back and never holds the report", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const order = await paidOrder("OPT");
    await machineSends("cobas-c311", order.accession, {
      chol: 150,
      trig: 90,
      salt: 4,
      extra: "----",
    });
    const pane = await openPane(page, order);
    const extra = pane.getByLabel(`${PARAMS.extra.name} result`);
    const addBack = pane.getByRole("button", { name: `Add back a field of ${LIPID}` });
    await expect(pane.getByLabel(`${PARAMS.chol.name} result`)).toHaveValue("150");
    await expect(extra).toHaveCount(0);
    await expect(addBack).toHaveText("+ Add back (1)");
    await expect(pane.getByText("3 of 3 filled")).toBeVisible();
    await expect(pane.getByText(/Before approving|Will not be approved/)).toHaveCount(0);
    await expect(pane.getByRole("button", { name: /^Approve all/ })).toBeEnabled();
    const paper = await typedOrderReport(order.id, { values: "all" });
    expect(await pdfText(paper.pdf)).not.toContain("----");
    await shot(page, "g213-optional-hidden");

    await addBack.click();
    await page.getByRole("option", { name: PARAMS.extra.name }).click();
    await expect(extra).toHaveValue("----");
    await expect(pane.getByText(/The analyzer gave no value/)).toBeVisible();
    await expect(pane.getByRole("button", { name: /^Approve all/ })).toBeDisabled();
    await pane.getByRole("button", { name: `Remove ${PARAMS.extra.name}` }).click();
    await expect(addBack).toBeVisible();

    await machineSends("cobas-c311", order.accession, { extra: 9 });
    await expect(extra).toHaveValue("9", { timeout: 25_000 });
    await expect(addBack).toHaveCount(0);

    await machineSends("cobas-c311", order.accession, { extra: "----" });
    await expect(extra).toHaveCount(0, { timeout: 25_000 });

    await pane.getByLabel(`${PARAMS.hormone.name} result`).fill("9");
    await pane.getByRole("button", { name: "Save", exact: true }).click();
    await expect(pane.getByRole("button", { name: "All values saved" })).toBeVisible();
    await pane.getByRole("button", { name: /^Approve all/ }).click();
    await expect.poll(() => statusOf(order.id), { timeout: 20_000 }).toBe("uploaded");
    expect((await published(order.id)).map(([name]) => name)).not.toContain(PARAMS.extra.name);
  });

  test("11c. machine values of tests that were not ordered stay off the form, the print and the approval", async () => {
    const order = await paidOrder("Unordered");
    await query(`DELETE FROM giniflow_lab_order_tests WHERE lab_order_id = $1 AND test_name = $2`, [
      order.id,
      MIXED,
    ]);
    await machineSends("cobas-c311", order.accession, { chol: 180, trig: 120, salt: 140 });
    const { rows: stored } = await query(
      `SELECT status FROM lab_analyzer_results WHERE lab_order_id = $1`,
      [order.id],
    );
    expect(stored.map((row) => row.status)).toEqual(["pending", "pending", "pending"]);

    const data = await form(order.id);
    expect(data.lab.machine.map((result) => result.testName).sort()).toEqual(
      [PARAMS.chol.name, PARAMS.trig.name].sort(),
    );
    expect(JSON.stringify(data.printing)).not.toContain(PARAMS.salt.name);

    const done = await call(
      "lab_admin",
      "post",
      `${resultsPath(order.id)}/approve`,
      approveBody(data, [rowFor("chol", 180), rowFor("trig", 120), rowFor("sum", 300)]),
    );
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(await published(order.id)).toEqual(named4({ chol: "180", trig: "120", sum: "300" }));
  });

  test("12. Settings shows the machine order and saves a move", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginAs(page, "admin");
    await gotoReady(
      page,
      "/settings/lab/machine-order",
      () => page.getByRole("heading", { name: "Machine order" }),
      { timeout: 60_000 },
    );
    const rows = page.locator(".sortl__row");
    await expect(rows.nth(0)).toContainText("D-10");
    await rows
      .nth(1)
      .getByRole("button", { name: /Move .* up/ })
      .click();
    await expect(rows.nth(1)).toContainText("D-10");
    await shot(page, "g213-settings");
    await page.getByRole("button", { name: "Save order" }).click();
    await expect(page.getByRole("button", { name: "Save order" })).toBeDisabled();
    await page.reload();
    await expect(rows.nth(1)).toContainText("D-10");
  });

  test("13. Settings keeps the print options", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginAs(page, "admin");
    await gotoReady(
      page,
      "/settings/lab/print-options",
      () => page.getByRole("heading", { name: "Print options" }),
      { timeout: 60_000 },
    );
    await page.getByLabel("Printed by").check();
    await shot(page, "g213-print-options");
    await page.getByRole("button", { name: "Save options" }).click();
    await expect(page.getByRole("button", { name: "Save options" })).toBeDisabled();
    await page.reload();
    await expect(page.getByLabel("Printed by")).toBeChecked();
    await query(`DELETE FROM app_kv WHERE key = 'lab_print_defaults'`);
  });
});
