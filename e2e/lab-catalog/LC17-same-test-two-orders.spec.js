import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { getPool, one, query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";
import { TEST_DATABASE_URL, assertTestDatabase } from "../setup/guard.mjs";

process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";
const { getResults, saveResults } = await import("../../server/services/giniflow/labResults.js");
const { orderReportData } = await import("../../server/services/lab/labReportData.js");
const { syncBiomarkersFromLatestLabs } = await import("../../server/services/healthray/db.js");

const RESTORE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../server/scripts/restore-overwritten-lab-results.mjs",
);
const GLUCOSE = "LC17 Glucose";
const orders = {};
let visit;

const newOrder = async (testName) => {
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      amount_paid, sample_status, kind)
     VALUES ($1, 'today', 'paid', 100, 100, 'processing', 'lab') RETURNING id`,
    [visit],
  );
  await query(
    `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price, status)
     VALUES ($1, $2, 100, 'processing')`,
    [id, testName],
  );
  return id;
};

const save = (order, testName, value, panelName = testName) =>
  saveResults(order, { rows: [{ testName, value, unit: "mg/dl", panelName }] }, getPool());

const valuesOf = async (order) =>
  (await getResults(order, getPool())).map((r) => [
    r.testName,
    r.value == null ? r.valueText : Number(r.value),
  ]);

test.describe.serial("LC17 one test on two orders the same day keeps both results", () => {
  test.beforeAll(async () => {
    visit = (
      await one(
        `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
         VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in')
         ON CONFLICT DO NOTHING RETURNING id`,
        [PATIENTS.senior.id],
      )
    ).id;
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [visit],
    );
    orders.first = await newOrder(GLUCOSE);
    orders.second = await newOrder(GLUCOSE);
  });

  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE lab_order_id = ANY($1::uuid[])`, [
      Object.values(orders),
    ]);
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [visit]);
  });

  test("1. saving the second order leaves the first order's value and report alone", async () => {
    await save(orders.first, GLUCOSE, 387.6);
    const { fingerprint } = await orderReportData(orders.first, getPool());
    const second = await save(orders.second, GLUCOSE, 284.2);
    expect(second).toMatchObject({ saved: 1, skipped: [] });
    expect(await valuesOf(orders.first)).toEqual([[GLUCOSE, 387.6]]);
    expect(await valuesOf(orders.second)).toEqual([[GLUCOSE, 284.2]]);
    expect((await orderReportData(orders.first, getPool())).fingerprint).toBe(fingerprint);
  });

  test("2. a correction changes only its own order and adds no extra row", async () => {
    await save(orders.first, GLUCOSE, 380);
    expect(await valuesOf(orders.first)).toEqual([[GLUCOSE, 380]]);
    expect(await valuesOf(orders.second)).toEqual([[GLUCOSE, 284.2]]);
  });

  test("3. a urine RBC does not replace the blood RBC from another order", async () => {
    await save(orders.first, "RBC Count", 4.66, "CBC");
    await save(orders.second, "RBC", "ABSENT", "Urine R/M");
    expect(await valuesOf(orders.first)).toContainEqual(["RBC Count", 4.66]);
    expect(await valuesOf(orders.second)).toContainEqual(["RBC", "ABSENT"]);
  });

  test("4. a value with no order is still taken over, not doubled", async () => {
    await query(
      `INSERT INTO lab_results (patient_id, test_date, test_name, canonical_name, result, source)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'LC17 Note', 'lc17_note', 5, 'healthray')`,
      [PATIENTS.senior.id],
    );
    await save(orders.first, "LC17 Note", 6);
    const { rows } = await query(
      `SELECT lab_order_id, result::float AS result FROM lab_results WHERE canonical_name = 'lc17_note'`,
    );
    expect(rows).toEqual([{ lab_order_id: orders.first, result: 6 }]);
  });

  test("5. the appointment shows the later of two same-day values", async () => {
    await save(orders.first, "HbA1c", 9.1);
    await save(orders.second, "HbA1c", 8.2);
    const { id } = await one(
      `INSERT INTO appointments (patient_id, patient_name, appointment_date)
       VALUES ($1, $2, (NOW() AT TIME ZONE 'Asia/Kolkata')::date) RETURNING id`,
      [PATIENTS.senior.id, PATIENTS.senior.name],
    );
    try {
      await syncBiomarkersFromLatestLabs(PATIENTS.senior.id, id);
      const { biomarkers } = await one(`SELECT biomarkers FROM appointments WHERE id = $1`, [id]);
      expect(biomarkers.hba1c).toBe(8.2);
    } finally {
      await query(`DELETE FROM appointments WHERE id = $1`, [id]);
    }
  });

  test("6. the restore script gives an overwritten value back to its order", async () => {
    const lost = await newOrder(GLUCOSE);
    const taker = await newOrder(GLUCOSE);
    Object.assign(orders, { lost, taker });
    await query(
      `UPDATE giniflow_lab_orders SET case_no = 'LC17A', created_at = now() - interval '2 hours' WHERE id = $1`,
      [lost],
    );
    await query(`UPDATE giniflow_lab_orders SET case_no = 'LC17B' WHERE id = $1`, [taker]);
    const approve = async (order) => {
      const { sections, fingerprint } = await orderReportData(order, getPool());
      await query(
        `INSERT INTO lab_reports (patient_id, lab_order_id, version, fingerprint, snapshot, storage_path, verified_at)
         VALUES ($1, $2, 1, $3, $4, 'lc17.pdf', now())`,
        [PATIENTS.senior.id, order, fingerprint, { sections }],
      );
      return fingerprint;
    };
    assertTestDatabase(TEST_DATABASE_URL);
    const run = (...args) => {
      const done = spawnSync("node", [RESTORE, "LC17A", ...args], {
        encoding: "utf8",
        env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      });
      expect(done.status, done.stderr).toBe(0);
      return done.stdout;
    };
    await save(lost, "LC17 Sugar", 387.6);
    await save(lost, "LC17 Urea", 30);
    const lostReport = await approve(lost);
    await query(
      `UPDATE lab_results SET lab_order_id = $2, result = 284.2
        WHERE lab_order_id = $1 AND test_name = 'LC17 Sugar'`,
      [lost, taker],
    );
    await save(taker, "LC17 Salt", 140);
    const takerReport = await approve(taker);

    expect(run()).toContain("would restore");
    expect(await valuesOf(lost)).toEqual([["LC17 Urea", 30]]);

    expect(run("--apply")).toContain("restoring");
    expect(await valuesOf(lost)).toEqual([
      ["LC17 Sugar", 387.6],
      ["LC17 Urea", 30],
    ]);
    expect(await valuesOf(taker)).toEqual([
      ["LC17 Salt", 140],
      ["LC17 Sugar", 284.2],
    ]);
    expect((await orderReportData(lost, getPool())).fingerprint).toBe(lostReport);
    expect((await orderReportData(taker, getPool())).fingerprint).toBe(takerReport);
    expect(run("--apply")).toContain("nothing to restore");
  });

  test("7. a value added on the visit page does not replace the lab's value", async () => {
    await save(orders.first, "RBC Count", 4.66, "CBC");
    const { today } = await one(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS today`);
    const api = await apiAs("rahul");
    const add = (test_name, result) =>
      api.post(`/api/visit/${PATIENTS.senior.id}/lab`, {
        data: { test_name, result, unit: "mg/dl", test_date: today },
      });
    try {
      const refused = await add("RBC", 3.1);
      expect(refused.status()).toBe(409);
      expect((await refused.json()).error).toContain("The lab already reported");
      expect(await valuesOf(orders.first)).toContainEqual(["RBC Count", 4.66]);
      expect((await add("Ferritin", 5)).ok()).toBe(true);
      expect((await add("Ferritin", 6)).ok()).toBe(true);
      const { rows } = await query(
        `SELECT result::float AS result FROM lab_results WHERE patient_id = $1 AND test_name = 'Ferritin'`,
        [PATIENTS.senior.id],
      );
      expect(rows).toEqual([{ result: 6 }]);
    } finally {
      await query(`DELETE FROM lab_results WHERE patient_id = $1 AND test_name = 'Ferritin'`, [
        PATIENTS.senior.id,
      ]);
      await api.dispose();
    }
  });
});
