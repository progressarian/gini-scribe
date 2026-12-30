import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
let worse;
let better;
let labbed;
let thyroid;
let old;

const openBoard = async (page) => {
  await loginAs(page, "admin");
  await gotoReady(page, "/giniflow/triage", () => page.getByLabel("Search this day's patients"));
  await expect(cardOf(page, "Worse")).toBeVisible();
};
const cardOf = (page, name) => page.getByRole("article", { name: `P4 ${name} ${tag}` });

const patientWith = async (label, biomarkers, earlier) => {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`UPDATE appointments SET biomarkers = $2::jsonb WHERE id = $1`, [
    made.appointment,
    JSON.stringify(biomarkers),
  ]);
  await query(
    `INSERT INTO appointments (patient_id, patient_name, appointment_date, biomarkers)
     VALUES ($1, $2, $3::date - 90, $4::jsonb)`,
    [made.patient, `${label} ${tag}`, ids.day, JSON.stringify(earlier)],
  );
  return made;
};

test.describe.serial("G219 the triage board", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    worse = await patientWith(
      "Worse",
      { hba1c: 9.6, ldl: 142, egfr: 71 },
      { hba1c: 7.8, ldl: 118, egfr: 84 },
    );
    better = await patientWith("Better", { hba1c: 7.4 }, { hba1c: 8.9 });
    labbed = await extraVisit(ids, "Labbed", { healthray: false });
    thyroid = await extraVisit(ids, "Thyroid", { healthray: false });
    old = await extraVisit(ids, "Old", { healthray: false });
  });

  test.afterAll(async () => {
    for (const made of [worse, better, labbed, thyroid, old].filter(Boolean)) {
      await query(`DELETE FROM lab_results WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM appointments WHERE patient_id = $1 AND id <> $2`, [
        made.patient,
        made.appointment,
      ]);
    }
    await tearDown(ids);
  });

  test("1. each patient sits in a named column and the page fits the window", async ({
    page,
  }, info) => {
    await openBoard(page);
    await expect(
      page.getByRole("region", { name: "Getting better" }).getByRole("article", {
        name: `P4 Better ${tag}`,
      }),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath("board.png") });
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.screenshot({ path: info.outputPath("board-wide.png") });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.screenshot({ path: info.outputPath("board-phone.png") });
  });

  test("2. a step filters the board and an empty search offers a way back", async ({
    page,
  }, info) => {
    await openBoard(page);
    const step = page.getByRole("button", { name: /No-show \/ cancel/ });
    await step.click();
    await expect(step).toHaveAttribute("aria-pressed", "true");
    await expect(cardOf(page, "Worse")).toHaveCount(0);
    await step.click();
    await expect(cardOf(page, "Worse")).toBeVisible();
    await page.getByLabel("Search this day's patients").fill(`nobody ${tag}`);
    await expect(page.getByText("No patients found")).toBeVisible();
    await page.screenshot({ path: info.outputPath("empty.png") });
    await page.getByRole("button", { name: "Clear filters" }).last().click();
    await expect(cardOf(page, "Worse")).toBeVisible();
  });

  test("3. the day can be moved back and forward", async ({ page }) => {
    await openBoard(page);
    const today = page.getByRole("button", { name: "Today", exact: true });
    const tomorrow = page.getByRole("button", { name: "Tomorrow", exact: true });
    await expect(today).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Next day" }).click();
    await expect(tomorrow).toHaveAttribute("aria-pressed", "true");
    await expect(cardOf(page, "Worse")).toHaveCount(0);
    await today.click();
    await expect(cardOf(page, "Worse")).toBeVisible();
  });

  test("4. the column can be changed by hand from the dialog", async ({ page }, info) => {
    await openBoard(page);
    await cardOf(page, "Worse")
      .getByRole("button", { name: /^(Change|Assign)$/ })
      .click();
    const dialog = page.getByRole("dialog", { name: `Triage P4 Worse ${tag}` });
    await page.screenshot({ path: info.outputPath("assign.png") });
    await dialog.getByRole("button", { name: /^In control/ }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "In control" }).getByRole("article", {
        name: `P4 Worse ${tag}`,
      }),
    ).toContainText("Set by hand");
  });

  test("5. a card opens the upload dialog for its own patient", async ({ page }, info) => {
    await openBoard(page);
    await page.getByRole("button", { name: `Upload a report for P4 Better ${tag}` }).click();
    const dialog = page.getByRole("dialog", { name: "Upload a report" });
    await expect(dialog).toContainText(`Uploading for P4 Better ${tag}`);
    await expect(dialog.getByRole("button", { name: "Save to the chart" })).toBeDisabled();
    await page.screenshot({ path: info.outputPath("upload.png") });
  });

  test("6. the counts explain themselves and the clinician filter is gone", async ({
    page,
  }, info) => {
    await openBoard(page);
    await expect(page.getByRole("group", { name: "Assigned to" })).toHaveCount(0);
    await page.getByRole("button", { name: "About these counts" }).hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText("Appointments this day");
    await expect(tip).toContainText("Has a doctor or SD");
    await page.screenshot({ path: info.outputPath("counts-info.png") });
  });

  test("7. Rx MO names scroll on one line and open up from the header", async ({ page }, info) => {
    const names = ["Harshit", "JasChandrika", "Kunal Chauhan", "Supreet Kaur", "Amandeep"];
    await page.route(/\/api\/giniflow\/triage\/staff/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const mos = names.map((name, at) => ({
        id: 990001 + at,
        name: `Dr. ${name}`,
        shortName: `Dr. ${name}`,
        role: "rx_mo",
        assignedToday: at,
      }));
      await route.fulfill({ response, json: { ...body, staff: [...body.staff, ...mos] } });
    });
    await page.route(/\/api\/giniflow\/triage\?/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const card of body.columns.flatMap((column) => column.cards)) {
        card.assignment.rxMoId = 990005;
      }
      await route.fulfill({ response, json: body });
    });
    await openBoard(page);
    const chips = cardOf(page, "Worse").getByRole("group", { name: "MO writing the prescription" });
    const size = () =>
      chips.evaluate((el) => ({
        scrolls: el.scrollWidth > el.clientWidth,
        height: el.clientHeight,
      }));
    const compact = await size();
    expect(compact.scrolls).toBe(true);
    await expect(chips.getByRole("button", { name: /^Amandeep/ })).toBeInViewport();
    expect(compact.height).toBeLessThan(50);
    await page.screenshot({ path: info.outputPath("mo-compact.png") });
    await page.getByRole("button", { name: "Expand all" }).click();
    const expanded = await size();
    expect(expanded.scrolls).toBe(false);
    expect(expanded.height).toBeGreaterThan(compact.height);
    await page.screenshot({ path: info.outputPath("mo-expanded.png") });
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    expect((await size()).scrolls).toBe(true);
  });

  test("8. results saved by the lab reach the card, its column and the lab count", async ({
    page,
  }, info) => {
    const day = ids.day;
    const addResult = (patient, name, value, daysAgo, source, caseNo = null) =>
      query(
        `INSERT INTO lab_results
           (patient_id, test_name, canonical_name, result, test_date, source, lab_case_no)
         VALUES ($1, $2, $2, $3, $4::date - $5::int, $6, $7)`,
        [patient, name, value, day, daysAgo, source, caseNo],
      );
    await addResult(labbed.patient, "HbA1c", 8.8, 120, "manual");
    await addResult(labbed.patient, "HbA1c", 7.6, 0, "manual", `G219-${tag}`);
    for (const [name, value] of [
      ["TSH", 3.1],
      ["FBS", 165],
      ["LDL", 43.5],
      ["Triglycerides", 172],
      ["UACR", 16.3],
      ["Creatinine", 1.1],
      ["Haemoglobin", 14.3],
    ]) {
      await addResult(labbed.patient, name, value, 0, "manual", `G219-${tag}`);
    }
    await addResult(labbed.patient, "HbA1c", 12.4, -3, "manual");
    await addResult(thyroid.patient, "TSH", 2.2, 0, "manual", `G219T-${tag}`);
    await addResult(old.patient, "HbA1c", 6.1, 400, "manual");

    await page.route(/\/api\/giniflow\/triage\?/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const shown of body.columns.flatMap((column) => column.cards)) {
        Object.assign(shown, {
          fileNo: "P_180764",
          isNewPatient: false,
          visitNumber: 6,
          lastVisitLabel: "19/Nov/2026",
        });
      }
      await route.fulfill({ response, json: body });
    });
    await openBoard(page);
    const card = page
      .getByRole("region", { name: "Getting better" })
      .getByRole("article", { name: `P4 Labbed ${tag}` });
    await expect(card).toContainText("HbA1c8.87.6");
    await expect(card).toContainText("TSH3.1");
    await expect(card).toContainText("Lab · auto-received");
    await expect(card).not.toContainText("No recent reports");
    await expect(card).toContainText("present — eGFR missing");
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("lab-card.png") });

    const none = page.getByRole("region", { name: "No reports" });
    await expect(none.getByRole("article", { name: `P4 Thyroid ${tag}` })).toContainText(
      "Report received — HbA1c, FBS, Lipid, eGFR, UACR missing",
    );
    await expect(none.getByRole("article", { name: `P4 Old ${tag}` })).toContainText(
      "No reports received yet",
    );

    await page.getByRole("button", { name: /^Lab reports in/ }).click();
    await expect(cardOf(page, "Labbed")).toBeVisible();
    await expect(cardOf(page, "Old")).toHaveCount(0);
  });
});
