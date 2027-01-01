import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { getLabQueue } = await import("../../server/services/giniflow/labStation.js");
const { listOutsidePending, forgetOutsidePending } =
  await import("../../server/services/giniflow/outsidePending.js");
const { cancelTest } = await import("../../server/services/giniflow/testCancel.js");
const { listCancelled } = await import("../../server/services/giniflow/testRestore.js");
const { orderReportData } = await import("../../server/services/lab/labReportData.js");

const tag = newTag();
const DOCTOR = /^dr\.?\s/i.test(CONSULTANTS.beant.name)
  ? CONSULTANTS.beant.name
  : `Dr. ${CONSULTANTS.beant.name}`;
const made = {};
let ids;

async function order(label, { doctor = CONSULTANTS.beant.id, outside = false, status }) {
  const { visit } = await extraVisit(ids, label, { healthray: false });
  await query(
    `UPDATE giniflow_visits SET current_status = 'vitals_done', assigned_doctor_id = $2,
                                assigned_sd_id = NULL WHERE id = $1`,
    [visit, doctor],
  );
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
     VALUES ($1, 'checked_in', 'reception')`,
    [visit],
  );
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, ordered_by, urgency, payment_status, amount_total,
                                      amount_paid, sample_status, kind, is_outsourced)
     VALUES ($1, $2, 'today', 'paid', 100, 100, $3, 'lab', $4) RETURNING id`,
    [visit, USERS.reception.id, status, outside],
  );
  const { id: testId } = await one(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
     VALUES ($1, 'HbA1c', 100) RETURNING id`,
    [id],
  );
  made[label] = { visit, id, testId };
}

const inQueue = (queue, id) => queue.unified.find((row) => row.orderId === id);

test.describe.serial("G237 lab lists name the referring doctor", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await order("Refproc", { status: "processing" });
    await order("Refnone", { status: "processing", doctor: null });
    await order("Refout", { status: "sample_collected", outside: true });
    await order("Refcancel", { status: "paid" });
    forgetOutsidePending();
  });

  test.afterAll(async () => {
    forgetOutsidePending();
    await tearDown(ids);
  });

  test("1. the queue names the same doctor as the printed report", async () => {
    const queue = await getLabQueue(ids.day, null);
    expect(inQueue(queue, made.Refproc.id).referredBy).toBe(DOCTOR);
    const report = await orderReportData(made.Refproc.id);
    expect(report.patient.referrer).toBe(DOCTOR.toUpperCase());
  });

  test("2. reception placing the order is never shown as the referring doctor", async () => {
    const row = inQueue(await getLabQueue(ids.day, null), made.Refnone.id);
    expect(row.orderedBy).toBeTruthy();
    expect(row.referredBy).toBeNull();
  });

  test("3. outside lab and cancelled lists carry the doctor", async () => {
    const outside = await listOutsidePending({ q: tag });
    expect(outside.rows.find((row) => row.orderId === made.Refout.id).referredBy).toBe(DOCTOR);
    await cancelTest({
      target: { orderId: made.Refcancel.id, testId: made.Refcancel.testId },
      visitId: made.Refcancel.visit,
      reason: "patient_declined",
      source: "station",
      actorId: USERS.admin.id,
      actorRole: "admin",
    });
    const cancelled = await listCancelled("lab");
    expect(cancelled.find((row) => row.orderId === made.Refcancel.id).referredBy).toBe(DOCTOR);
  });

  test("4. the card and the open order show it", async ({ page }) => {
    await loginAs(page, "lab_admin");
    const card = page.locator(".lab-pt").filter({ hasText: `Refproc ${tag}` });
    await gotoReady(page, "/giniflow/station/lab/processing", () => card);
    await expect(card.locator(".pc-meta")).toContainText(`Ref by ${DOCTOR} · Ordered by`);
    if (process.env.E2E_SHOTS) await card.screenshot({ path: `${process.env.E2E_SHOTS}/card.png` });
    await card.getByRole("button", { name: new RegExp(`Refproc ${tag}`) }).click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane.locator(".dp-meta")).toContainText(`Ref by ${DOCTOR}`);
    if (process.env.E2E_SHOTS)
      await pane.locator(".dp-head").screenshot({ path: `${process.env.E2E_SHOTS}/pane.png` });
  });
});
