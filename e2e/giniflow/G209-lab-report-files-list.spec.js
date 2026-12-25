import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { startLocalStorage } from "../manual/localStorage.mjs";
import { STORAGE_PORT } from "../manual/labState.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
process.env.SUPABASE_URL = `http://127.0.0.1:${STORAGE_PORT}`;
process.env.SUPABASE_SERVICE_KEY = "local-storage-stub";
const mo = await import("../../server/services/giniflow/moStation.js");
const lab = await import("../../server/services/giniflow/labStation.js");
const results = await import("../../server/services/giniflow/labResults.js");
const route = await import("../../server/services/giniflow/labRoute.js");
const files = await import("../../server/services/giniflow/labAttachments.js");
const outside = await import("../../server/services/giniflow/outsidePending.js");
const cancel = await import("../../server/services/giniflow/testCancel.js");

const db = getPool();
const tag = newTag();
const BOTH = { inhouse: true, outside: true };
const PDF = Buffer.from("%PDF-1.4 test").toString("base64");
let ids;
let storage;

const refusal = (promise) => promise.then(() => null).catch((error) => error);

const orderRow = (orderId) =>
  one(
    `SELECT o.sample_status, o.is_outsourced, o.payment_status, o.amount_total::float8 AS total,
            o.amount_paid::float8 AS paid, o.report_file_url, v.results_status
       FROM giniflow_lab_orders o JOIN giniflow_visits v ON v.id = o.visit_id WHERE o.id = $1`,
    [orderId],
  );

const testsOf = async (orderId) =>
  Object.fromEntries(
    (
      await query(
        `SELECT id, test_name, lab_route, outside_sent_at, outside_uploaded_at
           FROM giniflow_lab_order_tests WHERE lab_order_id = $1`,
        [orderId],
      )
    ).rows.map((row) => [row.test_name, row]),
  );

const advance = (orderId, to, room = null) =>
  lab.advanceSample(orderId, { to, actorId: USERS.lab.id, room }, db);

const collect = async (orderId) => {
  await advance(orderId, "drawing", "collection");
  await advance(orderId, "sample_collected", "collection");
};

async function checkedInVisit(name) {
  const { visit } = await extraVisit(ids, name);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role) VALUES ($1, 'checked_in', 'reception')`,
    [visit],
  );
  return visit;
}

async function newOrder(name, { drawn = true } = {}) {
  const visit = await checkedInVisit(name);
  await mo.orderTests(
    visit,
    { urgency: "today", tests: [ids.hba1cName, ids.looseName], actorId: USERS.admin.id },
    db,
  );
  const { id } = await one(
    `SELECT id FROM giniflow_lab_orders WHERE visit_id = $1 AND kind = 'lab'`,
    [visit],
  );
  await query(
    `UPDATE giniflow_lab_orders
        SET payment_status = 'paid', sample_status = 'paid', amount_paid = amount_total
      WHERE id = $1`,
    [id],
  );
  if (drawn) await collect(id);
  return { visit, id };
}

async function newCase(name) {
  const visit = await checkedInVisit(name);
  const caseNo = `G205-${name}-${tag}`;
  await query(
    `INSERT INTO lab_cases (case_no, patient_case_no, case_uid, lab_case_id, case_date,
                            patient_id, test_names, case_status, raw_list_json)
     SELECT $1, $1, $1, 982050, v.visit_date, v.patient_id, $3::text[], 'Registered',
            '{"phlebotomy_status":"Completed"}'::jsonb
       FROM giniflow_visits v WHERE v.id = $2`,
    [caseNo, visit, [ids.looseName]],
  );
  return caseNo;
}

const switchTo = (ref, side, testIds, kind = "order") =>
  route.switchLabRoute(
    { kind, ref, side, testIds, reason: "Lab is busy", actorId: USERS.admin.id },
    db,
  );

const outsideRow = async (ref) => {
  outside.forgetOutsidePending();
  const { rows } = await outside.listOutsidePending({ q: tag }, db);
  return rows.find((row) => row.orderId === ref || row.caseNo === ref) ?? null;
};

const queueOrder = async (room, orderId) => {
  const data = await lab.getLabQueue(ids.day, null, db, { room });
  return (
    Object.values(data)
      .filter(Array.isArray)
      .flat()
      .find((row) => row?.orderId === orderId) ?? null
  );
};

const add = (ref, side, fileName, kind = "order") =>
  files.addAttachment(
    { kind, ref, side, can: BOTH, base64: PDF, fileName, actorId: USERS.lab_admin.id },
    db,
  );

const remove = (ref, docId, kind = "order", can = BOTH) =>
  files.removeAttachment(
    { kind, ref, docId, can, reason: "Wrong file", actorId: USERS.lab_admin.id },
    db,
  );

const listed = async (ref, kind = "order") => {
  const { sides } = await files.listAttachments({ kind, ref, can: BOTH }, db);
  return Object.fromEntries(sides.map((side) => [side.side, side.files]));
};

const linksTo = async (documentId) =>
  (await query(`SELECT token FROM report_share_links WHERE document_id = $1`, [documentId])).rows;

const replace = (ref, docId, fileName, { kind = "order", can = BOTH } = {}) =>
  files.replaceAttachment(
    { kind, ref, docId, can, base64: PDF, fileName, actorId: USERS.lab_admin.id },
    db,
  );

const openPane = async (page, name, role = "lab_admin", label = "Lab order") => {
  await loginAs(page, role);
  await page.goto("/giniflow/station/lab/processing");
  await page.getByText(`P4 ${name} ${tag}`).first().click();
  return page.getByRole("dialog", { name: label });
};

test.describe("G209 every uploaded lab report is listed with its own actions", () => {
  test.beforeAll(async () => {
    storage = await startLocalStorage();
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM report_share_links WHERE token = $1`, [`g209-${tag}`]);
    await tearDown(ids);
    await new Promise((resolve) => storage.close(resolve));
  });

  test("1. replacing one file keeps the other, the order state and the patient's link", async () => {
    const { id, visit } = await newOrder("Swap");
    const first = await add(id, "inhouse", "first.pdf");
    await add(id, "inhouse", "second.pdf");
    const before = await orderRow(id);
    await query(
      `INSERT INTO report_share_links (token, patient_id, document_id, expires_at)
       SELECT $1, patient_id, $2, now() + interval '1 day' FROM giniflow_visits WHERE id = $3`,
      [`g209-${tag}`, first.documentId, visit],
    );
    const { documentId } = await replace(id, first.documentId, "fixed.pdf");
    expect((await listed(id)).inhouse.map((f) => f.fileName).sort()).toEqual([
      "fixed.pdf",
      "second.pdf",
    ]);
    expect(await linksTo(first.documentId)).toHaveLength(0);
    expect(await linksTo(documentId)).toContainEqual({ token: `g209-${tag}` });
    const after = await orderRow(id);
    expect(after.sample_status).toBe(before.sample_status);
    expect(after.report_file_url).toBeTruthy();
  });

  test("2. the only file can be replaced without reopening the order", async () => {
    const { id } = await newOrder("Only");
    const only = await add(id, "inhouse", "only.pdf");
    await replace(id, only.documentId, "better.pdf");
    expect((await listed(id)).inhouse.map((f) => f.fileName)).toEqual(["better.pdf"]);
    expect((await orderRow(id)).sample_status).toBe("uploaded");
  });

  test("3. a refused replacement changes nothing", async () => {
    const { id } = await newOrder("Refuse");
    const { documentId } = await add(id, "inhouse", "keep.pdf");
    const noInhouse = { inhouse: false, outside: true };
    expect((await refusal(replace(id, documentId, "x.pdf", { can: noInhouse }))).status).toBe(403);
    expect((await refusal(replace(id, 1, "x.pdf"))).status).toBe(404);
    const api = await apiAs("reception");
    const url = `/api/giniflow/stations/lab/attachments/order/${id}/${documentId}`;
    expect((await api.put(url, { data: { base64: PDF, fileName: "x.pdf" } })).status()).toBe(403);
    await api.dispose();
    expect((await listed(id)).inhouse.map((f) => f.fileName)).toEqual(["keep.pdf"]);
  });

  test("4. a hospital case file is replaced too", async () => {
    const caseNo = await newCase("CaseSwap");
    const { documentId } = await add(caseNo, "inhouse", "case-a.pdf", "case");
    await add(caseNo, "inhouse", "case-b.pdf", "case");
    await replace(caseNo, documentId, "case-c.pdf", { kind: "case" });
    expect((await listed(caseNo, "case")).inhouse.map((f) => f.fileName).sort()).toEqual([
      "case-b.pdf",
      "case-c.pdf",
    ]);
    await query(`DELETE FROM lab_cases WHERE case_no = $1`, [caseNo]);
  });

  test("5. the order pane lists each file by name with every action", async ({ page }) => {
    const { id } = await newOrder("Pane");
    const long = `${"a-long-report-name-".repeat(6)}end.pdf`;
    await add(id, "inhouse", "blood.pdf");
    await add(id, "inhouse", long);
    await page.route(/attachments\/order\/[^/]+\/\d+$/, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const docId = Number(route.request().url().split("/").pop());
      const { fileName } = route.request().postDataJSON();
      return route.fulfill({ json: await replace(id, docId, fileName) });
    });
    const pane = await openPane(page, "Pane");
    const list = pane.getByRole("list", { name: "Uploaded reports" });
    const rows = list.getByRole("listitem");
    await expect(rows).toHaveCount(2);
    for (const row of await rows.all()) {
      for (const text of ["View", "Copy link", "WhatsApp", "Replace", "Delete"])
        await expect(row.getByText(text, { exact: true })).toBeVisible();
    }
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/files.png` });
    await page.setViewportSize({ width: 360, height: 780 });
    const edges = await list
      .locator("button, strong")
      .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().right));
    for (const right of edges) expect(right).toBeLessThanOrEqual(360);
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/files-phone.png` });
    await page.setViewportSize({ width: 1280, height: 720 });

    await list.getByRole("button", { name: "Replace blood.pdf" }).click();
    await pane.getByLabel("Replacement report file").setInputFiles({
      name: "blood-new.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 new"),
    });
    const confirm = page.getByRole("dialog").filter({ hasText: "Replace this report?" });
    await expect(confirm).toContainText(`P4 Pane ${tag}`);
    await expect(confirm).toContainText("blood-new.pdf");
    await confirm.getByRole("button", { name: "Replace report" }).click();
    await expect(list.getByText("blood-new.pdf")).toBeVisible();
    await expect(list.getByText("blood.pdf", { exact: true })).toHaveCount(0);

    await list.getByRole("button", { name: "Delete blood-new.pdf" }).click();
    const remove = page.getByRole("dialog").filter({ hasText: "Delete this report?" });
    await remove.getByLabel("Reason (required)").fill("Wrong file");
    await remove.getByRole("button", { name: "Delete report" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(long);
  });

  test("6. a hospital case lists its files, and locks them once it is done", async ({ page }) => {
    const caseNo = await newCase("CasePane");
    const mark = (...actions) =>
      query(
        `INSERT INTO giniflow_lab_case_actions (case_no, action, actor_role)
         SELECT $1, unnest($2::text[]), 'lab_admin'`,
        [caseNo, actions],
      );
    await mark("sample_taken", "sample_received");
    await add(caseNo, "inhouse", "case-one.pdf", "case");
    await add(caseNo, "inhouse", "case-two.pdf", "case");
    await query(
      `DELETE FROM giniflow_lab_case_actions WHERE case_no = $1 AND action = 'report_uploaded'`,
      [caseNo],
    );
    const open = () => openPane(page, "CasePane", "lab_admin", "Hospital lab cases");
    const list = (await open()).getByRole("list", { name: "Uploaded reports" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list.getByRole("button", { name: /^Replace / })).toHaveCount(2);
    await expect(list.getByRole("button", { name: /^Delete / })).toHaveCount(2);

    await mark("report_uploaded");
    await open();
    await expect(list.getByRole("button", { name: /^View / })).toHaveCount(2);
    await expect(list.getByRole("button", { name: /^Replace / })).toHaveCount(0);
    await expect(list.getByRole("button", { name: /^Delete / })).toHaveCount(0);
    await query(`DELETE FROM giniflow_lab_case_actions WHERE case_no = $1`, [caseNo]);
    await query(`DELETE FROM lab_cases WHERE case_no = $1`, [caseNo]);
  });
});
