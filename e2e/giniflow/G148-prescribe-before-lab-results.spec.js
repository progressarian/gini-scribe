import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const mo = await import("../../server/services/giniflow/moStation.js");
const alerts = await import("../../server/services/giniflow/labResultAlerts.js");
const notifications = await import("../../server/services/notifications.js");

const tag = newTag();
let ids;
const MO = USERS.admin;
const DOCTOR = CONSULTANTS.banshali;

const statusOf = async (visit) =>
  (await one(`SELECT current_status FROM giniflow_visits WHERE id = $1`, [visit])).current_status;

async function waitingForMo(label) {
  const { visit } = await extraVisit(ids, label, { healthray: false, doctorId: DOCTOR.id });
  await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [visit]);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
     VALUES ($1, 'checked_in', 'reception', NOW() - interval '40 minutes'),
            ($1, 'vitals_done', 'vitals', NOW() - interval '20 minutes')`,
    [visit],
  );
  await query(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      sample_status, kind)
     VALUES ($1, 'today', 'paid', 650, 'paid', 'lab')`,
    [visit],
  );
  return visit;
}

async function prescribedWithLabsOut(label) {
  const { visit } = await extraVisit(ids, label, { healthray: false, doctorId: DOCTOR.id });
  await query(
    `UPDATE giniflow_visits SET current_status = 'doctor_done', assigned_sd_id = $2 WHERE id = $1`,
    [visit, MO.id],
  );
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, actor_id, occurred_at, meta)
     VALUES ($1, 'checked_in', 'reception', NULL, NOW() - interval '90 minutes', '{}'),
            ($1, 'doctor_done', 'doctor', $2, NOW() - interval '30 minutes',
             '{"source": "consult_finalize", "consultation_id": 1}')`,
    [visit, DOCTOR.id],
  );
  const order = (
    await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                        sample_status, kind)
       VALUES ($1, 'today', 'paid', 650, 'processing', 'lab') RETURNING id`,
      [visit],
    )
  ).id;
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, 'HbA1c')`,
    [order],
  );
  return { visit, order };
}

async function reportUploaded(order) {
  await query(`UPDATE giniflow_lab_orders SET sample_status = 'uploaded' WHERE id = $1`, [order]);
  await query(
    `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, occurred_at)
     VALUES ($1, 'sample', 'uploaded', 'lab', NOW() - interval '2 minutes')`,
    [order],
  );
}

const openAlerts = (visit) =>
  query(
    `SELECT doctor_id, severity, title, body, link FROM notifications
      WHERE kind = 'lab_result_ready' AND entity_id = $1 AND resolved_at IS NULL
      ORDER BY doctor_id`,
    [String(visit)],
  ).then((r) => r.rows);

test.describe.serial("G148 every doctor and MO can prescribe before lab results", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    await query(`UPDATE doctors SET tests_optional = TRUE`);
    await query(`DELETE FROM notifications WHERE kind = 'lab_result_ready'`);
    await tearDown(ids);
  });

  test("1. the MO sees a patient with labs out as waiting, marked lab pending", async () => {
    const visit = await waitingForMo("MoQueue");
    const queue = await mo.getMoQueue(ids.day, MO.id, null, new Date(), db);
    const card = queue.waitingForMe.find((c) => c.visitId === visit);
    expect(card).toBeTruthy();
    expect(card.reports.label).toMatch(/Lab pending · 1 test/);
    expect(queue.awaitingResults.some((c) => c.visitId === visit)).toBe(false);
  });

  test("2. the MO can call that patient in before the reports land", async () => {
    const visit = await waitingForMo("MoCallIn");
    await mo.startWorkup(visit, MO.id, db);
    expect(await statusOf(visit)).toBe("with_sd");
  });

  test("3. with the setting off, the MO still waits for the reports", async () => {
    await query(`UPDATE doctors SET tests_optional = FALSE WHERE id = $1`, [DOCTOR.id]);
    const visit = await waitingForMo("MoHeld");
    const queue = await mo.getMoQueue(ids.day, MO.id, null, new Date(), db);
    expect(queue.awaitingResults.some((c) => c.visitId === visit)).toBe(true);
    await expect(mo.startWorkup(visit, MO.id, db)).rejects.toThrow(/still waiting on a report/);
    await query(`UPDATE doctors SET tests_optional = TRUE WHERE id = $1`, [DOCTOR.id]);
  });

  test("4. no alert while the reports are still out", async () => {
    const { visit } = await prescribedWithLabsOut("NoAlertYet");
    await alerts.raiseLabResultAlerts(db);
    expect(await openAlerts(visit)).toEqual([]);
  });

  test("5. a report after the prescription alerts the doctor and the MO on the visit", async () => {
    const { visit, order } = await prescribedWithLabsOut("Alerted");
    await reportUploaded(order);
    await alerts.raiseLabResultAlerts(db);
    const open = await openAlerts(visit);
    expect(open.map((n) => n.doctor_id).sort()).toEqual([MO.id, DOCTOR.id].sort());
    for (const n of open) {
      expect(n.title).toMatch(/^Lab results in · P4 Alerted/);
      expect(n.body).toMatch(/HbA1c reported after the prescription/);
      expect(n.severity).toBe("warning");
    }
    expect(open.find((n) => n.doctor_id === DOCTOR.id).link).toBe(
      `/giniflow/station/doctor/${visit}`,
    );
    const { rows } = await notifications.listNotifications({
      doctor_id: DOCTOR.id,
      role: "consultant",
    });
    expect(rows.some((n) => n.entity_id === String(visit) && !n.read)).toBe(true);
  });

  test("6. running the sweep again does not duplicate the alert", async () => {
    const { visit, order } = await prescribedWithLabsOut("NoDupes");
    await reportUploaded(order);
    await alerts.raiseLabResultAlerts(db);
    await alerts.raiseLabResultAlerts(db);
    expect(await openAlerts(visit)).toHaveLength(2);
  });

  test("7. updating the prescription after the report clears the alert", async () => {
    const { visit, order } = await prescribedWithLabsOut("Amended");
    await reportUploaded(order);
    await alerts.raiseLabResultAlerts(db);
    expect(await openAlerts(visit)).toHaveLength(2);
    await query(`UPDATE giniflow_visits SET amended_at = NOW() WHERE id = $1`, [visit]);
    await alerts.raiseLabResultAlerts(db);
    expect(await openAlerts(visit)).toEqual([]);
  });

  test("8. a doctor with the setting off gets no alert", async () => {
    await query(`UPDATE doctors SET tests_optional = FALSE WHERE id = $1`, [DOCTOR.id]);
    const { visit, order } = await prescribedWithLabsOut("SettingOff");
    await reportUploaded(order);
    await alerts.raiseLabResultAlerts(db);
    expect(await openAlerts(visit)).toEqual([]);
    await query(`UPDATE doctors SET tests_optional = TRUE WHERE id = $1`, [DOCTOR.id]);
  });
});
