import { gotoReady } from "../helpers/browser.mjs";
import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { anonymousApi, apiAs, loginAs } from "../helpers/auth.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { USERS } from "../fixtures/data.mjs";
import { pdfText } from "../helpers/pdf.mjs";

process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";

const { issueLabReport, labReportState, stopLabReportQr } =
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
    const api = await apiAs("lab_admin");
    const saved = await api.post(resultsUrl(), {
      data: { rows: [{ testName: "HbA1c", value: 7.4, unit: "%", refRange: "4.0 - 5.6" }] },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    await api.dispose();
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

  test("6. the public page gets the verified values and nothing identifying", async () => {
    const api = await anonymousApi();
    const [{ token }] = await links();
    const res = await api.get(`/api/public/report/${token}`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ first_name: "Gtwosix", expires_at: null, amended: false });
    expect(body.values).toEqual([
      expect.objectContaining({ test_name: "HbA1c", value: "7.4", flag: "H" }),
    ]);
    for (const secret of [patient.phone, patient.file_no, patient.health_id])
      expect(JSON.stringify(body)).not.toContain(secret);
    await api.dispose();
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
      await expect(page.getByText("Corrected report")).toBeVisible();
      await expect(page.getByText(/expires/)).toHaveCount(0);
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(wide, `${name} scrolls sideways`).toBe(false);
      if (process.env.E2E_SHOTS)
        await page.screenshot({ path: `${process.env.E2E_SHOTS}/landing-${name}.png` });
      await context.close();
    }
  });

  test("9b. the served page carries Safari's app banner for this report", async () => {
    const [{ token }] = await links();
    const html = withAppBanner("<head></head>", token);
    expect(html).toContain(
      `app-id=6787960972, app-argument=https://scribe.ginihealth.com/r/${token}`,
    );
    expect(html).toContain("noindex");
  });

  test("10. the lab screen verifies with a check of patient and values", async ({ page }) => {
    await setResult(8.1);
    let sent = null;
    await page.route(/results\/issue$/, async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({ json: await issue() });
    });
    await loginAs(page, "lab_admin");
    const row = page.getByRole("button", { name: patient.name, exact: true });
    await gotoReady(page, "/giniflow/station/lab/processing", () => row, { timeout: 90000 });
    await row.click();
    const pane = page.getByRole("dialog", { name: "Lab order" });
    await expect(pane.getByText("Values changed after verifying")).toBeVisible();
    await pane.getByRole("button", { name: "Verify & issue report" }).click();
    const check = page.getByRole("dialog").filter({ hasText: "Verify this lab report?" });
    await expect(check).toContainText(patient.name);
    await expect(check).toContainText(patient.file_no);
    await expect(check).toContainText("8.1");
    await expect(check).toContainText("High");
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/verify.png` });
    await check.getByRole("button", { name: "Verify & issue", exact: true }).click();
    await expect(pane.getByText("Verified by E2E Lab Admin")).toBeVisible();
    await expect(pane.getByRole("button", { name: "Print report" })).toBeEnabled();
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

  test("12. machine orders cannot be verified", async () => {
    await query(`UPDATE giniflow_lab_orders SET kind = 'machine' WHERE id = $1`, [orderId]);
    expect((await labReportState(target())).issuable).toBe(false);
    await query(`UPDATE lab_results SET result = 5 WHERE lab_order_id = $1`, [orderId]);
    await expect(issue()).rejects.toThrow(/Only tests run in this lab/);
    await query(`UPDATE giniflow_lab_orders SET kind = 'lab' WHERE id = $1`, [orderId]);
  });
});
