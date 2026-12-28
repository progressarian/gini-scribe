import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gotoReady } from "../helpers/browser.mjs";
import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { anonymousApi, apiAs, loginAs } from "../helpers/auth.mjs";
import { approveTyped } from "../helpers/labResults.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { USERS } from "../fixtures/data.mjs";
import { pdfText } from "../helpers/pdf.mjs";

process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";

const { issueLabReport, labReportState, renewLabReportQr, stopLabReportQr } =
  await import("../../server/services/lab/labReportIssue.js");
const { createShareLink, resolveShareLink } =
  await import("../../server/services/patientApp/reportLinks.js");
const { withAppBanner } = await import("../../server/routes/reportPage.js");

const uploads = [];
const realFetch = globalThis.fetch;
let patient;
let visitId;
let orderId;

const target = () => ({ orderId });
const resultsUrl = () => `/api/giniflow/lab/${orderId}/results`;
const links = async () =>
  (
    await query(
      `SELECT * FROM report_share_links WHERE patient_id = $1 AND purpose = 'print_qr'
        ORDER BY created_at`,
      [patient.id],
    )
  ).rows;
const documents = async () =>
  (await query(`SELECT * FROM documents WHERE patient_id = $1`, [patient.id])).rows;

const setResult = (value) =>
  query(`UPDATE lab_results SET result = $2 WHERE lab_order_id = $1 AND test_name = 'HbA1c'`, [
    orderId,
    value,
  ]);

async function issue() {
  const { fingerprint } = await labReportState(target());
  return issueLabReport(target(), { fingerprint, actorId: USERS.lab_admin.id });
}

test.describe.serial("G208 verified lab reports carry a QR that never expires", () => {
  test.describe.configure({ timeout: 180000 });
  test.beforeAll(async () => {
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes("/storage/v1/object/")) return realFetch(url, init);
      uploads.push(Buffer.from(init.body));
      return new Response("{}", { status: 200 });
    };
    patient = await buildPatient({ name: "Gtwosix Patient" });
    ({ id: visitId } = await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, current_status)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'checked_in') RETURNING id`,
      [patient.id],
    ));
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [visitId],
    );
    ({ id: orderId } = await one(
      `INSERT INTO giniflow_lab_orders (visit_id, ordered_by, payment_status, sample_status, kind)
       VALUES ($1, $2, 'paid', 'processing', 'lab') RETURNING id`,
      [visitId, USERS.admin.id],
    ));
    await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
      orderId,
      "HbA1c",
    ]);
    const saved = await approveTyped(orderId, [
      { testName: "HbA1c", value: 7.4, unit: "%", refRange: "4.0 - 5.6" },
    ]);
    expect(saved).toMatchObject({ approved: 1, issued: false });
    expect(saved.reportError).toBeTruthy();
  });

  test.afterAll(async () => {
    globalThis.fetch = realFetch;
    await query(`DELETE FROM report_share_links WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM lab_reports WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM patient_notifications WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM documents WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM lab_results WHERE patient_id = $1`, [patient.id]);
    await query(`DELETE FROM giniflow_visits WHERE id = $1`, [visitId]);
    await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
  });

  test("1. before Verify the print is provisional and has no link", async () => {
    const api = await apiAs("lab_admin");
    const { report } = await (await api.get(resultsUrl())).json();
    expect(report).toMatchObject({ status: "provisional", issuable: true, qrActive: false });
    const pdf = await api.get(`${resultsUrl()}/report.pdf`);
    expect(pdf.status()).toBe(200);
    const text = await pdfText(await pdf.body());
    expect(text).toContain("Not valid until verified");
    expect(text).not.toContain("Scan to see");
    expect(await links()).toEqual([]);
    await api.dispose();
  });

  test("2. only the lab admin and admin may verify", async () => {
    const { fingerprint } = await labReportState(target());
    for (const role of ["lab", "nurse", "reception"]) {
      const api = await apiAs(role);
      const res = await api.post(`${resultsUrl()}/issue`, { data: { fingerprint } });
      expect(res.status(), role).toBe(403);
      await api.dispose();
    }
  });

  test("3. verifying values that changed since the screen loaded is refused", async () => {
    const { fingerprint } = await labReportState(target());
    await setResult(7.5);
    await expect(issueLabReport(target(), { fingerprint })).rejects.toThrow(/changed since/);
    await setResult(7.4);
    expect(await documents()).toEqual([]);
  });

  test("4. an unpaid order cannot be verified", async () => {
    await query(`UPDATE giniflow_lab_orders SET payment_status = 'pending' WHERE id = $1`, [
      orderId,
    ]);
    await expect(issue()).rejects.toThrow(/Payment is not cleared/);
    await query(`UPDATE giniflow_lab_orders SET payment_status = 'paid' WHERE id = $1`, [orderId]);
  });

  test("5. Verify saves one final report with a QR that has no expiry", async () => {
    expect((await issue()).status).toBe("verified");
    const text = await pdfText(uploads.at(-1));
    expect(text).toContain("7.4");
    expect(text).toContain("Scan to see");
    expect(text).not.toContain("Not valid until verified");
    expect(await documents()).toHaveLength(1);
    const [link] = await links();
    expect(link.expires_at).toBeNull();
    await expect(issue()).rejects.toThrow(/already verified/);
  });

  test("6. the public page gets the verified values and no identifier but the name", async () => {
    const api = await anonymousApi();
    const [{ token }] = await links();
    const res = await api.get(`/api/public/report/${token}`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      first_name: "Gtwosix",
      patient_name: "GTWOSIX PATIENT",
      expires_at: null,
      amended: false,
    });
    expect(body.values).toEqual([
      expect.objectContaining({ test_name: "HbA1c", value: "7.4", flag: "H" }),
    ]);
    expect(body.title).toMatch(/^Lab report — /);
    for (const secret of [patient.phone, patient.file_no, patient.health_id])
      expect(JSON.stringify(body)).not.toContain(secret);
    await api.dispose();
  });

  test("6b. the approved report is named like a saved copy, and older names are renamed once", async () => {
    const issued = async () =>
      (
        await query(
          `SELECT id, title, file_name FROM documents
            WHERE patient_id = $1 AND source = 'scribe_lab' ORDER BY id DESC LIMIT 1`,
          [patient.id],
        )
      ).rows[0];
    const { id, title, file_name: fileName } = await issued();
    expect(title.startsWith(`GTWOSIX PATIENT (${patient.file_no}) - `)).toBe(true);
    expect(title).toMatch(/ - \d{2} [A-Z][a-z]+ \d{4}$/);
    expect(fileName).toBe(`${title}.pdf`);
    const oldName = () =>
      query(
        `UPDATE documents SET title = 'Lab report — HbA1c', file_name = 'old.pdf' WHERE id = $1`,
        [id],
      );
    const rename = (...args) =>
      promisify(execFile)(
        process.execPath,
        ["server/scripts/rename-issued-lab-reports.mjs", ...args],
        { env: process.env },
      );
    await oldName();
    await rename();
    expect((await issued()).title).toBe("Lab report — HbA1c");
    await rename("--apply");
    expect(await issued()).toEqual({ id, title, file_name: fileName });
    const audits = () =>
      query(
        `SELECT details FROM audit_log WHERE action = 'rename_lab_report'
            AND details->>'documentId' = $1`,
        [String(id)],
      );
    expect((await audits()).rows).toHaveLength(1);
    expect((await rename("--apply")).stdout).toContain(": 0 reports");
    expect((await audits()).rows).toHaveLength(1);
  });

  test("7. a WhatsApp link stays separate and still expires", async () => {
    const [{ token, document_id: documentId }] = await links();
    const share = await createShareLink({ documentId });
    expect(share.token).not.toBe(token);
    expect((await resolveShareLink(share.token)).expiresAt).not.toBeNull();
  });

  test("8. a corrected value goes back to provisional, then the same QR shows it", async () => {
    const [{ token }] = await links();
    await setResult(6.9);
    expect((await labReportState(target())).status).toBe("changed");
    expect((await resolveShareLink(token)).values[0].value).toBe("7.4");
    expect(await issue()).toMatchObject({ status: "verified", version: 2 });
    expect((await links()).map((link) => link.token)).toEqual([token]);
    expect(await documents()).toHaveLength(1);
    expect(await resolveShareLink(token)).toMatchObject({ amended: true });
    expect((await resolveShareLink(token)).values[0].value).toBe("6.9");
    expect(await pdfText(uploads.at(-1))).toContain("(Amended)");
  });

  test("9. the landing page shows results, the app banner and an open-in-app link", async ({
    browser,
  }) => {
    const [{ token }] = await links();
    for (const [name, userAgent] of [
      ["android", "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0 Mobile"],
      ["iphone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1"],
      ["desktop", undefined],
    ]) {
      const context = await browser.newContext({
        ...(userAgent && { userAgent, viewport: { width: 390, height: 844 } }),
      });
      const page = await context.newPage();
      await page.goto(`/r/${token}`);
      await expect(page.getByRole("row", { name: /HbA1c/ }), name).toContainText("6.9");
      const banner = page.getByRole("complementary", { name: "My Gini app" });
      await expect(banner.getByRole("link", { name: "Download the app" })).toHaveAttribute(
        "href",
        /\/app$/,
      );
      const open = banner.getByRole("link", { name: "Open in app" });
      if (name === "android") {
        await expect(open).toHaveAttribute("href", new RegExp(`^intent://.*/r/${token}#Intent`));
      } else {
        await expect(open).toHaveCount(0);
      }
      const sheet = page.getByRole("article", { name: /Laboratory Report \(Amended\)/ });
      await expect(sheet).toContainText("GINI ADVANCED CARE HOSPITAL");
      await expect(sheet).toContainText("Reported on");
      await expect(sheet).toContainText("GTWOSIX PATIENT");
      await expect(page.getByText("GTWOSIX PATIENT", { exact: true })).toHaveCount(2);
      await expect(page.getByRole("link", { name: "Open PDF report" })).toHaveAttribute(
        "href",
        new RegExp(`/api/public/report/${token}/file$`),
      );
      await expect(page.getByText("Corrected report")).toBeVisible();
      await expect(page.getByText(/expires/)).toHaveCount(0);
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(wide, `${name} scrolls sideways`).toBe(false);
      if (process.env.E2E_SHOTS)
        await page.screenshot({
          path: `${process.env.E2E_SHOTS}/landing-${name}.png`,
          fullPage: true,
        });
      await context.close();
    }
  });

  test("9c. a report of many tests is one continuous sheet that fits a phone", async ({ page }) => {
    const [{ token }] = await links();
    const row = (test_name, value, unit, ref_range, flag = null) => ({
      test_name,
      value,
      unit,
      ref_range,
      flag,
    });
    const sections = [
      {
        name: "Blood Glucose",
        rows: [row("Glucose - Fasting", "216.4", "mg/dl", "70 - 100", "H")],
      },
      {
        name: "Creatinine",
        rows: [
          row("Creatinine, Serum", "0.8", "mg/dl", "0.7 - 1.3"),
          row("GLOMERULAR FILTRATION RATE", "104", "mL/min/1.73m", "Normal: > 90, Mild: 60 - 89"),
        ],
      },
      { name: "HOMA-IR", rows: [row("HOMA - IR", "9.09", null, null)] },
      {
        name: "Complete Blood Count",
        rows: Array.from({ length: 30 }, (_, i) =>
          row(
            `Mean corpuscular haemoglobin ${i + 1}`,
            `${20 + i}`,
            "pg",
            "27 - 32",
            i % 9 ? null : "L",
          ),
        ),
      },
    ];
    await page.route(`**/api/public/report/${token}`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        json: {
          ...body,
          patient_name: "VENKATANARASIMHARAJUVARIPETA LAKSHMI SUBRAMANIAM CHANDRASEKHARAN",
          values: sections.flatMap(({ rows }) => rows),
          report: { ...body.report, sections },
        },
      });
    });
    for (const [name, width] of [
      ["small phone", 320],
      ["phone", 360],
      ["tablet", 768],
      ["desktop", 1280],
    ]) {
      const phone = name.endsWith("phone");
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/r/${token}`);
      const sheet = page.getByRole("article");
      await expect(sheet).toHaveCount(1);
      await expect(sheet.getByRole("table")).toHaveCount(1);
      for (const { name: panel } of sections)
        await expect(sheet.getByRole("rowheader", { name: panel, exact: true })).toBeVisible();
      await expect(sheet.locator("tbody tr")).toHaveCount(38);
      const right = (locator) => locator.evaluate((node) => node.getBoundingClientRect().right);
      const edge = await right(sheet.getByRole("table"));
      const lastColumn = await right(sheet.getByRole("columnheader").last());
      expect(Math.abs(edge - lastColumn), `${name} table is full width`).toBeLessThan(2);
      await expect(sheet.getByText("Range: 70 - 100")).toBeVisible({ visible: phone });
      await expect(sheet.getByRole("cell", { name: "70 - 100", exact: true })).toHaveCount(
        phone ? 0 : 1,
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      ).toBe(false);
      if (process.env.E2E_SHOTS)
        await page.screenshot({
          path: `${process.env.E2E_SHOTS}/long-${name}.png`,
          fullPage: true,
          clip: { x: 0, y: 0, width, height: 1000 },
        });
    }
  });

  test("9d. a report that fails to load can be tried again", async ({ page }) => {
    const [{ token }] = await links();
    const path = `**/api/public/report/${token}`;
    await page.route(path, (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto(`/r/${token}`);
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible({ timeout: 20000 });
    await page.unroute(path);
    await retry.click();
    await expect(page.getByRole("article")).toContainText("GTWOSIX PATIENT");
  });

  test("9b. the served page carries Safari's app banner for this report", async () => {
    const [{ token }] = await links();
    const html = withAppBanner("<head></head>", token);
    expect(html).toContain(
      `app-id=6787960972, app-argument=https://scribe.ginihealth.com/r/${token}`,
    );
    expect(html).toContain("noindex");
  });

  test("10. the lab screen issues the changed report after a check of the patient", async ({
    page,
  }) => {
    await setResult(8.1);
    let sent = null;
    await page.route(/results\/issue$/, async (route) => {
      sent = route.request().postDataJSON();
      await issue();
      await route.fulfill({ json: { status: "verified" } });
    });
    await loginAs(page, "lab_admin");
    const row = page.getByRole("button", { name: patient.name, exact: true });
    await gotoReady(page, "/giniflow/station/lab/processing", () => row, { timeout: 90000 });
    await row.click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane.getByText("Values changed after the report")).toBeVisible();
    await expect(pane.getByRole("button", { name: /QR|Issue report/ })).toHaveCount(1);
    await pane.getByRole("button", { name: "QR options" }).click();
    const check = page.getByRole("dialog").filter({ hasText: "QR on this report" });
    await expect(check.getByLabel("Update report on same QR")).toBeChecked();
    await expect(check).toContainText(patient.name);
    await expect(check).toContainText(patient.file_no);
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/verify.png` });
    await check.getByRole("button", { name: "Update report", exact: true }).click();
    await expect(pane.getByText("Approved by E2E Lab Admin")).toBeVisible();
    await expect(pane.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
    expect(sent.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/verified.png` });
  });

  test("11. stopping the QR kills the old paper; verifying again makes a new QR", async () => {
    const [{ token }] = await links();
    const api = await apiAs("lab_admin");
    expect((await api.post(`${resultsUrl()}/stop-qr`, { data: { reason: "" } })).status()).toBe(
      400,
    );
    const res = await api.post(`${resultsUrl()}/stop-qr`, { data: { reason: "Paper lost" } });
    expect(res.status(), await res.text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "qr_stopped", qrActive: false });
    await api.dispose();
    const anonymous = await anonymousApi();
    expect((await anonymous.get(`/api/public/report/${token}`)).status()).toBe(404);
    expect((await anonymous.get(`/api/public/report/${token}/file`)).status()).toBe(404);
    await anonymous.dispose();
    await expect(stopLabReportQr(target(), { reason: "again" })).rejects.toThrow(/no working QR/);
    expect((await issue()).status).toBe("verified");
    expect((await links()).map((link) => link.token)).toHaveLength(2);
    const { rows } = await query(
      `SELECT action FROM audit_log WHERE entity_type = 'lab_report' AND details->>'source' = $1`,
      [orderId],
    );
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });

  test("11b. new values keep the QR until it is replaced, then only the new one works", async () => {
    const working = async () => (await links()).filter((link) => !link.revoked_at);
    const [first] = await working();
    await setResult(8.4);
    await issue();
    expect((await working()).map((link) => link.token)).toEqual([first.token]);
    const renewed = await renewLabReportQr(target(), { reason: "Wrong person" });
    expect(renewed).toMatchObject({ status: "verified", qrActive: true });
    const now = await working();
    expect(now).toHaveLength(1);
    expect(now[0].token).not.toBe(first.token);
    const anonymous = await anonymousApi();
    expect((await anonymous.get(`/api/public/report/${first.token}`)).status()).toBe(404);
    expect((await anonymous.get(`/api/public/report/${now[0].token}`)).status()).toBe(200);
    await anonymous.dispose();
    await setResult(8.5);
    await issue();
    expect((await working()).map((link) => link.token)).toEqual([now[0].token]);
  });

  test("11d. approved values changed since the report: every option is on, and printing updates the QR first", async ({
    page,
  }) => {
    await setResult(8.6);
    let issued = 0;
    await page.route(/results\/issue$/, async (route) => {
      issued += 1;
      await route.fulfill({ json: await issue() });
    });
    await page.addInitScript(() => {
      window.print = () => {};
    });
    await loginAs(page, "lab_admin");
    const row = page.getByRole("button", { name: patient.name, exact: true });
    await gotoReady(page, "/giniflow/station/lab/processing", () => row, { timeout: 90000 });
    await row.click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await pane.getByRole("button", { name: "Print", exact: true }).click();
    const print = page.getByRole("dialog", { name: "Print report" });
    await print.getByRole("button", { name: "Values", exact: true }).click();
    await page.getByRole("option", { name: "Approved only", exact: true }).click();
    for (const name of [
      "Letter head",
      "Page no.",
      "Final by",
      "Printed by",
      "Line below report",
      "QR code",
      "Signature",
      "Signed by name and text",
    ])
      await expect(print.getByLabel(name, { exact: true })).toBeEnabled();
    await print.getByLabel("Final by").check();
    const main = print.getByRole("button", { name: "Update report and print 1 test" });
    await expect(main).toBeEnabled();
    await expect(print).toContainText("tells the patient");
    expect(issued).toBe(0);
    await expect(print).toContainText("The saved file has all tests");
    await expect(print.getByLabel("Save as file in patient record")).toBeChecked();
    await expect(print.locator("canvas.pdf-js-page").first()).toBeVisible();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/print-approved.png` });
    const [{ token }] = (await links()).filter((link) => !link.revoked_at);
    await main.click();
    await expect(page.locator("iframe.pdf-print-frame")).toHaveCount(1);
    await expect(print.getByRole("button", { name: "Print 1 test" })).toBeEnabled();
    expect(issued).toBe(1);
    expect((await labReportState(target())).status).toBe("verified");
    expect((await links()).filter((link) => !link.revoked_at).map((l) => l.token)).toEqual([token]);
  });

  test("11e. the print can be saved as a file, and saving twice asks first", async ({ page }) => {
    const { savePrintCopy } = await import("../../server/services/giniflow/labPrintCopy.js");
    const copies = async () =>
      (
        await query(
          `SELECT id, title, file_name, doc_date::text AS day FROM documents
            WHERE patient_id = $1 AND source = 'scribe_lab_print' ORDER BY id`,
          [patient.id],
        )
      ).rows;
    const officialBefore = await links();
    const calls = [];
    await page.route(/results\/print-copy$/, async (route) => {
      const body = route.request().postDataJSON();
      calls.push(body);
      try {
        const json = await savePrintCopy(target(), { ...body, printedBy: "E2E Lab Admin" });
        await route.fulfill({ status: 201, json });
      } catch (e) {
        await route.fulfill({ status: e.status, json: { error: e.message, code: e.code } });
      }
    });
    await page.addInitScript(() => {
      window.print = () => {};
    });
    await loginAs(page, "lab_admin");
    const row = page.getByRole("button", { name: patient.name, exact: true });
    await gotoReady(page, "/giniflow/station/lab/processing", () => row, { timeout: 90000 });
    await row.click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await pane.getByRole("button", { name: "Print", exact: true }).click();
    const print = page.getByRole("dialog", { name: "Print report" });
    const main = print.getByRole("button", { name: "Print 1 test" });
    const paper = page.locator("iframe.pdf-print-frame");
    const printed = async (action) => {
      const before = await paper
        .first()
        .getAttribute("src", { timeout: 1000 })
        .catch(() => null);
      await action();
      await expect.poll(() => paper.first().getAttribute("src")).not.toBe(before);
    };
    const box = print.getByLabel("Save as file in patient record");
    await expect(box).not.toBeChecked();
    await expect(main).toBeEnabled();
    await printed(() => main.click());
    expect(calls).toEqual([]);

    await print.getByLabel("Printed by").check();
    await box.check();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/save-file.png` });
    await expect(main).toBeEnabled();
    await printed(() => main.click());
    expect(calls).toHaveLength(1);
    expect(calls[0].settings.printedBy).toBe(true);
    expect(await copies()).toHaveLength(1);
    expect(await pdfText(uploads.at(-1))).toContain("Printed by: E2E Lab Admin");
    const [copy] = await copies();
    const [year, month, date] = copy.day.split("-");
    const months = "Jan Feb Mar Apr May Jun Jul Aug Sept Oct Nov Dec".split(" ");
    const named = `GTWOSIX PATIENT (${patient.file_no}) - Other values - ${date} ${months[month - 1]} ${year}`;
    expect(copy).toMatchObject({ title: named, file_name: `${named}.pdf` });
    const { printCopyName } = await import("../../server/services/giniflow/labPrintCopy.js");
    const long = printCopyName(
      { patient: { name: "AJIT SINGH", uhid: "P_182959" }, reportDate: "2026-12-26" },
      Array.from({ length: 40 }, (_, i) => `Test ${i}`),
    );
    expect(long).toMatch(/^AJIT SINGH \(P_182959\) - Test 0, .*\.\.\. - 26 Dec 2026$/);
    expect(long.length).toBeLessThanOrEqual(196);

    await main.click();
    const ask = page
      .getByRole("dialog")
      .filter({ hasText: "Already saved. Save it again?" })
      .last();
    await expect(ask).toContainText("already saved as a file on");
    await expect(ask).toContainText(patient.name);
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/save-again.png` });
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(print).toBeVisible();
    expect(await copies()).toHaveLength(1);

    await main.click();
    await ask.getByRole("button", { name: "Skip and print" }).click();
    await expect(ask).toHaveCount(0);
    expect(await copies()).toHaveLength(1);
    await main.click();
    await ask.getByRole("button", { name: "Save again and print" }).click();
    await expect(ask).toHaveCount(0);
    await expect.poll(async () => (await copies()).length).toBe(2);
    expect(await links()).toEqual(officialBefore);

    await print.getByRole("button", { name: "Close", exact: true }).click();
    const saved = pane.getByRole("list", { name: "Saved reports" });
    await expect(saved.getByRole("listitem")).toHaveCount(2);
    await expect(saved.getByRole("listitem").first()).toContainText(named);
    await expect(saved.getByRole("button", { name: /^View saved/ })).toHaveCount(2);
    await expect(saved.getByRole("button", { name: /Delete/ })).toHaveCount(0);
    const reports = pane.getByRole("button", { name: "Reports (2)" });
    await expect(reports).toBeVisible();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/saved-pane.png` });
    await reports.click();
    const files = page.getByRole("dialog").filter({ hasText: "Lab reports" }).last();
    await expect(files.getByRole("list", { name: "Saved reports" })).toBeVisible();
    await expect(files.getByRole("button", { name: /^View saved/ })).toHaveCount(2);
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/saved-dialog.png` });
  });

  test("11f. only a final report is saved, through the real route too", async () => {
    const { savePrintCopy } = await import("../../server/services/giniflow/labPrintCopy.js");
    const api = await apiAs("lab_admin");
    const form = await (await api.get(resultsUrl())).json();
    const data = {
      tests: form.printing.values.all.tests,
      settings: form.printing.settings,
    };
    const again = await api.post(`${resultsUrl()}/print-copy`, { data });
    expect(again.status()).toBe(409);
    expect(await again.json()).toMatchObject({ code: "already_saved" });
    await api.dispose();
    const nurse = await apiAs("nurse");
    expect((await nurse.post(`${resultsUrl()}/print-copy`, { data })).status()).toBe(403);
    await nurse.dispose();
    await setResult(8.7);
    await expect(savePrintCopy(target(), { ...data, again: true })).rejects.toThrow(/Issue the/);
    await issue();
  });

  test("11g. a lab admin removes a wrong PDF, and the patient's link stops too", async ({
    page,
  }) => {
    const { savePrintCopy } = await import("../../server/services/giniflow/labPrintCopy.js");
    const path = `${resultsUrl()}/remove-pdf`;
    const { printing } = await (async () => {
      const api = await apiAs("lab_admin");
      const form = await (await api.get(resultsUrl())).json();
      await api.dispose();
      return form;
    })();
    const copy = { tests: printing.values.all.tests, settings: printing.settings };
    await savePrintCopy(target(), copy);
    await expect(savePrintCopy(target(), copy)).rejects.toThrow(/already saved/);
    expect(await documents()).toHaveLength(4);
    const [live] = (await links()).filter((link) => !link.revoked_at);

    const data = { docIds: [live.document_id], reason: "Wrong value" };
    for (const role of ["lab", "nurse", "reception"]) {
      const api = await apiAs(role);
      expect((await api.post(path, { data })).status(), role).toBe(403);
      await api.dispose();
    }
    const admin = await apiAs("admin");
    expect((await admin.post(path, { data: { ...data, reason: "" } })).status()).toBe(400);
    expect((await admin.post(path, { data: { ...data, docIds: [1] } })).status()).toBe(409);
    await admin.dispose();
    expect(await documents()).toHaveLength(4);

    await loginAs(page, "lab_admin");
    const row = page.getByRole("button", { name: patient.name, exact: true });
    await gotoReady(page, "/giniflow/station/lab/processing", () => row, { timeout: 90000 });
    await row.click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    const ask = page.getByRole("dialog").filter({ hasText: "Remove report PDF?" }).last();
    const saved = pane.getByRole("list", { name: "Saved reports" });
    await saved
      .getByRole("button", { name: /^Remove saved/ })
      .last()
      .click();
    await expect(ask).toContainText(patient.name);
    await expect(ask).toContainText("the patient can still open it");
    await expect(ask.getByRole("button", { name: "Remove 1 PDF" })).toBeDisabled();
    await ask.getByLabel("Reason (required)").fill("Extra file");
    await ask.getByRole("button", { name: "Remove 1 PDF" }).click();
    await expect(ask).toHaveCount(0);
    await expect(saved.getByRole("listitem")).toHaveCount(2);
    expect((await links()).some((link) => link.token === live.token && !link.revoked_at)).toBe(
      true,
    );

    await pane.getByRole("button", { name: "Remove PDF", exact: true }).click();
    await expect(ask).toContainText("QR and shared links stop working");
    await ask.getByLabel("Reason (required)").fill("Wrong value approved");
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/remove-pdf.png` });
    await ask.getByRole("button", { name: "Remove 3 PDFs" }).click();
    await expect(ask).toHaveCount(0);
    await expect(pane).toContainText("Report PDF removed");
    await expect(saved).toHaveCount(0);
    expect(await documents()).toEqual([]);
    expect((await links()).filter((link) => !link.revoked_at)).toEqual([]);
    const anonymous = await anonymousApi();
    expect((await anonymous.get(`/api/public/report/${live.token}`)).status()).toBe(404);
    await anonymous.dispose();
    const { rows: values } = await query(`SELECT 1 FROM lab_results WHERE lab_order_id = $1`, [
      orderId,
    ]);
    expect(values).toHaveLength(1);
    const { rows: audit } = await query(
      `SELECT doctor_id, details FROM audit_log
        WHERE action = 'remove_lab_report_pdf' AND details->>'source' = $1 ORDER BY id`,
      [orderId],
    );
    expect(audit).toHaveLength(2);
    expect(audit[1]).toMatchObject({
      doctor_id: USERS.lab_admin.id,
      details: { reason: "Wrong value approved", removesIssued: true },
    });

    await pane.getByRole("button", { name: "Print", exact: true }).click();
    const print = page.getByRole("dialog", { name: "Print report" });
    await expect(print.getByLabel("Save as file in patient record")).toBeChecked();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/save-tick.png` });
    expect((await issue()).status).toBe("verified");
    const renewed = (await links()).filter(
      (link) => !link.revoked_at && link.purpose === "print_qr",
    );
    expect(renewed).toHaveLength(1);
    expect(renewed[0].token).not.toBe(live.token);
  });

  test("11c. the lab screen asks: make a new QR, or only stop it", async ({ page }) => {
    const sent = [];
    await page.route(/results\/stop-qr$/, async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { status: "verified" } });
    });
    await loginAs(page, "lab_admin");
    const row = page.getByRole("button", { name: patient.name, exact: true });
    await gotoReady(page, "/giniflow/station/lab/processing", () => row, { timeout: 90000 });
    await row.click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    const ask = async (pick, confirm) => {
      await pane.getByRole("button", { name: "QR options" }).click();
      const box = page.getByRole("dialog").filter({ hasText: "QR on this report" });
      await expect(box).toContainText(patient.name);
      await expect(box.getByLabel("Update report on same QR")).toBeDisabled();
      await box.getByLabel(pick).check();
      const button = box.getByRole("button", { name: confirm, exact: true });
      await expect(button).toBeDisabled();
      await box.getByLabel("Reason").fill("Paper lost");
      if (process.env.E2E_SHOTS)
        await page.screenshot({ path: `${process.env.E2E_SHOTS}/qr-${sent.length}.png` });
      await button.click();
      await expect(box).toHaveCount(0);
    };
    await ask("Stop and make a new QR", "Make new QR");
    await ask("Only stop the QR", "Stop QR");
    expect(sent).toEqual([
      { reason: "Paper lost", renew: true },
      { reason: "Paper lost", renew: false },
    ]);
  });

  test("12. machine orders cannot be verified", async () => {
    await query(`UPDATE giniflow_lab_orders SET kind = 'machine' WHERE id = $1`, [orderId]);
    expect((await labReportState(target())).issuable).toBe(false);
    await query(`UPDATE lab_results SET result = 5 WHERE lab_order_id = $1`, [orderId]);
    await expect(issue()).rejects.toThrow(/Only tests run in this lab/);
    await query(`UPDATE giniflow_lab_orders SET kind = 'lab' WHERE id = $1`, [orderId]);
  });
});
