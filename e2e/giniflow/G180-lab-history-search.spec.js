import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const digits = String(parseInt(tag, 16)).padStart(8, "0");
const PHONE = `98${digits}`;
const REF_NO = `P_${digits}`;
const NAME = `P4 Hist ${tag}`;
const FILE_NO = `F4Hist-${tag}`;
const URL = "/giniflow/station/lab/processing";
const HISTORY = "/api/giniflow/stations/lab/history";
const OLD_REPORT = `Old thyroid report ${tag}`;
let ids;
let made;

const card = (page) => page.locator(".lab-pt").filter({ hasText: NAME });
const searchBox = (page) => page.getByRole("textbox", { name: "Search lab patients on all dates" });

test.describe.serial("G180 finished lab cards and the all-dates patient search", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    made = await extraVisit(ids, "Hist", { healthray: false });
    await query(`UPDATE patients SET phone = $2, ref_no = $3, health_id = $4 WHERE id = $1`, [
      made.patient,
      PHONE,
      REF_NO,
      `HID-${tag}`,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [made.visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
      made.visit,
    ]);
    const order = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                        amount_paid, sample_status, kind, uploaded_at)
       VALUES ($1, 'today', 'paid', 500, 500, 'uploaded', 'lab', now() - interval '5 hours')
       RETURNING id`,
      [made.visit],
    );
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price)
       VALUES ($1, 'HbA1c', 100), ($1, 'TSH', 100)`,
      [order.id],
    );
    await query(
      `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, actor_role, occurred_at)
       VALUES ($1, 'sample', 'sample_collected', 'lab', now() - interval '8 hours'),
              ($1, 'sample', 'results_ready', 'lab_admin', now() - interval '6 hours 15 minutes'),
              ($1, 'sample', 'uploaded', 'lab_admin', now() - interval '5 hours')`,
      [order.id],
    );
    await query(
      `INSERT INTO documents (patient_id, doc_type, title, file_name, storage_path, doc_date)
       VALUES ($1, 'lab_report', $2, 'old.pdf', $3, '2025-03-04')`,
      [made.patient, OLD_REPORT, `g180/${tag}.pdf`],
    );
  });

  test.afterAll(async () => {
    await query(`DELETE FROM documents WHERE storage_path = $1`, [`g180/${tag}.pdf`]);
    await tearDown(ids);
  });

  test("1. a finished card shows the fixed collection to result time", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, URL, () => card(page));
    await expect(card(page).locator(".lab-pt__wait")).toHaveText(/1h 45m\s*collection to result/);
    await expect(card(page)).not.toContainText("Health ID");
    await expect(card(page)).toContainText(FILE_NO);
  });

  test("2. one button on the section hides and shows every test status", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, URL, () => card(page));
    const section = page.getByRole("region", { name: /Reports uploaded/ });
    await expect(card(page).locator(".pc-tests")).toBeVisible();
    await expect(card(page).getByRole("button", { name: /test status/ })).toHaveCount(0);
    await section.getByRole("button", { name: "Hide test status" }).click();
    await expect(section.locator(".pc-tests")).toHaveCount(0);
    await expect(card(page)).toContainText("2 tests");
    await section.getByRole("button", { name: "Show test status" }).click();
    await expect(card(page).locator(".pc-tests")).toBeVisible();
  });

  test("3. file number, ref no, name and phone all find the patient", async () => {
    const api = await apiAs("lab_admin");
    for (const q of [FILE_NO, REF_NO, NAME, PHONE, `+91 ${PHONE}`]) {
      const response = await api.get(`${HISTORY}/search?q=${encodeURIComponent(q)}`);
      expect(response.status(), q).toBe(200);
      const { patients } = await response.json();
      expect(
        patients.map(({ id, records }) => ({ id, records })),
        q,
      ).toEqual([{ id: made.patient, records: 2 }]);
    }
    await api.dispose();
  });

  test("4. another date still finds the patient and the old report", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await gotoReady(page, `${URL}?date=2026-01-05`, () => searchBox(page));
    await searchBox(page).fill(REF_NO);
    const records = page.locator(".lab-hist__rec");
    await expect(records).toHaveCount(2);
    await expect(records.first()).toContainText("HbA1c · TSH");
    await expect(records.first()).toContainText("1h 45m collection to result");
    const old = records.filter({ hasText: OLD_REPORT });
    await expect(old).toContainText("04/Mar/2025");
    await old.getByRole("button", { name: "View report" }).click();
    await expect(page.getByText(`${OLD_REPORT} — ${NAME} (${FILE_NO})`)).toBeVisible();
  });

  test("5. blocked patients and other roles are kept out", async () => {
    const reception = await apiAs("reception");
    expect((await reception.get(`${HISTORY}/search?q=${REF_NO}`)).status()).toBe(403);
    expect((await reception.get(`${HISTORY}/patient/${made.patient}`)).status()).toBe(403);
    await reception.dispose();
    await query(`UPDATE patients SET is_blocked = TRUE WHERE id = $1`, [made.patient]);
    const api = await apiAs("lab_admin");
    const found = await (await api.get(`${HISTORY}/search?q=${REF_NO}`)).json();
    expect(found.patients).toEqual([]);
    expect((await api.get(`${HISTORY}/patient/${made.patient}`)).status()).toBe(404);
    await api.dispose();
    await query(`UPDATE patients SET is_blocked = FALSE WHERE id = $1`, [made.patient]);
  });

  test("6. opening a history is written to the access log", async () => {
    await expect
      .poll(
        async () =>
          (
            await one(
              `SELECT count(*)::int AS n FROM patient_access_log
                WHERE patient_id = $1 AND section = 'labs'`,
              [made.patient],
            )
          ).n,
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0);
  });
});
