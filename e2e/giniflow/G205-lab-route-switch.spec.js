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

test.describe("G205 a test moves between in-house and outside, with reports per side", () => {
  test.beforeAll(async () => {
    storage = await startLocalStorage();
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await new Promise((resolve) => storage.close(resolve));
  });

  test("1. one test goes outside: the other stays in the queue and money does not move", async () => {
    const { id, visit } = await newOrder("Mixed");
    const before = await orderRow(id);
    const lines = () =>
      query(`SELECT id, gross::text FROM bill_lines WHERE visit_id = $1 ORDER BY id`, [visit])
        .then((r) => r.rows)
        .catch(() => []);
    const linesBefore = await lines();
    const tests = await testsOf(id);
    await switchTo(id, "outside", [tests[ids.hba1cName].id]);
    const after = await orderRow(id);
    expect(after).toMatchObject({
      is_outsourced: false,
      sample_status: "sample_collected",
      payment_status: before.payment_status,
      total: before.total,
      paid: before.paid,
    });
    expect(await lines()).toEqual(linesBefore);
    const row = await outsideRow(id);
    expect(row).toMatchObject({ status: "collected", partial: true, tests: [ids.hba1cName] });
    const card = await queueOrder("processing", id);
    expect(card.tests.filter((t) => t.outsourced).map((t) => t.name)).toEqual([ids.hba1cName]);
    expect((await results.suggestedRows(id, db)).map((group) => group.test)).toEqual([
      ids.looseName,
    ]);
  });

  test("2. the outside test is marked sent on its own; the bench cannot do it", async () => {
    const { id } = await newOrder("Sent");
    const tests = await testsOf(id);
    await switchTo(id, "outside", [tests[ids.hba1cName].id]);
    expect((await refusal(route.markTestsSentOutside(id, { room: "processing" }, db))).status).toBe(
      403,
    );
    await route.markTestsSentOutside(id, { room: "collection", actorId: USERS.lab.id }, db);
    expect(await outsideRow(id)).toMatchObject({ status: "sent" });
    expect((await outsideRow(id)).sentBy).toBeTruthy();
    expect((await orderRow(id)).sample_status).toBe("sample_collected");
    expect((await refusal(route.markTestsSentOutside(id, {}, db))).status).toBe(409);
  });

  test("3. all tests outside is the outside flow; coming back reopens the order in-house", async () => {
    const { id } = await newOrder("Whole");
    await switchTo(id, "outside");
    expect(await orderRow(id)).toMatchObject({
      is_outsourced: true,
      sample_status: "sample_collected",
    });
    expect(await queueOrder("processing", id)).toBeNull();
    await route.markTestsSentOutside(id, { room: "collection", actorId: USERS.lab.id }, db);
    expect((await orderRow(id)).sample_status).toBe("sent_outside");
    await switchTo(id, "inhouse");
    expect(await orderRow(id)).toMatchObject({
      is_outsourced: false,
      sample_status: "sample_collected",
    });
    expect(await outsideRow(id)).toBeNull();
    expect(await queueOrder("processing", id)).not.toBeNull();
  });

  test("4. switching before collection only changes where it goes", async () => {
    const { id } = await newOrder("Early", { drawn: false });
    await switchTo(id, "outside");
    expect(await orderRow(id)).toMatchObject({ is_outsourced: true, sample_status: "paid" });
    expect(await outsideRow(id)).toBeNull();
    await collect(id);
    expect(await outsideRow(id)).toMatchObject({ status: "collected", partial: false });
  });

  test("5. a wrong or repeated switch is refused", async () => {
    const { id } = await newOrder("Refused");
    expect((await refusal(switchTo(id, "inhouse"))).status).toBe(409);
    expect(
      (await refusal(switchTo(id, "outside", ["00000000-0000-4000-8000-000000000000"]))).status,
    ).toBe(404);
    expect((await orderRow(id)).is_outsourced).toBe(false);
  });

  test("6. each side takes several reports and finishes on its own", async () => {
    const { id } = await newOrder("Files");
    const tests = await testsOf(id);
    await switchTo(id, "outside", [tests[ids.hba1cName].id]);
    await add(id, "outside", "out-1.pdf");
    expect((await orderRow(id)).sample_status).toBe("sample_collected");
    expect(await outsideRow(id)).toMatchObject({ status: "uploaded", reports: 1 });
    await add(id, "outside", "out-2.pdf");
    await add(id, "inhouse", "in-1.pdf");
    expect((await orderRow(id)).sample_status).toBe("uploaded");
    expect(await outsideRow(id)).toMatchObject({ reports: 2 });
    await add(id, "inhouse", "in-2.pdf");
    const sides = await listed(id);
    expect(sides.outside.map((f) => f.fileName)).toEqual(["out-1.pdf", "out-2.pdf"]);
    expect(sides.inhouse.map((f) => f.fileName)).toEqual(["in-1.pdf", "in-2.pdf"]);
    expect(sides.inhouse[0].uploadedBy).toBeTruthy();

    await remove(id, sides.inhouse[0].docId);
    expect(await orderRow(id)).toMatchObject({ sample_status: "uploaded" });
    expect((await orderRow(id)).report_file_url).toContain("in-2.pdf");
    await remove(id, sides.inhouse[1].docId);
    expect(await orderRow(id)).toMatchObject({
      sample_status: "results_ready",
      report_file_url: null,
    });
    await remove(id, sides.outside[0].docId);
    expect(await outsideRow(id)).toMatchObject({ status: "uploaded", reports: 1 });
    await remove(id, sides.outside[1].docId);
    expect(await outsideRow(id)).toMatchObject({ status: "sent", reports: 0 });
    expect((await refusal(remove(id, sides.outside[1].docId))).status).toBe(404);
    const log = await query(
      `SELECT action, reason, actor_id FROM giniflow_lab_route_log
        WHERE ref = $1 AND action = 'report_removed'`,
      [id],
    );
    expect(log.rows).toHaveLength(4);
    expect(log.rows[0]).toMatchObject({ reason: "Wrong file", actor_id: USERS.lab_admin.id });
  });

  test("7. a report survives a switch and keeps its side", async () => {
    const { id } = await newOrder("Kept");
    await switchTo(id, "outside");
    await add(id, "outside", "outside.pdf");
    expect((await orderRow(id)).sample_status).toBe("uploaded");
    await switchTo(id, "inhouse");
    expect(await orderRow(id)).toMatchObject({
      sample_status: "sample_collected",
      is_outsourced: false,
      report_file_url: null,
      results_status: "partial",
    });
    expect((await listed(id)).outside.map((f) => f.fileName)).toEqual(["outside.pdf"]);
    await add(id, "inhouse", "inside.pdf");
    expect(await orderRow(id)).toMatchObject({
      sample_status: "uploaded",
      results_status: "ready",
    });
    expect((await orderRow(id)).report_file_url).toContain("inside.pdf");
    expect((await refusal(add(id, "outside", "late.pdf"))).status).toBe(409);
  });

  test("8. cancelling the last in-house test leaves the order in the outside flow", async () => {
    const { id, visit } = await newOrder("Cancel", { drawn: false });
    const tests = await testsOf(id);
    await switchTo(id, "outside", [tests[ids.hba1cName].id]);
    await cancel.cancelTest(
      {
        visitId: visit,
        target: { orderId: id, testId: tests[ids.looseName].id },
        reason: "patient_declined",
        source: "station",
        actorId: USERS.admin.id,
        actorRole: "admin",
      },
      db,
    );
    expect(Object.keys(await testsOf(id))).toEqual([ids.hba1cName]);
    expect((await orderRow(id)).is_outsourced).toBe(true);
  });

  test("9. a hospital case switches as a whole and keeps its reports", async () => {
    const caseNo = await newCase("Case");
    expect(await outsideRow(caseNo)).toBeNull();
    await switchTo(caseNo, "outside", undefined, "case");
    expect(await outsideRow(caseNo)).toMatchObject({ status: "collected" });
    await add(caseNo, "outside", "case-1.pdf", "case");
    await add(caseNo, "outside", "case-2.pdf", "case");
    const { outside: docs } = await listed(caseNo, "case");
    expect(docs).toHaveLength(2);
    expect(await outsideRow(caseNo)).toMatchObject({ status: "uploaded", reports: 2 });
    await remove(caseNo, docs[1].docId, "case");
    expect(await outsideRow(caseNo)).toMatchObject({ status: "uploaded", reports: 1 });
    await remove(caseNo, docs[0].docId, "case");
    expect(await outsideRow(caseNo)).toMatchObject({ status: "collected", reports: 0 });
    await switchTo(caseNo, "inhouse", undefined, "case");
    expect(await outsideRow(caseNo)).toBeNull();
    await query(`DELETE FROM lab_cases WHERE case_no = $1`, [caseNo]);
  });

  test("10. only admin and lab admin switch, and in-house files need the processing room", async () => {
    const { id } = await newOrder("Roles");
    const tests = await testsOf(id);
    const call = async (role, method, path, data) => {
      const api = await apiAs(role);
      const response = await api[method](`/api/giniflow/stations/lab/${path}`, { data });
      const body = await response.json().catch(() => ({}));
      await api.dispose();
      return { status: response.status(), body };
    };
    const body = {
      kind: "order",
      ref: id,
      side: "outside",
      testIds: [tests[ids.hba1cName].id],
      reason: "Lab is busy",
    };
    expect((await call("lab", "post", "route", body)).status).toBe(403);
    expect((await call("reception", "post", "route", body)).status).toBe(403);
    expect((await call("lab_admin", "post", "route", { ...body, reason: " " })).status).toBe(400);
    expect((await call("lab_admin", "post", "route", { ...body, ref: "nope" })).status).toBe(400);
    expect((await call("lab_admin", "post", "route", body)).status).toBe(200);
    expect((await call("admin", "post", "route", { ...body, side: "inhouse" })).status).toBe(200);
    await switchTo(id, "outside", body.testIds);

    const at = `attachments/order/${id}`;
    const mine = await call("lab", "get", at);
    expect(mine.body.sides.map((s) => [s.side, s.canAdd, s.canDelete])).toEqual([
      ["inhouse", false, false],
      ["outside", true, true],
    ]);
    const file = { base64: PDF, fileName: "x.pdf" };
    expect((await call("lab", "post", at, { ...file, side: "inhouse" })).status).toBe(403);
    expect((await call("reception", "get", at)).status).toBe(403);
    const inside = await add(id, "inhouse", "in.pdf");
    const out = await add(id, "outside", "out.pdf");
    const reason = { reason: "Wrong file" };
    expect((await call("lab", "delete", `${at}/${inside.documentId}`, reason)).status).toBe(403);
    expect((await call("lab", "delete", `${at}/${out.documentId}`, {})).status).toBe(400);
    expect((await call("lab", "delete", `${at}/${out.documentId}`, reason)).status).toBe(200);
  });

  const openOutside = async (page, role, name) => {
    await loginAs(page, role);
    await page.goto("/giniflow/station/lab?view=outside");
    const panel = page.getByRole("region", { name: "Outside reports pending" });
    await panel.getByLabel("Search outside reports").fill(tag);
    return panel.getByRole("listitem").filter({ hasText: `P4 ${name} ${tag}` });
  };

  const fits = async (page) => {
    const box = await page.getByRole("dialog").boundingBox();
    const view = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(view.width);
    expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  };

  test("11. the switch popup warns, needs a reason, and Cancel changes nothing", async ({
    page,
  }) => {
    const { id } = await newOrder("PopSwitch");
    await switchTo(id, "outside");
    const row = await openOutside(page, "lab_admin", "PopSwitch");
    await row.getByRole("button", { name: "Change lab" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`P4 PopSwitch ${tag}`);
    await expect(dialog).toContainText("The bill and price do not change");
    const go = dialog.getByRole("button", { name: "Move to in-house lab" });
    await expect(go).toBeDisabled();
    await dialog.getByLabel("Reason (required)").fill("Machine is free now");
    await expect(go).toBeDisabled();
    await page.screenshot({ path: "e2e/.artifacts/g205-switch-laptop.png" });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect((await orderRow(id)).is_outsourced).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    await row.getByRole("button", { name: "Change lab" }).click();
    await fits(page);
    await dialog.getByText(ids.hba1cName, { exact: true }).click();
    await dialog.getByLabel("Reason (required)").fill("Machine is free now");
    await page.screenshot({ path: "e2e/.artifacts/g205-switch-mobile.png" });
    await go.click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText(ids.looseName);
    await expect(row).not.toContainText(ids.hba1cName);
    expect((await orderRow(id)).is_outsourced).toBe(false);
  });

  test("12. a collection user sees no Change lab, and Mark sent asks first", async ({ page }) => {
    const { id } = await newOrder("PopSend");
    const tests = await testsOf(id);
    await switchTo(id, "outside", [tests[ids.hba1cName].id]);
    const row = await openOutside(page, "lab", "PopSend");
    await expect(row.getByRole("button", { name: "Upload report" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Change lab" })).toHaveCount(0);
    await row.getByRole("button", { name: "Mark sent" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("has left for the outside lab");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(row).toContainText("Collected — not sent");
    await row.getByRole("button", { name: "Mark sent" }).click();
    await dialog.getByRole("button", { name: "Mark sent" }).click();
    await expect(row).toContainText("Sent to outside lab");
    expect((await orderRow(id)).sample_status).toBe("sample_collected");
  });

  test("13. the reports popup shows both sides, previews, confirms uploads and deletes one", async ({
    page,
  }) => {
    const { id } = await newOrder("PopFiles");
    const tests = await testsOf(id);
    await switchTo(id, "outside", [tests[ids.hba1cName].id]);
    await add(id, "outside", "out-a.pdf");
    await add(id, "outside", "out-b.pdf");
    await add(id, "inhouse", "in-a.pdf");
    const row = await openOutside(page, "lab_admin", "PopFiles");
    await row.getByRole("button", { name: "Reports (2)" }).click();
    const dialog = page.getByRole("dialog");
    const outsideSide = dialog.getByRole("region", { name: /^Outside lab/ });
    const inhouseSide = dialog.getByRole("region", { name: /^In-house lab/ });
    await expect(outsideSide.getByRole("listitem")).toHaveCount(2);
    await expect(inhouseSide.getByRole("listitem")).toHaveCount(1);
    await page.screenshot({ path: "e2e/.artifacts/g205-reports-laptop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page);
    await page.screenshot({ path: "e2e/.artifacts/g205-reports-mobile.png" });
    await page.setViewportSize({ width: 1280, height: 720 });

    await outsideSide.getByRole("button", { name: "View out-a.pdf" }).click();
    await expect(page.locator(".pdf-modal-overlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".pdf-modal-overlay")).toHaveCount(0);
    await expect(outsideSide).toBeVisible();

    const pdf = { mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") };
    await dialog.getByLabel("Outside lab report files").setInputFiles([
      { name: "new-1.pdf", ...pdf },
      { name: "new-2.pdf", ...pdf },
    ]);
    await expect(dialog).toContainText("Upload 2 files to Outside lab?");
    await expect(dialog).toContainText("new-1.pdf");
    await dialog.getByRole("button", { name: "Back" }).click();
    await expect(outsideSide.getByRole("listitem")).toHaveCount(2);

    await outsideSide.getByRole("button", { name: "Delete out-a.pdf" }).click();
    await expect(dialog).toContainText("cannot be restored");
    const confirm = dialog.getByRole("button", { name: "Delete report" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel("Reason (required)").fill("Wrong patient");
    await page.screenshot({ path: "e2e/.artifacts/g205-delete-laptop.png" });
    await confirm.click();
    await expect(outsideSide.getByRole("listitem")).toHaveCount(1);
    await expect(outsideSide).toContainText("out-b.pdf");
    expect((await listed(id)).outside.map((f) => f.fileName)).toEqual(["out-b.pdf"]);
  });

  test("14. the order pane has the same Reports and Change lab buttons", async ({ page }) => {
    const { id } = await newOrder("PopPane");
    const tests = await testsOf(id);
    await switchTo(id, "outside", [tests[ids.hba1cName].id]);
    await loginAs(page, "admin");
    await page.goto("/giniflow/station/lab/processing");
    await page.getByText(`P4 PopPane ${tag}`).first().click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane.getByRole("button", { name: "Reports (0)" })).toBeVisible();
    await pane.getByRole("button", { name: "Change lab" }).click();
    const popup = page.getByRole("dialog").filter({ hasText: "Change where the test is done" });
    await expect(popup).toContainText(ids.looseName);
    await popup.getByRole("button", { name: "Cancel" }).click();
    await expect(popup).toHaveCount(0);
    await expect(pane).toBeVisible();
  });

  test("15. a hospital case is switched back in-house from the list", async ({ page }) => {
    const caseNo = await newCase("PopCase");
    await switchTo(caseNo, "outside", undefined, "case");
    const row = await openOutside(page, "admin", "PopCase");
    await row.getByRole("button", { name: "Change lab" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(ids.looseName);
    await dialog.getByLabel("Reason (required)").fill("Machine is free now");
    await dialog.getByRole("button", { name: "Move to in-house lab" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveCount(0);
    expect(await outsideRow(caseNo)).toBeNull();
    await query(`DELETE FROM lab_cases WHERE case_no = $1`, [caseNo]);
  });

  test("16. the record of switches cannot be changed or deleted", async () => {
    const { id } = await newOrder("Log");
    await switchTo(id, "outside");
    for (const sql of [
      `UPDATE giniflow_lab_route_log SET reason = 'x' WHERE ref = $1`,
      `DELETE FROM giniflow_lab_route_log WHERE ref = $1`,
    ]) {
      expect((await refusal(query(sql, [id]))).message).toContain("append-only");
    }
  });
});
