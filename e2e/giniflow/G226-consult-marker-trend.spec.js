import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

const tag = newTag();
let ids;
let made;
let doctor;

const trendOf = async (marker) => {
  const res = await doctor.get(
    `/api/giniflow/stations/doctor/${made.visit}/trend/${encodeURIComponent(marker)}`,
  );
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
};
const points = (trend) => trend.series.map((p) => [p.date, p.value]);

const addLab = (name, canonical, day, value, unit, range = null) =>
  query(
    `INSERT INTO lab_results (patient_id, test_name, canonical_name, test_date, result, unit,
                              ref_range, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'lab')`,
    [made.patient, name, canonical, day, value, unit, range],
  );
const addNotes = (day, biomarkers) =>
  query(
    `INSERT INTO appointments (patient_id, patient_name, appointment_date, visit_type, biomarkers)
     VALUES ($1, 'G226 history', $2, 'Follow Up', $3)`,
    [made.patient, day, JSON.stringify(biomarkers)],
  );
const addVitals = (day, sys, dia, weight) =>
  query(
    `INSERT INTO vitals (patient_id, recorded_at, bp_sys, bp_dia, weight)
     VALUES ($1, $2::timestamptz, $3, $4, $5)`,
    [made.patient, `${day}T10:00:00+05:30`, sys, dia, weight],
  );

test.describe.serial("G226 trend behind a key number or a lab row", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Trend", { healthray: false });
    await query(`UPDATE giniflow_visits SET current_status = 'with_doctor' WHERE id = $1`, [
      made.visit,
    ]);
    await query(`UPDATE appointments SET biomarkers = $2 WHERE id = $1`, [
      made.appointment,
      JSON.stringify({ hba1c: 7.4, ldl: 96, tsh: 3.1, _lab_dates: { hba1c: "2026-11-20" } }),
    ]);
    await addLab("Glycated Hemoglobin", "HbA1c", "2026-02-10", 9.1, "%", "4 - 5.6");
    await addLab("HbA1c", "HbA1c", "2026-06-15", 8.2, "%", "4 - 5.6");
    await addLab("HbA1c", "HbA1c", "2026-07-01", 66, "mmol/mol");
    await addLab("HbA1c", "HbA1c", "2026-11-20", 7.4, "%", "4 - 5.6");
    await addLab("A/G Ratio", null, "2026-03-01", 1.1, "", "1.2 - 2.2");
    await addLab("A/G Ratio", null, "2026-09-01", 1.6, "", "1.2 - 2.2");
    await addLab("Fasting Blood Sugar", "FBS", "2026-04-02", 162, "mg/dL");
    await addLab("Fasting Blood Sugar", "FBS", "2026-09-10", 124, "mg/dL");
    await addNotes("2026-08-01", { hba1c: 8.2, sbp: null, ldl: 140 });
    await addVitals("2026-03-05", 158, 96, 84);
    await addVitals("2026-08-01", 144, 90, 82.5);
    await query(
      `INSERT INTO giniflow_vitals (visit_id, patient_id, bp_sys, bp_dia, weight)
       VALUES ($1, $2, 128, 78, 81)`,
      [made.visit, made.patient],
    );
    doctor = await apiAs("banshali");
  });

  test.afterAll(async () => {
    await doctor?.dispose();
    if (made) {
      await query(`DELETE FROM lab_results WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM vitals WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM giniflow_vitals WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM appointments WHERE patient_id = $1 AND patient_name = $2`, [
        made.patient,
        "G226 history",
      ]);
    }
    await tearDown(ids);
  });

  test("1. blood pressure comes from the vitals, both numbers, and no zero for a blank", async () => {
    const trend = await trendOf("bp");
    expect(trend.series.map((p) => [p.date, p.value, p.second])).toEqual([
      ["2026-03-05", 158, 96],
      ["2026-08-01", 144, 90],
      [ids.day, 128, 78],
    ]);
    expect(trend.status).toBe("good");
    expect(trend.movement).toBe("better");
    expect(points(await trendOf("weight"))).toEqual([
      ["2026-03-05", 84],
      ["2026-08-01", 82.5],
      [ids.day, 81],
    ]);
  });

  test("2. a lab marker reads the lab results, drops copies and counts another unit", async () => {
    const expected = [
      ["2026-02-10", 9.1],
      ["2026-06-15", 8.2],
      ["2026-11-20", 7.4],
    ];
    const tile = await trendOf("hba1c");
    expect(points(tile)).toEqual(expected);
    expect(tile.otherUnit).toBe(1);
    expect(tile.goal).toMatchObject({ kind: "target", high: 7 });
    expect(points(await trendOf("HbA1c"))).toEqual(expected);
    expect(points(await trendOf("ldl"))).toEqual([
      ["2026-08-01", 140],
      [ids.day, 96],
    ]);
  });

  test("3. a lab name with a slash works and uses its normal range", async () => {
    const trend = await trendOf("A/G Ratio");
    expect(points(trend)).toEqual([
      ["2026-03-01", 1.1],
      ["2026-09-01", 1.6],
    ]);
    expect(trend.goal).toMatchObject({ kind: "range", low: 1.2, high: 2.2 });
    expect((await trendOf("Never done")).series).toEqual([]);
  });

  test("4. key numbers fall back to the last saved result and compare with the one before", async () => {
    const res = await doctor.get(`/api/giniflow/stations/doctor/${made.visit}`);
    expect(res.ok(), await res.text()).toBeTruthy();
    const { tiles } = await res.json();
    const tileOf = (key) => tiles.find((tile) => tile.key === key);
    expect(tileOf("fg")).toMatchObject({
      value: 124,
      previous: 162,
      movement: "better",
      readOn: "2026-09-10",
    });
    expect(tileOf("bp")).toMatchObject({ value: "128/78", previous: "144/90" });
    expect(tileOf("hba1c")).toMatchObject({ value: 7.4, previous: 8.2 });
  });

  test("5. the popup draws the chart, names the patient and closes on Escape", async ({
    page,
  }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await loginAs(page, "banshali");
    const tile = page.locator(".ktile").filter({ hasText: "BP" });
    await gotoReady(page, `/giniflow/station/doctor/${made.visit}`, () => tile);
    await tile.click();
    const bp = page.getByRole("dialog", { name: "BP trend" });
    await expect(bp).toContainText(`P4 Trend ${tag}`);
    await expect(bp.locator(".trend-latest__value")).toContainText("128/78");
    await expect(bp.locator(".recharts-area-dot")).toHaveCount(3);
    await expect(bp.locator(".recharts-bar-rectangle path")).toHaveCount(3);
    await expect(bp.locator("table")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("closed.png") });
    await bp.getByRole("button", { name: "Show 3 readings" }).click();
    await expect(bp.locator("tbody tr")).toHaveCount(3);
    expect((await bp.boundingBox()).width).toBeGreaterThan(700);
    await page.screenshot({ path: info.outputPath("bp.png") });
    await page.keyboard.press("Escape");
    await expect(bp).toBeHidden();
    await expect(tile).toBeFocused();

    await page.locator(".ktile").filter({ hasText: "HbA1c" }).click();
    const hba1c = page.getByRole("dialog", { name: "HbA1c trend" });
    await expect(hba1c).toContainText("Near target");
    await expect(hba1c).toContainText("1 reading in a different unit is not shown here.");
    await page.screenshot({ path: info.outputPath("hba1c.png") });
    await page.setViewportSize({ width: 390, height: 780 });
    await page.screenshot({ path: info.outputPath("phone.png") });
    await page.setViewportSize({ width: 1280, height: 720 });
    await hba1c.getByRole("button", { name: "Close" }).click();

    await page.locator(".ktile").filter({ hasText: "TSH" }).click();
    const tsh = page.getByRole("dialog", { name: "TSH trend" });
    await expect(tsh).toContainText("Only one reading so far");
    await tsh.getByRole("button", { name: "Close" }).click();

    const empty = page.locator(".ktile").filter({ hasText: "Triglycerides" });
    await expect(empty).toContainText("No reading yet");
    await empty.click();
    const tg = page.getByRole("dialog", { name: "Triglycerides trend" });
    await expect(tg).toContainText("No readings to chart");
    await tg.getByRole("button", { name: "Close" }).click();
    await page.locator(".ktiles").scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("tiles.png") });
  });
});
