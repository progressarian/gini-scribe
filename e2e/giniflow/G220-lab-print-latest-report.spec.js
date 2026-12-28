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

const openQueue = async (page, role = "lab_admin", room = "processing") => {
  await loginAs(page, role);
  await page.goto(`/giniflow/station/lab/${room}`);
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

  test("4. the collection room prints a finished report, typed or uploaded", async ({ page }) => {
    const typed = await doneOrder("RoomTyped");
    await typeValue(typed, 5);
    await typed.finish();
    const scanned = await doneOrder("RoomScan");
    await add(scanned.id, "room.pdf", 5);
    await scanned.finish();
    await openQueue(page, "lab", "collection");
    const pdf = page.waitForResponse((r) => r.url().includes(`${typed.id}/results/report.pdf`));
    await printButton(page, "RoomTyped").click();
    expect((await pdf).status()).toBe(200);
    const viewer = page.getByRole("dialog", { name: /^Lab report/ });
    await expect(viewer.getByRole("button", { name: "Print", exact: true })).toBeVisible();
    await viewer.getByRole("button", { name: "Close", exact: true }).click();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/collection.png`, fullPage: true });
    await printButton(page, "RoomScan").click();
    await expect(page.getByRole("dialog", { name: /room\.pdf/ })).toBeVisible();
  });

  test("5. the collection room cannot print an unpaid or unfinished report", async ({ page }) => {
    const held = await doneOrder("RoomHeld", { paid: false });
    await typeValue(held, 5);
    await held.finish();
    const early = await doneOrder("RoomEarly");
    await typeValue(early, 5);
    await openQueue(page, "lab", "collection");
    for (const name of ["RoomHeld", "RoomEarly"]) {
      await expect(cardOf(page, name)).toBeVisible();
      await expect(printButton(page, name)).toHaveCount(0);
    }
    const reportPath = (id) => `/api/giniflow/lab/${id}/results/report.pdf`;
    const collector = await apiAs("lab");
    expect((await collector.get(reportPath(held.id))).status()).toBe(409);
    expect((await collector.get(reportPath(early.id))).status()).toBe(409);
    await collector.dispose();
    const nurse = await apiAs("nurse");
    expect((await nurse.get(reportPath(early.id))).status()).toBe(403);
    await nurse.dispose();
  });

  test("6. the collection room sees every report of a patient and prints any of them", async ({
    page,
  }) => {
    const order = await doneOrder("RoomMany");
    await add(order.id, "first.pdf", 90);
    await add(order.id, "second.pdf", 30);
    await typeValue(order, 5);
    await order.finish();
    await openQueue(page, "lab", "collection");
    await cardOf(page, "RoomMany")
      .getByRole("button", { name: /^See all reports of/ })
      .click();
    const rows = page.getByRole("list", { name: "All reports" }).getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Lab report");
    await expect(rows.nth(1)).toContainText("second.pdf");
    await expect(rows.nth(2)).toContainText("first.pdf");
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/all-reports.png` });
    await rows
      .nth(2)
      .getByRole("button", { name: /^Print/ })
      .click();
    const file = page.getByRole("dialog", { name: /first\.pdf/ });
    await expect(file).toContainText(`P4 RoomMany ${tag}`);
    await file.getByRole("button", { name: "Close", exact: true }).click();
    const pdf = page.waitForResponse((r) => r.url().includes(`${order.id}/results/report.pdf`));
    await rows
      .nth(0)
      .getByRole("button", { name: /^Print/ })
      .click();
    expect((await pdf).status()).toBe(200);
    const typed = page.getByRole("dialog", { name: /^Lab report/ });
    await expect(typed.getByRole("button", { name: "Print", exact: true })).toBeVisible();
    await typed.getByRole("button", { name: "Close", exact: true }).click();
    await expect(rows).toHaveCount(3);
  });

  test("7. an approved report is listed once, and its earlier version is marked", async ({
    page,
  }) => {
    const order = await doneOrder("RoomOnce");
    await typeValue(order, 20);
    const saveDoc = async (title, source, path, minutesAgo) =>
      (
        await one(
          `INSERT INTO documents (patient_id, doc_type, title, file_name, storage_path, mime_type,
                                  source, created_at)
           SELECT patient_id, 'lab_report', $2::text, $2::text || '.pdf', $3, 'application/pdf', $4,
                  NOW() - $5 * interval '1 minute'
             FROM giniflow_visits WHERE id = $1 RETURNING id`,
          [order.visit, title, path, source, minutesAgo],
        )
      ).id;
    const copies = `giniflow/lab-prints/${order.id}`;
    await saveDoc("G220 old copy", "scribe_lab_print", `${copies}/old.pdf`, 60);
    await saveDoc("G220 same copy", "scribe_lab_print", `${copies}/same.pdf`, 9);
    const issued = await saveDoc("G220 issued", "scribe_lab", `g220/${order.id}.pdf`, 10);
    await query(
      `INSERT INTO lab_reports (patient_id, lab_order_id, version, fingerprint, snapshot,
                                document_id, storage_path, verified_at)
       SELECT patient_id, $2, 1, 'g220', '{}'::jsonb, $3, 'g220', NOW() - interval '10 minutes'
         FROM giniflow_visits WHERE id = $1`,
      [order.visit, order.id, issued],
    );
    await order.finish();
    await openQueue(page, "lab", "collection");
    const openList = () =>
      cardOf(page, "RoomOnce")
        .getByRole("button", { name: /^See all reports of/ })
        .click();
    await openList();
    const rows = page.getByRole("list", { name: "All reports" }).getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("G220 issued");
    await expect(rows.nth(1)).toContainText("G220 old copy");
    await expect(rows.nth(1)).toContainText("Earlier version");
    await expect(page.getByText("G220 same copy")).toHaveCount(0);
    await typeValue(order, 1);
    await page.reload();
    await openList();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Lab report");
    await expect(rows.nth(1)).toContainText("G220 same copy");
  });

  test("8. WhatsApp is only in the side panel, opens the patient's own chat and downloads the PDF to attach", async ({
    page,
    context,
  }) => {
    const setPhone = (order, phone) =>
      query(
        `UPDATE patients SET phone = $2
          WHERE id = (SELECT patient_id FROM giniflow_visits WHERE id = $1)`,
        [order.visit, phone],
      );
    const ready = await doneOrder("ChatReady");
    await add(ready.id, "chat.pdf", 5);
    await setPhone(ready, "+91 98765 01234");
    await ready.finish();
    const typed = await doneOrder("ChatTyped");
    await typeValue(typed, 5);
    await setPhone(typed, "9876501235");
    await typed.finish();
    const noPhone = await doneOrder("ChatNoPhone");
    await add(noPhone.id, "none.pdf", 5);
    await setPhone(noPhone, "12345");
    await noPhone.finish();
    const shareLinks = () =>
      one(
        `SELECT count(*)::int AS n FROM report_share_links l
           JOIN giniflow_visits v ON v.patient_id = l.patient_id
          WHERE v.id = $1 AND l.purpose = 'share'`,
        [ready.visit],
      );
    const linksBefore = await shareLinks();
    await context.route("https://web.whatsapp.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "chat" }),
    );
    await page.addInitScript(() => {
      window.appLaunches = [];
      document.addEventListener(
        "click",
        (e) => {
          const href = e.target.closest?.("a")?.href ?? "";
          if (!href.startsWith("whatsapp:")) return;
          window.appLaunches.push(href);
          if (!sessionStorage.getItem("hasApp")) return;
          e.preventDefault();
          window.dispatchEvent(new Event("blur"));
        },
        true,
      );
    });
    await page.route(/api\/documents\/\d+\/stream$/, (route) =>
      route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4 test" }),
    );
    const pane = page.getByRole("dialog", { name: "Lab order" });
    const chatButton = pane.getByRole("button", { name: /WhatsApp/ });
    const openPane = async (name) => {
      await cardOf(page, name).getByText(`P4 ${name} ${tag}`).click();
      await expect(pane).toContainText(`P4 ${name} ${tag}`);
      await expect(chatButton).toHaveCount(1);
    };
    const closePane = async () => {
      await pane.getByRole("button", { name: "Back" }).click();
      await expect(pane).toBeHidden();
    };
    await openQueue(page);
    await expect(cardOf(page, "ChatReady").getByRole("link", { name: /^Call/ })).toHaveText(
      "+91 98765 01234",
    );
    if (process.env.E2E_SHOTS)
      await cardOf(page, "ChatReady").screenshot({
        path: `${process.env.E2E_SHOTS}/chat-card.png`,
      });
    await expect(page.locator(".lab-pt").getByRole("button", { name: /WhatsApp/ })).toHaveCount(0);
    await openPane("ChatReady");
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/chat-pane.png` });
    const sent = "Hello P4, your lab report from Gini Health is ready.";
    const launches = () => page.evaluate(() => window.appLaunches);
    const expectWebChat = async (popup) => {
      await popup.waitForURL(/^https:\/\/web\.whatsapp\.com\/send\?phone=919876501234&text=/);
      expect(new URL(popup.url()).searchParams.get("text")).toBe(sent);
      await popup.close();
      await page.bringToFront();
    };
    for (const launched of [1, 1]) {
      const [popup, download] = await Promise.all([
        page.waitForEvent("popup"),
        page.waitForEvent("download"),
        chatButton.click(),
      ]);
      expect(download.suggestedFilename()).toBe("chat.pdf");
      await expectWebChat(popup);
      expect(await launches()).toHaveLength(launched);
      await expect(chatButton).toBeEnabled();
    }

    await page.evaluate(() => sessionStorage.setItem("hasApp", "1"));
    await page.reload();
    await openPane("ChatReady");
    const [download] = await Promise.all([page.waitForEvent("download"), chatButton.click()]);
    expect(download.suggestedFilename()).toBe("chat.pdf");
    const [launchedHref, ...others] = await launches();
    expect(others).toEqual([]);
    const launchedUrl = new URL(launchedHref);
    expect(launchedUrl.searchParams.get("phone")).toBe("919876501234");
    expect(launchedUrl.searchParams.get("text")).toBe(sent);
    expect(context.pages()).toHaveLength(1);
    await expect(page.getByRole("dialog")).toHaveCount(1);
    const [fallback] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("button", { name: "Open WhatsApp Web" }).click(),
    ]);
    await expectWebChat(fallback);
    expect(await shareLinks()).toEqual(linksBefore);
    await closePane();
    await openPane("ChatTyped");
    await chatButton.click();
    await expect(page.getByText(/Approve the results first/)).toBeVisible();
    await closePane();
    await openPane("ChatNoPhone");
    await chatButton.click();
    await expect(page.getByText(/No valid mobile number is saved/)).toBeVisible();
    const room = await apiAs("lab");
    const queue = await room.get("/api/giniflow/stations/lab/queue");
    expect(await queue.text()).not.toContain("98765 01234");
    await room.dispose();
  });
});
