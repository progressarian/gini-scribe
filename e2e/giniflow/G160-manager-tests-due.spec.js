import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
const made = {};

const addReport = (visit, docType, monthsAgo) =>
  query(
    `INSERT INTO documents (patient_id, doc_type, title, doc_date, source)
     VALUES ($1, $2, $3, ($4::date - make_interval(months => $5))::date, 'upload')`,
    [visit.patient, docType, `G160 ${docType}`, ids.day, monthsAgo],
  );

const setStatus = (visit, status) =>
  query(`UPDATE giniflow_visits SET current_status = $2 WHERE id = $1`, [visit.visit, status]);

const card = (page, visit) => page.locator(`[data-card-id="${visit.visit}"]`);
const drawer = (page) => page.getByRole("dialog", { name: /^Tests due/ });

test.describe.serial("G160 flow manager: patients with yearly tests due", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made.due = await extraVisit(ids, "DueOnFloor", { healthray: false });
    await addReport(made.due, "vpt", 14);
    await addReport(made.due, "abi", 13);
    await setStatus(made.due, "checked_in");

    made.recent = await extraVisit(ids, "DoneRecently", { healthray: false });
    await addReport(made.recent, "vpt", 3);
    await setStatus(made.recent, "checked_in");

    made.noShow = await extraVisit(ids, "DueNoShow", { healthray: false });
    await addReport(made.noShow, "vpt", 14);
    await setStatus(made.noShow, "no_show");

    made.online = await extraVisit(ids, "DueOnline", {
      visitType: "Online Follow Up",
      healthray: false,
    });
    await addReport(made.online, "vpt", 14);

    made.noRecord = await extraVisit(ids, "NoRecord", { healthray: false });
    await query(
      `INSERT INTO lab_results (patient_id, test_date, test_name, canonical_name, source)
       VALUES ($1, ($2::date - INTERVAL '14 months')::date, 'ABI Left', 'ABI Left', 'scribe')`,
      [made.noRecord.patient, ids.day],
    );
    await setStatus(made.noRecord, "checked_in");
  });

  test.afterAll(async () => {
    for (const visit of Object.values(made)) {
      await query(`DELETE FROM documents WHERE patient_id = $1`, [visit.patient]);
      await query(`DELETE FROM lab_results WHERE patient_id = $1`, [visit.patient]);
    }
    await tearDown(ids);
  });

  test("1. API lists today's patients with a test past its interval, and no one else", async () => {
    const api = await apiAs("admin");
    const res = await api.get("/api/giniflow/tests-due");
    expect(res.status(), await res.text()).toBe(200);
    const { patients } = await res.json();
    const mine = patients.filter((p) => p.name.endsWith(tag));
    expect(mine.map((p) => p.name)).toEqual([`P4 DueOnFloor ${tag}`]);
    expect(mine[0].due.map((t) => t.key)).toEqual(["abi", "vpt"]);
    expect(mine[0]).toMatchObject({ visitId: made.due.visit, status: "checked_in" });
    expect(mine[0].due[0]).not.toHaveProperty("testName");

    const bill = await api.get(`/api/billing/visits/${made.due.visit}/tests-due`);
    if (bill.status() === 200) {
      expect((await bill.json()).due.map((t) => t.key)).toEqual(["abi", "vpt"]);
    }
    await api.dispose();
  });

  test("2. the board card says which tests are due, and the drawer lists the patient", async ({
    page,
  }) => {
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/manager", () => card(page, made.due));
    await expect(card(page, made.due).locator(".pc-due")).toHaveText("Tests due: ABI · VPT");
    await expect(card(page, made.recent).locator(".pc-due")).toHaveCount(0);
    await expect(card(page, made.due).locator(".pc-name")).toHaveAttribute(
      "title",
      `P4 DueOnFloor ${tag}`,
    );

    await page.getByRole("button", { name: /^Tests due/ }).click();
    const panel = drawer(page);
    await expect(panel).toBeVisible();
    const row = panel.locator(".td-row").filter({ hasText: `P4 DueOnFloor ${tag}` });
    await expect(row).toContainText("ABI — last done");
    await expect(row).toContainText("VPT — last done");
    await expect(row).toContainText("yearly");
    await expect(panel).not.toContainText(`P4 DueNoShow ${tag}`);
    await expect(panel).not.toContainText(`P4 DoneRecently ${tag}`);
    await expect(panel).not.toContainText(`P4 DueOnline ${tag}`);
    await expect(panel).not.toContainText(`P4 NoRecord ${tag}`);
    await page.screenshot({ path: "e2e/.artifacts/G160-tests-due-drawer.png" });

    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toBeHidden();
    await card(page, made.due).scrollIntoViewIfNeeded();
    await card(page, made.due).hover();
    await card(page, made.due).screenshot({ path: "e2e/.artifacts/G160-card-hover.png" });
  });
});
