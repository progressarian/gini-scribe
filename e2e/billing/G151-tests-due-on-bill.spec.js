import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { extraVisit, newTag, setUp, tearDown } from "./phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
let ids;
const made = [];
const bills = [];

const addReport = (visit, docType, monthsAgo) =>
  query(
    `INSERT INTO documents (patient_id, doc_type, title, doc_date, source)
     VALUES ($1, $2, $3, ($4::date - make_interval(months => $5))::date, 'upload')`,
    [visit.patient, docType, `G151 ${docType}`, ids.day, monthsAgo],
  );

async function overdueVisit(label) {
  const visit = await extraVisit(ids, label, { healthray: false });
  made.push(visit);
  await addReport(visit, "abi", 13);
  await addReport(visit, "vpt", 3);
  await addReport(visit, "echo", 7);
  return visit;
}

const billDue = async (api, visit) => {
  const response = await api.get(`/api/billing/visits/${visit.visit}/tests-due`);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).due.map((t) => t.key);
};

test.describe.serial("G151 the bill shows yearly tests that are due and not billed", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
  });

  test.afterAll(async () => {
    for (const bill of bills) {
      await query(`DELETE FROM bill_lines WHERE bill_id = $1`, [bill]);
      await query(`DELETE FROM bills WHERE id = $1`, [bill]);
    }
    for (const visit of made) {
      await query(`DELETE FROM giniflow_tests_due_decisions WHERE visit_id = $1`, [visit.visit]);
      await query(`DELETE FROM documents WHERE patient_id = $1`, [visit.patient]);
    }
    await tearDown(ids);
  });

  test("1. API: reception sees the same due tests, minus declined ones and ones already on the bill", async () => {
    const visit = await overdueVisit("DueBillApi");
    const reception = await apiAs("reception");
    expect(await billDue(reception, visit)).toEqual(["abi", "echo"]);

    const admin = await apiAs("admin");
    const mo = await (await admin.get(`/api/giniflow/stations/mo/${visit.visit}/tests-due`)).json();
    const abiName = mo.due.find((t) => t.key === "abi").testName;

    const bill = (
      await query(`INSERT INTO bills (patient_id, visit_id) VALUES ($1, $2) RETURNING id`, [
        visit.patient,
        visit.visit,
      ])
    ).rows[0].id;
    bills.push(bill);
    await query(
      `INSERT INTO bill_lines (bill_id, visit_id, line_no, service_item_id, bill_name, quantity, rate,
                               listed_actual, actual_amount, taxable, patient_payable)
       VALUES ($1, $2, 1, $3, $4, 1, 500, 500, 500, 500, 500)`,
      [bill, visit.visit, ids.dressing, abiName],
    );
    expect(await billDue(reception, visit)).toEqual(["echo"]);

    const declined = await admin.post(`/api/giniflow/stations/mo/${visit.visit}/tests-due`, {
      data: { decline: ["echo"] },
    });
    expect(declined.status(), await declined.text()).toBe(200);
    expect(await billDue(reception, visit)).toEqual([]);

    const pharmacy = await apiAs("pharmacy");
    expect((await pharmacy.get(`/api/billing/visits/${visit.visit}/tests-due`)).status()).toBe(403);
    await Promise.all([reception.dispose(), admin.dispose(), pharmacy.dispose()]);
  });

  test("2. on screen: opening the bill lists the due tests with when they were last done", async ({
    page,
  }) => {
    const visit = await overdueVisit("DueBillUi");
    await loginAs(page, "reception");
    const card = page.getByRole("region", { name: "Yearly tests due, not on this bill" });
    await gotoReady(page, `/giniflow/station/reception?tab=bill&visit=${visit.visit}`, () => card);
    await expect(card).toContainText("ABI");
    await expect(card).toContainText("Echo");
    await expect(card).not.toContainText("VPT");
    await expect(card).toContainText(/last done .* \(13 months ago\) · report · yearly/);
  });

  test("3. on screen: the card still shows when every bill on the visit is final", async ({
    page,
  }) => {
    const visit = await overdueVisit("DueBillFinal");
    const bill = (
      await query(`INSERT INTO bills (patient_id, visit_id) VALUES ($1, $2) RETURNING id`, [
        visit.patient,
        visit.visit,
      ])
    ).rows[0].id;
    bills.push(bill);
    await query(
      `INSERT INTO bill_lines (bill_id, visit_id, line_no, service_item_id, bill_name, quantity, rate,
                               listed_actual, actual_amount, taxable, patient_payable)
       VALUES ($1, $2, 1, $3, 'Dressing', 1, 500, 500, 500, 500, 500)`,
      [bill, visit.visit, ids.dressing],
    );
    await query(
      `UPDATE bills SET status = 'final', bill_no = $2, series = 'G151', fy = $3, finalised_at = NOW()
        WHERE id = $1`,
      [bill, `G151-${tag}`, ids.fy],
    );

    await loginAs(page, "reception");
    const card = page.getByRole("region", { name: "Yearly tests due, not on this bill" });
    await gotoReady(page, `/giniflow/station/reception?tab=bill&visit=${visit.visit}`, () => card);
    await expect(page.getByText("All bills on this visit are final")).toBeVisible();
    await expect(card).toContainText("ABI");
    await expect(card).toContainText("Echo");
  });
});
