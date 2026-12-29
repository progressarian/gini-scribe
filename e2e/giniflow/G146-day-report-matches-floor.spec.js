import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { LAB_ONLY_DOCTOR } from "../../shared/labOnly.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
const made = {};

async function walk(visit, steps) {
  for (const [status, minutesAgo] of steps) {
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
       VALUES ($1, $2, 'system', NOW() - make_interval(mins => $3))`,
      [visit, status, minutesAgo],
    );
  }
  await query(`UPDATE giniflow_visits SET current_status = $2 WHERE id = $1`, [
    visit,
    steps.at(-1)[0],
  ]);
}

async function samplesOnly(label) {
  const visit = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE appointments SET doctor_name = $2, doctor_id = NULL WHERE id = $1`, [
    visit.appointment,
    LAB_ONLY_DOCTOR,
  ]);
  await query(`UPDATE giniflow_visits SET assigned_doctor_id = NULL WHERE id = $1`, [visit.visit]);
  return visit;
}

async function figures() {
  const { db } = await import("../billing/phase4b/p4b-refunds.mjs");
  const { getDayBoard, getDayStats, getSlaConfig } =
    await import("../../server/services/giniflow/board.js");
  const { getArrivals } = await import("../../server/services/giniflow/receptionStation.js");
  const { getFlowReport } = await import("../../server/services/giniflow/reports.js");
  const { hideLabOnlyPatients } = await import("../../server/services/giniflow/floorSettings.js");
  const sla = await getSlaConfig(db);
  const now = new Date();
  const board = await getDayBoard(ids.day, sla, now, db);
  return {
    stats: await getDayStats(ids.day, board, sla, db),
    reception: (await getArrivals(ids.day, "", now, db)).counts,
    report: await getFlowReport(ids.day, ids.day, sla, db),
    hidden: await hideLabOnlyPatients(db),
  };
}

test.describe.serial("G146 the day report agrees with Reception and the Flow Manager", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made.left = await extraVisit(ids, "Left", { healthray: false });
    await walk(made.left.visit, [
      ["checked_in", 100],
      ["ready_for_doctor", 70],
      ["with_doctor", 50],
      ["exited", 20],
    ]);
    made.here = await extraVisit(ids, "Here", { healthray: false });
    await walk(made.here.visit, [["checked_in", 30]]);
    made.gone = await extraVisit(ids, "Gone", { healthray: false });
    await walk(made.gone.visit, [
      ["checked_in", 40],
      ["cancelled", 35],
    ]);
    made.due = await extraVisit(ids, "Due", { healthray: false });
    made.samples = await samplesOnly("Samples");
    await walk(made.samples.visit, [
      ["checked_in", 60],
      ["exited", 45],
    ]);
  });

  test.afterAll(async () => {
    await tearDown(ids);
  });

  test("1. arrivals and completions match Reception's floor list", async () => {
    const { reception, report } = await figures();
    expect(report.summary.total_visits).toBe(reception.onFloor);
    expect(report.summary.completed).toBe(reception.onFloorLeft);
    expect(report.summary.samples_only).toBeGreaterThanOrEqual(1);
    expect(report.summary.consult_visits + report.summary.samples_only).toBe(
      report.summary.total_visits,
    );
  });

  test("2. completed, in building and average journey match the Flow Manager", async () => {
    const { stats, report, hidden } = await figures();
    const { summary } = report;
    const completed = hidden ? summary.consult_completed : summary.completed;
    const arrived = hidden ? summary.consult_visits : summary.total_visits;
    expect(completed).toBe(stats.completed);
    expect(arrived - completed).toBe(stats.inBuilding);
    expect(summary.avg_visit_min).toBe(stats.avgCompletedMinutes);
    expect(report.journey_target_min).toBe(stats.journeyTargetMinutes);
  });

  test("3. a patient who checked in and then cancelled is not counted as arrived", async () => {
    const before = (await figures()).report.summary.total_visits;
    await walk(made.gone.visit, [["checked_in", 5]]);
    const after = (await figures()).report.summary.total_visits;
    expect(after).toBe(before + 1);
  });

  test("4. the page shows the same totals in the shared tile strip", async ({ page }) => {
    const { report } = await figures();
    await loginAs(page, "admin");
    const strip = page.getByRole("group", { name: "Report totals" });
    await gotoReady(page, "/giniflow/reports", () => strip);
    await expect(
      strip.locator(".lab-tile", { hasText: "Patients arrived" }).locator(".sv"),
    ).toHaveText(String(report.summary.total_visits));
    await expect(strip.locator(".lab-tile", { hasText: "Completed" }).locator(".sv")).toHaveText(
      String(report.summary.completed),
    );
    await expect(page.getByRole("heading", { name: "Fix first" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Patient journey/ })).toBeVisible();
    await page.getByRole("button", { name: "Show all patients" }).click();
    const patients = page.getByRole("table", { name: "Patient by patient" });
    await expect(patients.getByRole("row", { name: new RegExp(`P4 Left ${tag}`) })).toContainText(
      "1 h 20 min",
    );
    await page.getByText("Show daily figures").click();
    await expect(page.getByRole("table", { name: "Daily breakdown" })).toBeVisible();
  });
});
