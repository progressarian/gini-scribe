import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { db } from "../billing/phase4b/p4b-refunds.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const journey = await import("../../server/services/giniflow/journey.js");
const mo = await import("../../server/services/giniflow/moStation.js");

const TESTS = ["abi", "vpt", "fundus"];
const tag = newTag();
const made = [];
let ids;
let template;
let templateBefore;

const visitFor = async (label) => {
  const visit = await extraVisit(ids, label, {
    healthray: false,
    doctorId: CONSULTANTS.rahul.id,
  });
  made.push(visit);
  return visit;
};

const addReport = (visit, docType, monthsAgo, title = `G229 ${docType}`) =>
  query(
    `INSERT INTO documents (patient_id, doc_type, title, doc_date, source)
     VALUES ($1, $2, $3, ($4::date - make_interval(months => $5))::date, 'upload')`,
    [visit.patient, docType, title, ids.day, monthsAgo],
  );

const checkIn = (visit, steps = template) =>
  journey.checkInWithJourney(visit.visit, { visitTypeId: "NEW_APPT", steps }, db);

const plannedTests = async (visit) =>
  (
    await query(
      `SELECT step_catalog_id AS id FROM giniflow_visit_steps
        WHERE visit_id = $1 AND step_catalog_id = ANY($2) ORDER BY 1`,
      [visit.visit, TESTS],
    )
  ).rows.map((r) => r.id);

const orderedTests = async (visit) =>
  (
    await query(
      `SELECT t.test_name FROM giniflow_lab_orders o
         JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
        WHERE o.visit_id = $1 AND o.kind = 'machine' ORDER BY 1`,
      [visit.visit],
    )
  ).rows.map((r) => r.test_name);

test.describe.serial("G229 ABI, VPT and Fundus are planned only when they are needed", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    templateBefore = (
      await query(
        `SELECT step_catalog_id FROM flow_step_templates
          WHERE visit_type_id = 'NEW_APPT' AND step_catalog_id = ANY($1)`,
        [TESTS],
      )
    ).rows.map((r) => r.step_catalog_id);
    await query(
      `INSERT INTO flow_step_templates (visit_type_id, step_catalog_id, step_order, is_default)
       SELECT 'NEW_APPT', id, 90, TRUE FROM unnest($1::text[]) id`,
      [TESTS.filter((id) => !templateBefore.includes(id))],
    );
    template = (await journey.defaultPlan("NEW_APPT", db))
      .filter((s) => s.included)
      .map((s) =>
        s.chainStatus === "with_doctor"
          ? { ...s, staffId: String(CONSULTANTS.rahul.id), staffName: CONSULTANTS.rahul.name }
          : s,
      );
    expect(template.map((s) => s.catalogId)).toEqual(expect.arrayContaining(TESTS));
  });

  test.afterAll(async () => {
    await query(
      `DELETE FROM flow_step_templates
        WHERE visit_type_id = 'NEW_APPT' AND step_catalog_id = ANY($1)`,
      [TESTS.filter((id) => !templateBefore.includes(id))],
    );
    for (const visit of made)
      await query(`DELETE FROM documents WHERE patient_id = $1`, [visit.patient]);
    await tearDown(ids);
  });

  test("1. a new patient with no history gets none of the three, and no order", async () => {
    const visit = await visitFor("HistNone");
    await checkIn(visit);
    expect(await plannedTests(visit)).toEqual([]);
    expect(await orderedTests(visit)).toEqual([]);
  });

  test("2. only the test last done more than a year ago is planned and ordered", async () => {
    const visit = await visitFor("HistOld");
    await addReport(visit, "abi", 13);
    await addReport(visit, "vpt", 3);
    await checkIn(visit);
    expect(await plannedTests(visit)).toEqual(["abi"]);
    expect(await orderedTests(visit)).toHaveLength(1);
  });

  test("3. a test a doctor already ordered on the visit is kept without a second order", async () => {
    const visit = await visitFor("HistDoctor");
    await mo.orderTests(visit.visit, { urgency: "today", tests: [ids.abiName] }, db);
    const before = await orderedTests(visit);
    expect(before).toHaveLength(1);
    await query(`DELETE FROM giniflow_visit_steps WHERE visit_id = $1`, [visit.visit]);
    await checkIn(visit);
    expect(await plannedTests(visit)).toContain("abi");
    expect(await plannedTests(visit)).not.toContain("vpt");
    expect(await orderedTests(visit)).toEqual(before);
  });

  test("4. a test the desk adds by hand is still allowed", async () => {
    const visit = await visitFor("HistAdded");
    await checkIn(
      visit,
      template.map((s) => (s.catalogId === "abi" ? { ...s, source: "added" } : s)),
    );
    expect(await plannedTests(visit)).toEqual(["abi"]);
  });

  test("5. a plan the server seeds itself follows the same rule", async () => {
    const visit = await visitFor("HistSeed");
    await query(`UPDATE giniflow_visits SET visit_type_id = 'NEW_APPT' WHERE id = $1`, [
      visit.visit,
    ]);
    await addReport(visit, "abi", 13);
    await journey.ensurePlan(visit.visit, db);
    expect(await plannedTests(visit)).toEqual(["abi"]);
  });

  test("6. API: answers per patient, checks the visit, and is reception's only", async () => {
    const visit = await visitFor("HistApi");
    const other = await visitFor("HistApiOther");
    await addReport(visit, "abi", 13);
    const reception = await apiAs("reception");
    const pharmacy = await apiAs("pharmacy");
    const url = "/api/giniflow/stations/reception/history-tests";
    const keys = async (params) => (await (await reception.get(url, { params })).json()).keys;
    expect(await keys({ patientId: visit.patient })).toEqual(["abi"]);
    expect(await keys({ patientId: visit.patient, visitId: visit.visit })).toEqual(["abi"]);
    expect(await keys({ patientId: other.patient })).toEqual([]);
    const mixed = { patientId: other.patient, visitId: visit.visit };
    expect((await reception.get(url, { params: mixed })).status()).toBe(404);
    expect((await reception.get(url)).status()).toBe(400);
    const refused = await pharmacy.get(url, { params: { patientId: visit.patient } });
    expect(refused.status()).toBe(403);
    await Promise.all([reception.dispose(), pharmacy.dispose()]);
  });

  test("7. on screen: check-in lists only the test that is due", async ({ page }) => {
    const visit = await visitFor("HistScreen");
    await addReport(visit, "abi", 13);
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("tab", { name: /^Arrivals/ }),
    );
    await page
      .locator(".ar-row")
      .filter({ hasText: `P4 HistScreen ${tag}` })
      .getByRole("button", { name: "Arrived", exact: true })
      .click();
    const panel = page.getByRole("dialog", { name: "Check in" });
    await panel.getByRole("button", { name: /^New Appt/ }).click();
    await expect(panel).toContainText("ABI Test");
    await expect(panel).not.toContainText("VPT");
    await expect(panel).not.toContainText("Fundus");
  });
});
