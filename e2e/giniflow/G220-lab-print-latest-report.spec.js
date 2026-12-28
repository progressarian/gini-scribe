import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { USERS } from "../fixtures/data.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { startLocalStorage } from "../manual/localStorage.mjs";
import { STORAGE_PORT } from "../manual/labState.mjs";

process.env.SUPABASE_URL = `http://127.0.0.1:${STORAGE_PORT}`;
process.env.SUPABASE_SERVICE_KEY = "local-storage-stub";
const files = await import("../../server/services/giniflow/labAttachments.js");
const mo = await import("../../server/services/giniflow/moStation.js");

const db = getPool();
const tag = newTag();
const PDF = Buffer.from("%PDF-1.4 test").toString("base64");
let ids;
let storage;

async function doneOrder(name, { paid = true } = {}) {
  const { visit } = await extraVisit(ids, name);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
     VALUES ($1, 'checked_in', 'reception')`,
    [visit],
  );
  await mo.orderTests(
    visit,
    { urgency: "today", tests: [ids.hba1cName], actorId: USERS.admin.id },
    db,
  );
  const { id } = await one(
    `UPDATE giniflow_lab_orders SET payment_status = 'paid', amount_paid = amount_total,
            sample_status = 'processing' WHERE visit_id = $1 AND kind = 'lab' RETURNING id`,
    [visit],
  );
  const finish = () =>
    query(
      `UPDATE giniflow_lab_orders SET sample_status = 'uploaded', uploaded_at = NOW(),
              payment_status = $2 WHERE id = $1`,
      [id, paid ? "paid" : "pending"],
    );
  return { id, visit, finish };
}

const add = async (ref, fileName, minutesAgo) => {
  const { documentId } = await files.addAttachment(
    {
      kind: "order",
      ref,
      side: "inhouse",
      can: { inhouse: true, outside: true },
      base64: PDF,
      fileName,
      actorId: USERS.lab_admin.id,
    },
    db,
  );
  await query(`UPDATE documents SET created_at = NOW() - $2 * interval '1 minute' WHERE id = $1`, [
    documentId,
    minutesAgo,
  ]);
  return documentId;
};

const typeValue = ({ id, visit }, minutesAgo) =>
  query(
    `INSERT INTO lab_results (patient_id, lab_order_id, test_name, result, unit, source, created_at)
     SELECT patient_id, $1, 'G220 HbA1c', 6.1, '%', 'giniflow_typed',
            NOW() - $3 * interval '1 minute'
       FROM giniflow_visits WHERE id = $2`,
    [id, visit, minutesAgo],
  );

const openQueue = async (page, role = "lab_admin") => {
  await loginAs(page, role);
  await page.goto("/giniflow/station/lab/processing");
};

const cardOf = (page, name) =>
  page
    .locator(".lab-pt")
    .filter({ hasText: `P4 ${name} ${tag}` })
    .first();

const printButton = (page, name) =>
  cardOf(page, name).getByRole("button", { name: /^Print latest report of/ });

test.describe("G220 a finished lab card prints its latest report", () => {
  test.beforeAll(async () => {
    storage = await startLocalStorage();
    ids = await setUp(tag);
  });
  test.afterAll(async () => {
    await query(`DELETE FROM lab_results WHERE test_name = 'G220 HbA1c'`);
    await tearDown(ids);
    await new Promise((resolve) => storage.close(resolve));
  });

  test("1. of three uploaded files only the newest opens, ready to print", async ({ page }) => {
    const order = await doneOrder("PrintThree");
    await add(order.id, "newest.pdf", 1);
    await add(order.id, "oldest.pdf", 90);
    await add(order.id, "middle.pdf", 30);
    await order.finish();
    await openQueue(page);
    const button = printButton(page, "PrintThree");
    await expect(button).toBeVisible();
    if (process.env.E2E_SHOTS)
      await cardOf(page, "PrintThree").screenshot({
        path: `${process.env.E2E_SHOTS}/print-card.png`,
      });
    await button.click();
    const viewer = page.getByRole("dialog", { name: /newest\.pdf/ });
    await expect(viewer).toContainText(`P4 PrintThree ${tag}`);
    await expect(viewer.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
  });

  test("2. typed results newer than the file print instead, and older ones do not", async ({
    page,
  }) => {
    const typed = await doneOrder("PrintTyped");
    await add(typed.id, "before.pdf", 60);
    await typeValue(typed, 5);
    await typed.finish();
    const scanned = await doneOrder("PrintScan");
    await typeValue(scanned, 60);
    await add(scanned.id, "after.pdf", 5);
    await scanned.finish();
    await openQueue(page);
    const pdf = page.waitForResponse((r) => r.url().includes(`${typed.id}/results/report.pdf`));
    await printButton(page, "PrintTyped").click();
    expect((await pdf).status()).toBe(200);
    const viewer = page.getByRole("dialog", { name: /^Lab report/ });
    await expect(viewer.getByRole("button", { name: "Print", exact: true })).toBeVisible();
    await viewer.getByRole("button", { name: "Close", exact: true }).click();
    await printButton(page, "PrintScan").click();
    await expect(page.getByRole("dialog", { name: /after\.pdf/ })).toBeVisible();
  });

  test("3. no button while the payment holds the report, or before the result is in", async ({
    page,
  }) => {
    const held = await doneOrder("PrintHeld", { paid: false });
    await add(held.id, "held.pdf", 1);
    await held.finish();
    await doneOrder("PrintEarly");
    await openQueue(page);
    for (const name of ["PrintHeld", "PrintEarly"]) {
      await expect(cardOf(page, name)).toBeVisible();
      await expect(printButton(page, name)).toHaveCount(0);
    }
    const api = await apiAs("reception");
    const path = `/api/giniflow/stations/lab/attachments/order/${held.id}`;
    expect((await api.get(path)).status()).toBe(403);
    await api.dispose();
  });
});
