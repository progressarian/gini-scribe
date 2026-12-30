import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const URL = "/giniflow/station/lab/processing";
const PICTURES = /\p{Emoji_Presentation}|\uFE0F|[▶⏸✓✕↩🗑]/u;
const ORDERS = [
  ["sample_collected", ["HbA1c"]],
  ["sample_sent", ["Lipid Profile", "TSH"]],
  ["sample_received", ["Creatinine, Serum"]],
  [
    "processing",
    [
      "Complete Blood Count with Peripheral Smear Examination",
      "Vitamin D 25-Hydroxy",
      "Vitamin B12",
      "Urine Albumin Creatinine Ratio",
      "Liver Function Test",
    ],
  ],
  ["results_ready", ["Ferritin"]],
  ["uploaded", ["Free T4"]],
];
const nameFor = (status) => `P4 Q${status.replace(/_/g, "")} ${tag}`;
const shot = (page, name) =>
  process.env.E2E_SHOTS && page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` });
let ids;

async function atTheFloor(label) {
  const made = await extraVisit(ids, label, { healthray: false });
  await query(`DELETE FROM giniflow_visit_events WHERE visit_id = $1`, [made.visit]);
  await query(
    `INSERT INTO giniflow_visit_events (visit_id, status, actor_role, occurred_at)
     VALUES ($1, 'checked_in', 'reception', now() - interval '130 minutes'),
            ($1, 'vitals_done', 'vitals', now() - interval '125 minutes')`,
    [made.visit],
  );
  await query(`UPDATE giniflow_visits SET current_status = 'vitals_done' WHERE id = $1`, [
    made.visit,
  ]);
  return made;
}

async function labOrder(status, tests) {
  const { visit } = await atTheFloor(`Q${status.replace(/_/g, "")}`);
  const order = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, amount_total,
                                      amount_paid, sample_status, kind, created_at)
     VALUES ($1, 'today', 'paid', 500, 500, $2, 'lab', now() - interval '95 minutes')
     RETURNING id`,
    [visit, status],
  );
  for (const name of tests) {
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name, price) VALUES ($1, $2, 100)`,
      [order.id, name],
    );
  }
}

async function labCase() {
  const made = await atTheFloor("Qcase");
  await query(
    `INSERT INTO lab_cases (case_no, patient_case_no, case_uid, lab_case_id, patient_id,
                            appointment_id, test_names, case_date, case_status, raw_list_json)
     VALUES ($1, 'G' || $1, $1, $2, $3, $4, $5, $6::date, 'Registered', '{}'::jsonb)`,
    [`G178-${tag}`, 178001, made.patient, made.appointment, ["HbA1c", "Lipid Profile"], ids.day],
  );
  await query(
    `INSERT INTO giniflow_lab_case_actions (case_no, action, actor_role)
     VALUES ($1, 'sample_taken', 'lab'), ($1, 'sample_received', 'lab_admin')`,
    [`G178-${tag}`],
  );
}

const rows = (page) => page.locator(".lab-pt").filter({ hasText: tag });
const open = async (page, role = "lab_admin") => {
  await loginAs(page, role);
  await gotoReady(page, URL, () => rows(page).first());
};

test.describe.serial("G178 the lab processing screen", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    for (const [status, tests] of ORDERS) await labOrder(status, tests);
    await labCase();
  });

  test.afterAll(async () => {
    await query(`DELETE FROM giniflow_lab_case_actions WHERE case_no = $1`, [`G178-${tag}`]);
    await query(`DELETE FROM lab_cases WHERE case_no = $1`, [`G178-${tag}`]);
    await tearDown(ids);
  });

  test("1. every stage shows its patients, with icons and no emoji", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page);
    await expect(rows(page)).toHaveCount(ORDERS.length + 1);
    await expect(page.locator(".lab-tile svg")).toHaveCount(8);
    expect(await page.locator(".lab-room .inner").innerText()).not.toMatch(PICTURES);
    await shot(page, "queue");
    await page.locator(".lab-room .scroll").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await shot(page, "queue-bottom");
  });

  test("2. a stage tile filters the queue, a second press and All bring it back", async ({
    page,
  }) => {
    await open(page);
    const tiles = page.getByRole("group", { name: "Filter the lab queue" });
    const processing = tiles.getByRole("button", { name: /^Processing/ });
    await processing.click();
    await expect(processing).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(nameFor("processing"));
    await processing.click();
    await expect(rows(page)).toHaveCount(ORDERS.length + 1);
    await tiles.getByRole("button", { name: /^Uploaded/ }).click();
    await expect(rows(page)).toHaveCount(1);
    await tiles.getByRole("button", { name: /^All/ }).click();
    await expect(rows(page)).toHaveCount(ORDERS.length + 1);
  });

  test("3. the keyboard opens a patient and Escape returns to the row", async ({ page }) => {
    await open(page);
    const patient = page.getByRole("button", { name: nameFor("processing"), exact: true });
    await patient.focus();
    await page.keyboard.press("Enter");
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane).toContainText("Tests ordered");
    await shot(page, "pane-order");
    const head = pane.locator(".lab-sec-head");
    const buttons = () =>
      head.getByRole("button").evaluateAll((all) => all.map((b) => b.getBoundingClientRect()));
    const wide = await buttons();
    for (let i = 1; i < wide.length; i += 1)
      expect(wide[i].left - wide[i - 1].right).toBeLessThanOrEqual(9);
    const size = page.viewportSize();
    await page.setViewportSize({ width: 360, height: 780 });
    await head.scrollIntoViewIfNeeded();
    for (const box of await buttons()) expect(box.right).toBeLessThanOrEqual(360);
    await shot(page, "pane-order-phone");
    await page.setViewportSize(size);
    expect(await pane.locator(".dp-head").innerText()).not.toMatch(PICTURES);
    await page.keyboard.press("Escape");
    await expect(pane).toHaveCount(0);
    await expect(patient).toBeFocused();
  });

  test("4. a hospital case opens from its row", async ({ page }) => {
    await open(page);
    await rows(page)
      .filter({ hasText: `Qcase ${tag}` })
      .click();
    const pane = page.getByRole("dialog", { name: "Hospital lab cases" });
    await expect(pane).toContainText(`Lab no. GG178-${tag}`);
    await expect(pane.getByRole("button", { name: "Start processing" })).toBeVisible();
    await shot(page, "pane-case");
  });

  test("4b. on a small screen the tests run full width under the button", async ({ page }) => {
    await open(page);
    for (const width of [360, 600, 768, 900]) {
      await page.setViewportSize({ width, height: 900 });
      const row = rows(page).filter({ hasText: nameFor("sample_sent") });
      const button = row.getByRole("button", { name: "Mark sample received" });
      await button.scrollIntoViewIfNeeded();
      const card = await row.boundingBox();
      const action = await button.boundingBox();
      const tests = await row.locator(".pc-tests").boundingBox();
      expect(tests.y, `${width}px`).toBeGreaterThanOrEqual(action.y + action.height);
      expect(tests.x + tests.width, `${width}px`).toBeGreaterThan(card.x + card.width - 20);
      expect(action.x + action.width, `${width}px`).toBeLessThanOrEqual(card.x + card.width);
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await button.click({ trial: true });
      await shot(page, `queue-${width}`);
    }
  });

  test("5. receiving a sample from its row moves it on without opening the pane", async ({
    page,
  }) => {
    await open(page);
    const row = rows(page).filter({ hasText: nameFor("sample_sent") });
    await row.getByRole("button", { name: "Mark sample received" }).click();
    await expect(page.locator(".toast.show")).toContainText("sample received");
    await expect(row.getByRole("button", { name: "Start processing" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("6. a search with no match says so and can be cleared", async ({ page }) => {
    await open(page);
    await page.getByRole("textbox", { name: /Search lab patients/ }).fill("zzzznobody");
    await expect(page.getByText("Nobody matches “zzzznobody” today.")).toBeVisible();
    await shot(page, "no-match");
    await page.getByRole("button", { name: "Clear search" }).last().click();
    await expect(rows(page)).toHaveCount(ORDERS.length + 1);
  });

  test("7. a failed load shows a retry", async ({ page }) => {
    await loginAs(page, "lab_admin");
    let fail = true;
    await page.route("**/api/giniflow/stations/lab/queue*", (route) =>
      fail ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback(),
    );
    await page.goto(URL);
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible({ timeout: 30000 });
    fail = false;
    await retry.click();
    await expect(rows(page).first()).toBeVisible();
  });

  test("8. the phone layout does not scroll sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const wider = await page
      .locator(".lab-room .scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wider).toBeLessThanOrEqual(0);
    await shot(page, "phone");
    await rows(page).first().scrollIntoViewIfNeeded();
    await shot(page, "phone-rows");
  });

  test("9. the tabs stay on one line and scroll sideways to the chosen one", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 800 });
    await open(page);
    const tabs = page.getByRole("tablist", { name: "Lab work" });
    const size = await tabs.evaluate((el) => ({
      hidden: el.scrollWidth - el.clientWidth,
      height: el.clientHeight,
    }));
    expect(size.hidden).toBeGreaterThan(0);
    expect(size.height).toBeLessThan(60);
    await shot(page, "tabs");
    await page.goto(`${URL}?view=analyzer`);
    const last = tabs.getByRole("tab", { name: /Analyzer results/ });
    await expect(last).toHaveAttribute("aria-selected", "true");
    await expect(last).toBeInViewport({ ratio: 0.95 });
    await shot(page, "tabs-end");
  });

  test("10. the stage tiles stay on one line and scroll sideways with a very thin bar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 800 });
    await open(page);
    const tiles = page.getByRole("group", { name: "Filter the lab queue" });
    const size = await tiles.evaluate((el) => ({
      hidden: el.scrollWidth - el.clientWidth,
      rows: new Set([...el.children].map((tile) => tile.offsetTop)).size,
      bar: getComputedStyle(el, "::-webkit-scrollbar").height,
    }));
    expect(size.hidden).toBeGreaterThan(0);
    expect(size.rows).toBe(1);
    expect(size.bar).toBe("3px");
    const uploaded = tiles.getByRole("button", { name: /^Uploaded/ });
    await uploaded.click();
    await expect(uploaded).toHaveAttribute("aria-pressed", "true");
    await expect(uploaded).toBeInViewport({ ratio: 0.95 });
    await shot(page, "tiles");
  });

  test("11. the upload comes first and the lab number is on the pane and the card", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const labNo = `L${tag}`;
    const order = await one(
      `SELECT o.id FROM giniflow_lab_orders o
         JOIN giniflow_visits v ON v.id = o.visit_id JOIN patients p ON p.id = v.patient_id
        WHERE p.name = $1`,
      [nameFor("results_ready")],
    );
    await query(`UPDATE giniflow_lab_orders SET case_no = $2 WHERE id = $1`, [order.id, labNo]);
    await open(page);
    const row = rows(page).filter({ hasText: nameFor("results_ready") });
    await expect(row).toContainText(`Lab no. ${labNo}`);
    await expect(rows(page).filter({ hasText: `Qcase ${tag}` })).toContainText(
      `Lab no. GG178-${tag}`,
    );
    await shot(page, "cards-number");
    await page.getByRole("button", { name: nameFor("results_ready"), exact: true }).click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane.locator(".dp-head")).toContainText(`Lab no. ${labNo}`);
    await expect(pane.locator(".dp-sec-title").first()).toContainText("Upload report");
    await expect(pane.getByRole("button", { name: /Tap or drop/ })).toBeInViewport();
    await expect(pane.getByText("Enter results", { exact: true })).toBeVisible();
    await shot(page, "pane-upload");
  });

  test("12. opening the labels gives the order its number without a reload", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: nameFor("processing"), exact: true }).click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane.locator(".dp-head")).toContainText("Lab no. is given when");
    await pane.getByRole("button", { name: "Print labels" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Print sample labels" });
    await expect(dialog).toContainText(/Case L\d+/);
    const given = (await dialog.locator(".lbl-print__case").innerText()).replace("Case ", "");
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(rows(page).filter({ hasText: nameFor("processing") })).toContainText(
      `Lab no. ${given}`,
    );
  });

  test("13. a file chosen at the top is sent for the right order", async ({ page }) => {
    let sent = null;
    await page.route("**/api/giniflow/stations/lab/**", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent = { url: route.request().url(), body: route.request().postDataJSON() };
      return route.fulfill({ status: 503, json: { error: "Storage is off in tests" } });
    });
    await open(page);
    const order = await one(`SELECT id FROM giniflow_lab_orders WHERE case_no = $1`, [`L${tag}`]);
    await page.getByRole("button", { name: nameFor("results_ready"), exact: true }).click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    const chooser = page.waitForEvent("filechooser");
    await pane.getByRole("button", { name: /Tap or drop/ }).click();
    await (
      await chooser
    ).setFiles({
      name: "report.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4"),
    });
    await expect.poll(() => sent).not.toBeNull();
    expect(`${sent.url} ${JSON.stringify(sent.body)}`).toContain(order.id);
    expect(JSON.stringify(sent.body)).toContain("report.pdf");
  });

  test("14. a hospital case has its upload first too", async ({ page }) => {
    await query(
      `INSERT INTO giniflow_lab_case_actions (case_no, action, actor_role)
       VALUES ($1, 'processing', 'lab_admin'), ($1, 'results_ready', 'lab_admin')`,
      [`G178-${tag}`],
    );
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page);
    await page.getByRole("button", { name: `P4 Qcase ${tag}`, exact: true }).click();
    const pane = page.getByRole("dialog", { name: "Hospital lab cases" });
    await expect(pane.locator(".dp-head")).toContainText(`Lab no. GG178-${tag}`);
    await expect(pane.getByRole("button", { name: /Tap or drop/ })).toBeInViewport({ ratio: 1 });
    await expect(pane.getByRole("heading").first()).toContainText("Upload report");
    await shot(page, "pane-case-upload");
  });

  test("15. the queue is searched by lab number, tube, Health ID and phone", async () => {
    const api = await apiAs("lab_admin");
    const name = nameFor("processing");
    const labNo = `LS${tag}`;
    const healthId = `HID-${tag}`;
    const { id, patient } = await one(
      `SELECT o.id, p.id AS patient FROM giniflow_lab_orders o
         JOIN giniflow_visits v ON v.id = o.visit_id JOIN patients p ON p.id = v.patient_id
        WHERE p.name = $1`,
      [name],
    );
    await query(`UPDATE giniflow_lab_orders SET case_no = $2 WHERE id = $1`, [id, labNo]);
    await query(`UPDATE patients SET health_id = $2, phone = '+91 98765 01234' WHERE id = $1`, [
      patient,
      healthId,
    ]);
    await query(
      `INSERT INTO giniflow_lab_samples (accession_no, case_no, source, lab_order_id, sample_type_id)
       SELECT $1, $2, 'floor_order', $3, id FROM lab_sample_types WHERE suffix = 'S'`,
      [`${labNo}-S`, labNo, id],
    );
    const found = async (q) => {
      const response = await api.get(
        `/api/giniflow/stations/lab/queue?room=processing&q=${encodeURIComponent(q)}`,
      );
      expect(response.status()).toBe(200);
      return (await response.json()).processing.map((row) => row.name);
    };
    for (const q of [labNo, `${labNo}-S`, healthId, "9876501234", "+91 98765 01234"]) {
      expect(await found(q), q).toEqual([name]);
    }
    expect(await found(`${labNo}-X`)).toEqual([]);
    await api.dispose();
  });

  test("16. details close for good when the patient leaves the filtered list", async ({ page }) => {
    const name = nameFor("processing");
    await loginAs(page, "lab_admin");
    await page.goto("/giniflow/station/lab/processing");
    const tiles = page.getByRole("group", { name: "Filter the lab queue" });
    await tiles.getByRole("button", { name: /^Processing/ }).click();
    await page.getByRole("button", { name, exact: true }).click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane).toBeVisible();
    await page.route(/stations\/lab\/queue.*group=processing/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, processing: body.processing.filter((order) => order.name !== name) },
      });
    });
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await expect(pane).toHaveCount(0);
    await tiles.getByRole("button", { name: /^All/ }).click();
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    await expect(pane).toHaveCount(0);
  });

  test("17. a hospital case takes values while processing, and undo asks first", async ({
    page,
  }) => {
    const caseNo = `G178-${tag}`;
    const steps = async () =>
      (
        await query(`SELECT action FROM giniflow_lab_case_actions WHERE case_no = $1`, [caseNo])
      ).rows.map((row) => row.action);
    await query(
      `DELETE FROM giniflow_lab_case_actions WHERE case_no = $1 AND action = 'results_ready'`,
      [caseNo],
    );
    await query(
      `INSERT INTO giniflow_lab_case_actions (case_no, action, actor_role)
       VALUES ($1, 'processing', 'lab_admin') ON CONFLICT DO NOTHING`,
      [caseNo],
    );
    await open(page);
    await page.getByRole("button", { name: `P4 Qcase ${tag}`, exact: true }).click();
    const pane = page.getByRole("dialog", { name: "Hospital lab cases" });
    await expect(pane.getByRole("heading", { name: /Enter results/ })).toBeVisible();
    await expect(pane.getByRole("button", { name: /Tap or drop/ })).toHaveCount(0);

    await pane.getByRole("button", { name: "Sample received", exact: true }).click();
    await expect(page.getByText("Sample received, Processing", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Keep", exact: true }).click();
    expect(await steps()).toContain("processing");

    await pane.getByRole("button", { name: "Sample received", exact: true }).click();
    await page.getByRole("button", { name: "Undo these steps" }).click();
    await expect.poll(steps).toEqual(["sample_taken"]);
  });

  test("18. removing a hospital report takes Results ready back", async () => {
    const caseNo = `G178-${tag}`;
    const visit = () =>
      one(
        `SELECT v.results_status FROM giniflow_visits v
           JOIN lab_cases lc ON lc.patient_id = v.patient_id AND lc.case_date = v.visit_date
          WHERE lc.case_no = $1`,
        [caseNo],
      );
    await query(`UPDATE lab_cases SET pdf_storage_path = 'g178/report.pdf' WHERE case_no = $1`, [
      caseNo,
    ]);
    await query(
      `UPDATE giniflow_visits v SET results_status = 'ready' FROM lab_cases lc
        WHERE lc.case_no = $1 AND v.patient_id = lc.patient_id AND v.visit_date = lc.case_date`,
      [caseNo],
    );
    const api = await apiAs("lab_admin");
    const response = await api.delete(`/api/giniflow/stations/lab/case/${caseNo}/report`);
    expect(response.ok(), await response.text()).toBe(true);
    await api.dispose();
    expect((await visit()).results_status).toBe("none");
  });

  test("tests done counts finished tests and keeps the whole day under a stage filter", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await open(page);
    await page.getByRole("textbox", { name: /Search lab patients/ }).fill(tag);
    await expect(rows(page)).toHaveCount(ORDERS.length + 1);
    const tile = page.locator(".lab-tile").filter({ hasText: "Tests done" });
    const listed = ORDERS.reduce((sum, [, tests]) => sum + tests.length, 2);
    await expect(tile).toContainText(`of ${listed} tests`);
    await expect(tile.locator(".sv")).toHaveText("0");
    await query(
      `UPDATE giniflow_lab_orders o SET report_file_url = 'e2e/g178.pdf'
         FROM giniflow_visits v JOIN patients p ON p.id = v.patient_id
        WHERE v.id = o.visit_id AND p.name = $1`,
      [nameFor("uploaded")],
    );
    await page.reload();
    await page.getByRole("textbox", { name: /Search lab patients/ }).fill(tag);
    await expect(tile.locator(".sv")).toHaveText("1");
    await expect(page.locator(".lab-pill").filter({ hasText: "— result in" })).toHaveCount(1);
    await shot(page, "tests-done");
    await page
      .getByRole("group", { name: "Filter the lab queue" })
      .getByRole("button", { name: /^Processing/ })
      .click();
    await expect(rows(page)).toHaveCount(1);
    await expect(tile).toContainText(`of ${listed} tests`);
    await expect(tile.locator(".sv")).toHaveText("1");
  });
});
