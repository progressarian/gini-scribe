import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { approveTyped } from "../helpers/labResults.mjs";
import { USERS } from "../fixtures/data.mjs";

process.env.SUPABASE_URL ||= "http://storage.invalid";
process.env.SUPABASE_SERVICE_KEY ||= "e2e";

const { desk, newTag, setUp, sweepDeposits, tearDown } =
  await import("../billing/phase4/p4-bills-fixture.mjs");
const { db, dropShifts, finalBill, inCash, openDeskShift, prepareCategory, refundApproved } =
  await import("../billing/phase4b/p4b-refunds.mjs");

const history = await import("../../server/services/patientHistory/index.js");
const { issueLabReport, labReportState } =
  await import("../../server/services/lab/labReportIssue.js");
const { receiveDeposit } = await import("../../server/services/billing/deposits.js");
const { listDuesRegister } = await import("../../server/services/billing/dues.js");
const { accessTarget, listTarget } =
  await import("../../server/services/compliance/accessRules.js");

const tag = newTag();
const digits = String(parseInt(tag, 16)).padStart(9, "0");
const PHONE = `9${digits}`;
const REF = `P_${parseInt(tag, 16)}`;
const NAME = `P4 Records ${tag}`;
const FILE_NO = `F4Records-${tag}`;
const BASE = "/api/patient-history";
const PAGE = { limit: 25, offset: 0 };
const PDF = Buffer.from("%PDF-1.4 stored report");
const realFetch = globalThis.fetch;

let ids;
let made;
let other;
let bill;
let credited;
let pharmacyBill;
let approvedOrder;
let waitingOrder;
let unpaidOrder;
let owing;

const addDocument = (patientId, docType, title, extra = {}) =>
  one(
    `INSERT INTO documents (patient_id, doc_type, title, file_name, storage_path, doc_date, source,
                            giniflow_lab_order_id)
     VALUES ($1, $2, $3, 'file.pdf', $4, $5, $6, $7) RETURNING id`,
    [
      patientId,
      docType,
      title,
      `g223/${tag}/${title}.pdf`,
      extra.day || "2025-03-04",
      extra.source || null,
      extra.orderId || null,
    ],
  );

async function labOrder(test, { payment = "paid", kind = "lab" } = {}) {
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, ordered_by, payment_status, sample_status, kind)
     VALUES ($1, $2, $3, 'processing', $4) RETURNING id`,
    [made.visit, USERS.admin.id, payment, kind],
  );
  await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
    id,
    test,
  ]);
  return id;
}

const section = async (name, patientId = made.patient) =>
  (await history.historySection(patientId, name, PAGE, db)).records;

const statusOf = async (role, url) => {
  const api = await apiAs(role);
  const status = (await api.get(url)).status();
  await api.dispose();
  return status;
};

test.describe
  .serial("G223 reception opens a patient's old bills, prescriptions and reports", () => {
  test.describe.configure({ timeout: 90000 });

  test.beforeAll(async () => {
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes("/storage/v1/")) return realFetch(url, init);
      if (String(url).includes("/object/sign/") && init?.method === "POST")
        return Response.json({ signedURL: "/object/sign/g223?token=x" });
      return new Response(init?.method === "POST" ? "{}" : PDF, { status: 200 });
    };
    ids = await setUp(tag);
    await prepareCategory(ids);
    await openDeskShift(0);
    bill = await finalBill(ids, "Records", [{ item: ids.brace }], { pay: inCash });
    made = { visit: bill.visit, patient: bill.bill.patient_id };
    other = await finalBill(ids, "Someone", [{ item: ids.brace }], { pay: inCash });
    credited = await refundApproved(bill.bill.id, "whole");
    await query(`UPDATE patients SET phone = $2, ref_no = $3, id_doc_id = NULL WHERE id = $1`, [
      made.patient,
      PHONE,
      REF,
    ]);
    await query(
      `INSERT INTO giniflow_visit_events (visit_id, status, actor_role)
       VALUES ($1, 'checked_in', 'reception')`,
      [made.visit],
    );

    const { id: location } =
      (await one(`SELECT id FROM pharmacy_locations ORDER BY id LIMIT 1`)) ?? {};
    pharmacyBill = await one(
      `INSERT INTO pharmacy_bills (bill_no, series, fy, sale_type, patient_id, location_id, status,
                                   finalised_at)
       VALUES ($1, 'PH', '2026-27', 'opd', $2, $3, 'final', NOW()) RETURNING id, bill_no`,
      [`PH-G223-${tag}`, made.patient, location],
    );

    approvedOrder = await labOrder("HbA1c");
    waitingOrder = await labOrder("TSH");
    unpaidOrder = await labOrder("Creatinine", { payment: "pending" });
    await addDocument(made.patient, "lab_report", "Unpaid file", { orderId: unpaidOrder });
    await addDocument(made.patient, "lab_report", "Old thyroid report");
    const echo = await labOrder("2D Echo", { kind: "machine" });
    await addDocument(made.patient, "lab_report", "Echo report", { orderId: echo });
    await addDocument(made.patient, "imaging", "Chest X-ray");
    await addDocument(made.patient, "prescription", "Old prescription", { source: "visit" });
    await addDocument(made.patient, "id_proof", "ID proof", { source: "registration" });
    await addDocument(made.patient, "scheme_card", "Category card", { source: "registration" });
    await addDocument(made.patient, "deposit_consent", "Consent", { source: "billing_counter" });

    for (const [orderId, testName, value] of [
      [approvedOrder, "HbA1c", 7.4],
      [waitingOrder, "TSH", 3.1],
    ])
      await approveTyped(orderId, [{ testName, value, unit: "u", refRange: "1 - 5" }]);
    await query(`DELETE FROM lab_reports WHERE patient_id = $1`, [made.patient]);
    const { fingerprint } = await labReportState({ orderId: approvedOrder });
    await issueLabReport({ orderId: approvedOrder }, { fingerprint, actorId: USERS.admin.id });
  });

  test.afterAll(async () => {
    globalThis.fetch = realFetch;
    if (made) {
      await query(`DELETE FROM pharmacy_bills WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM report_share_links WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM lab_reports WHERE patient_id = $1`, [made.patient]);
      await query(`DELETE FROM lab_results WHERE patient_id = $1`, [made.patient]);
    }
    if (owing) {
      await query(`DELETE FROM pharmacy_bills WHERE patient_id = $1`, [owing]);
      await sweepDeposits([owing]);
    }
    await tearDown(ids);
    await dropShifts();
  });

  test("1. name, file no, ref no, phone and bill number find the patient; blocked ones stay out", async () => {
    const api = await apiAs("reception");
    const found = async (q) => {
      const res = await api.get(`${BASE}/search`, { params: { q } });
      expect(res.status(), q).toBe(200);
      return (await res.json()).patients.map((patient) => patient.id);
    };
    for (const q of [FILE_NO, REF, PHONE, bill.bill.bill_no])
      expect(await found(q), q).toContain(made.patient);
    expect((await api.get(`${BASE}/search?q=ab`)).status()).toBe(400);
    await query(`UPDATE patients SET is_blocked = TRUE WHERE id = $1`, [made.patient]);
    expect(await found(FILE_NO)).not.toContain(made.patient);
    expect((await api.get(`${BASE}/${made.patient}`)).status()).toBe(404);
    await query(`UPDATE patients SET is_blocked = FALSE WHERE id = $1`, [made.patient]);
    await api.dispose();
  });

  test("1b. an exact ID comes first in any letter case, and more results load without repeats", async ({
    page,
  }) => {
    const label = `F4More${tag}`.toUpperCase();
    const exact = `${label}_1`;
    await query(
      `INSERT INTO patients (name, file_no)
       SELECT 'P4 More' || lpad(n::text, 2, '0') || ' ' || $2, $1 || '_' || n
         FROM generate_series(1, 25) n`,
      [label, tag],
    );
    try {
      const api = await apiAs("reception");
      const search = async (q, offset = 0) =>
        (await api.get(`${BASE}/search`, { params: { q, offset } })).json();
      const only = await search(exact.toLowerCase());
      expect(only.patients.map((patient) => patient.file_no)).toEqual([exact]);
      const first = await search(label.toLowerCase());
      const second = await search(label.toLowerCase(), first.patients.length);
      expect([first.patients.length, first.more, second.patients.length, second.more]).toEqual([
        20,
        true,
        5,
        false,
      ]);
      expect(new Set([...first.patients, ...second.patients].map(({ id }) => id)).size).toBe(25);
      await api.dispose();

      await loginAs(page, "reception");
      const box = () => page.getByLabel("Search patients");
      await gotoReady(page, "/patient-history", box);
      await box().fill(label);
      await expect(page.locator(".lab-pt__open")).toHaveCount(20);
      await page.getByRole("button", { name: "Load more" }).click();
      await expect(page.locator(".lab-pt__open")).toHaveCount(25);
      await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
    } finally {
      await query(`DELETE FROM patients WHERE file_no LIKE $1`, [`${label}%`]);
    }
  });

  test("1c. numbers search the phone, numbers with letters the file no, letters the name", async () => {
    const letters = [...tag].map((c) => String.fromCharCode(103 + parseInt(c, 16))).join("");
    const part = digits.slice(-7);
    const { rows } = await query(
      `INSERT INTO patients (name, file_no, phone)
       VALUES ($1, $2, NULL), ($3, $4, $5), ($6, $7, NULL) RETURNING id`,
      [
        `Kind ${letters}`,
        `K1-${tag}`,
        `Other ${part}`,
        `K2${letters}7`,
        `98${part}1`,
        `Third x${letters}7`,
        `K3-${part}`,
      ],
    );
    const [named, phoned, filed] = rows.map((row) => row.id);
    const api = await apiAs("reception");
    try {
      const mine = async (q) =>
        (await (await api.get(`${BASE}/search`, { params: { q } })).json()).patients
          .map((patient) => patient.id)
          .filter((id) => [named, phoned, filed].includes(id));
      expect(await mine(part)).toEqual([phoned]);
      expect(await mine(`${letters}7`)).toEqual([phoned]);
      expect((await mine(letters)).sort((a, b) => a - b)).toEqual([named, filed]);
    } finally {
      await api.dispose();
      await query(`DELETE FROM patients WHERE id = ANY($1::int[])`, [[named, phoned, filed]]);
    }
  });

  test("2. only the reception desk roles can read it", async () => {
    for (const role of ["reception", "coordinator", "admin"])
      expect(await statusOf(role, `${BASE}/${made.patient}`), role).toBe(200);
    for (const role of ["nurse", "lab", "pharmacy"])
      for (const url of [`${BASE}/${made.patient}`, `${BASE}/${made.patient}/bills`])
        expect(await statusOf(role, url), `${role} ${url}`).toBe(403);
    expect(await statusOf("reception", `${BASE}/abc`)).toBe(400);
    expect(await statusOf("reception", `${BASE}/2147483600`)).toBe(404);
  });

  test("3. the counts match the lists", async () => {
    const { counts, patient } = await history.patientHistory(made.patient, db);
    expect(patient).toMatchObject({ name: NAME, file_no: FILE_NO, ref_no: REF });
    for (const name of history.HISTORY_SECTIONS)
      expect((await section(name)).length, name).toBe(counts[name]);
  });

  test("4. bills list the bill, its credit note and the pharmacy bill, and page", async () => {
    const records = await section("bills");
    const main = records.find((row) => row.id === bill.bill.id);
    expect(main).toMatchObject({
      kind: "hospital",
      billNo: bill.bill.bill_no,
      total: bill.bill.totals.payable,
      paid: bill.bill.totals.payable,
      hasReceipt: true,
    });
    expect(records.find((row) => row.isCreditNote)).toMatchObject({
      originalBillNo: bill.bill.bill_no,
    });
    expect(credited).toBeTruthy();
    expect(records.find((row) => row.kind === "pharmacy")).toMatchObject({
      billNo: pharmacyBill.bill_no,
      hasPdf: true,
    });
    const first = await history.historySection(made.patient, "bills", { limit: 1, offset: 0 }, db);
    expect(first.records).toHaveLength(1);
    expect(first.more).toBe(true);
  });

  test("5. bill, receipt and pharmacy PDFs open; another patient's do not", async () => {
    const api = await apiAs("reception");
    const pharmacy = (patientId) =>
      `${BASE}/${patientId}/pharmacy-bills/${pharmacyBill.id}/bill.pdf`;
    for (const url of [
      `/api/billing/bills/${bill.bill.id}/bill.pdf`,
      `/api/billing/bills/${bill.bill.id}/receipt.pdf`,
      pharmacy(made.patient),
    ]) {
      const res = await api.get(url);
      expect(res.status(), url).toBe(200);
      expect(res.headers()["content-type"]).toContain("application/pdf");
    }
    expect((await api.get(pharmacy(other.bill.patient_id))).status()).toBe(404);
    expect((await api.get(`${BASE}/${made.patient}/pharmacy-bills/x/bill.pdf`)).status()).toBe(404);
    await api.dispose();
  });

  test("6. only approved and uploaded reports are listed or open", async () => {
    const records = await section("lab-reports");
    const of = (orderId) => records.find((row) => row.orderId === orderId);
    expect(of(approvedOrder)).toMatchObject({ approved: true });
    expect(of(waitingOrder)).toBeUndefined();
    expect(of(unpaidOrder)).toBeUndefined();
    expect(records).toHaveLength(2);
    expect(records.find((row) => row.title === "Old thyroid report").documentId).toBeTruthy();

    const report = (patientId, orderId) => history.historyLabReport(patientId, { orderId }, db);
    expect((await report(made.patient, approvedOrder)).pdf.toString()).toContain("%PDF");
    await expect(report(made.patient, waitingOrder)).rejects.toMatchObject({ status: 409 });
    await expect(report(made.patient, unpaidOrder)).rejects.toMatchObject({ status: 409 });
    await expect(report(other.bill.patient_id, approvedOrder)).rejects.toMatchObject({
      status: 404,
    });
    const direct = `${BASE}/${made.patient}/lab-reports/order/${waitingOrder}/report.pdf`;
    expect(await statusOf("reception", direct)).toBe(409);
  });

  test("7. machine and imaging files are listed; ID, category card and consent never are", async () => {
    const titles = (await section("other-reports")).map((row) => row.title);
    expect(titles.sort()).toEqual(["Chest X-ray", "Echo report"]);
    for (const name of history.HISTORY_SECTIONS) {
      const text = JSON.stringify(await section(name));
      for (const hidden of ["ID proof", "Category card", "Consent"])
        expect(text, `${name} ${hidden}`).not.toContain(hidden);
    }
    expect(await section("prescriptions")).toEqual([
      expect.objectContaining({ title: "Old prescription", day: "2025-03-04", notReady: null }),
    ]);
  });

  test("8. a prescription the doctor is changing cannot be opened", async () => {
    const { id: consultation } = await one(
      `INSERT INTO consultations (patient_id, visit_date, status)
       SELECT patient_id, visit_date, 'completed' FROM giniflow_visits WHERE id = $1 RETURNING id`,
      [made.visit],
    );
    const { id } = await addDocument(made.patient, "prescription", "Today", { source: "visit" });
    await query(`UPDATE documents SET consultation_id = $2 WHERE id = $1`, [id, consultation]);
    await query(`UPDATE giniflow_visits SET editing_by = $2 WHERE id = $1`, [
      made.visit,
      USERS.admin.id,
    ]);
    const row = (await section("prescriptions")).find((item) => item.documentId === id);
    expect(row.notReady).toMatch(/changing/);
    await query(`UPDATE giniflow_visits SET editing_by = NULL WHERE id = $1`, [made.visit]);
    await query(`DELETE FROM documents WHERE id = $1`, [id]);
    await query(`DELETE FROM consultations WHERE id = $1`, [consultation]);
  });

  test("9. every open and search is covered by the access log", async () => {
    const at = (path) => accessTarget(`${BASE}/${path}`);
    expect(at("12")).toEqual({ kind: "patient", subject: "12", section: "chart" });
    expect(at("12/bills").section).toBe("billing");
    expect(at("12/lab-reports/order/x/report.pdf").section).toBe("labs");
    expect(listTarget(`${BASE}/search`, { q: "abc" })).toMatchObject({ section: "search" });
    await expect
      .poll(
        async () =>
          (
            await one(
              `SELECT count(*)::int AS n FROM patient_access_log WHERE patient_id = $1 AND doctor_id = $2`,
              [made.patient, USERS.reception.id],
            )
          ).n,
        { timeout: 20000 },
      )
      .toBeGreaterThan(0);
  });

  test("9b. the manager board and the doctor's list still show the same records", async () => {
    const { visitApprovedValuesReport, visitReports, visitSignedReport } =
      await import("../../server/services/giniflow/visitReports.js");
    const { listPreviousPrescriptions } =
      await import("../../server/services/giniflow/pastPrescriptions.js");
    const emptyOrder = await labOrder("Urea");
    const { reports, notReady } = await visitReports(made.visit, db);
    const rowOf = (key) => reports.find((row) => row.key === key);
    expect(rowOf(`signed:${approvedOrder}`)).toMatchObject({ partial: false });
    expect(rowOf(`partial:${waitingOrder}`)).toMatchObject({
      orderId: waitingOrder,
      partial: true,
      title: "TSH",
    });
    expect(reports.map((row) => row.title)).toContain("Echo report");
    const reasonOf = (id) => notReady.find((row) => row.orderId === id)?.reason;
    expect(reasonOf(waitingOrder)).toBeUndefined();
    expect(reasonOf(emptyOrder)).toBe("Report not ready yet");
    expect(reasonOf(unpaidOrder)).toMatch(/Payment is not cleared/);
    expect((await visitSignedReport(made.visit, approvedOrder, db)).pdf.toString()).toContain(
      "%PDF",
    );
    await expect(visitSignedReport(made.visit, waitingOrder, db)).rejects.toMatchObject({
      status: 409,
    });
    const approvedValues = await visitApprovedValuesReport(made.visit, waitingOrder, {}, db);
    expect(approvedValues.final).toBe(false);
    expect(approvedValues.pdf.subarray(0, 4).toString()).toBe("%PDF");
    for (const blocked of [emptyOrder, unpaidOrder])
      await expect(visitApprovedValuesReport(made.visit, blocked, {}, db)).rejects.toMatchObject({
        status: 409,
      });
    await expect(
      visitApprovedValuesReport(other.visit, waitingOrder, {}, db),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await one(`SELECT count(*)::int AS n FROM documents WHERE giniflow_lab_order_id = $1`, [
        waitingOrder,
      ]),
    ).toEqual({ n: 0 });
    expect(await listPreviousPrescriptions(made.visit, db)).toEqual([
      expect.objectContaining({ title: "Old prescription", date: "2025-03-04" }),
    ]);
  });

  const shot = async (page, name) => {
    if (process.env.G223_SHOTS)
      await page.screenshot({ path: `${process.env.G223_SHOTS}/${name}.png` });
  };

  test("9d. the manager prints approved values of an unsigned report, with no download", async ({
    page,
  }) => {
    const { current_status: before } = await one(
      `SELECT current_status FROM giniflow_visits WHERE id = $1`,
      [made.visit],
    );
    await query(`UPDATE giniflow_visits SET current_status = 'with_sd' WHERE id = $1`, [
      made.visit,
    ]);
    await loginAs(page, "admin");
    await gotoReady(page, "/giniflow/manager", () =>
      page.locator(`[data-card-id="${made.visit}"]`),
    );
    await page.locator(`[data-card-id="${made.visit}"] .pc-open`).click();
    const reports = page.getByRole("region", { name: "Reports to print" });
    const row = reports.getByRole("listitem").filter({ hasText: "Approved values only" });
    await expect(row).toContainText("TSH");
    await expect(reports.getByRole("listitem").filter({ hasText: "Urea" })).toContainText(
      "Report not ready yet",
    );
    const opened = page.waitForResponse((response) =>
      response.url().includes(`/reports/${waitingOrder}/approved-values.pdf`),
    );
    await row.getByRole("button", { name: "Print approved values of TSH" }).click();
    expect((await opened).status()).toBe(200);
    const viewer = page.getByRole("dialog", { name: /^Lab values, not signed/ });
    await expect(viewer.getByRole("button", { name: "Print", exact: true })).toBeEnabled();
    await expect(viewer.getByRole("link", { name: "Download" })).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: "Open in new tab" })).toHaveCount(0);
    await shot(page, "manager-approved-values");
    await viewer.getByRole("button", { name: "Close" }).click();

    await reports
      .getByRole("listitem")
      .filter({ hasText: "Signed lab report" })
      .getByRole("button", { name: /^Print/ })
      .click();
    const signed = page.getByRole("dialog", { name: /^Lab report/ });
    await expect(signed.getByRole("link", { name: "Download" })).toBeVisible();
    await query(`UPDATE giniflow_visits SET current_status = $2 WHERE id = $1`, [
      made.visit,
      before,
    ]);
  });

  test("9c. due, credit, deposit and refund owed match the billing desk", async () => {
    const { money } = await history.patientHistory(made.patient, db);
    const payable = bill.bill.totals.payable;
    expect(money).toMatchObject({
      due: { hospital: 0, pharmacy: 0 },
      deposit: { hospital: 0, pharmacy: 0, held: 0 },
      refundOwed: payable,
      billed: 0,
      paid: payable,
    });
    const row = (await section("bills")).find((item) => item.id === bill.bill.id);
    expect(row).toMatchObject({ refundOwed: payable, returned: payable, refunded: 0, due: 0 });

    const later = await finalBill(ids, "Later", [{ item: ids.brace }], { payLater: true });
    const owes = later.bill.patient_id;
    await receiveDeposit(owes, { mode: "cash", amount: 300 }, desk, db);
    await query(
      `INSERT INTO pharmacy_bills (bill_no, series, fy, sale_type, patient_id, location_id, status,
                                   finalised_at, gross_amount, taxable_amount, net_amount,
                                   paid_amount, pay_later)
       SELECT $1, 'PH', '2026-27', 'opd', $2, location_id, 'final', NOW(), 150, 150, 150, 50, TRUE
         FROM pharmacy_bills WHERE id = $3`,
      [`PH-G223L-${tag}`, owes, pharmacyBill.id],
    );
    const { money: owed } = await history.patientHistory(owes, db);
    const { file_no: owingFile } = await one(`SELECT file_no FROM patients WHERE id = $1`, [owes]);
    const register = await listDuesRegister({ q: owingFile }, db);
    expect(register.rows.map((due) => due.outstanding)).toEqual([owed.due.hospital]);
    expect(owed).toMatchObject({
      due: { hospital: later.bill.totals.payable, pharmacy: 10000 },
      credit: { hospital: later.bill.totals.payable, pharmacy: 10000 },
      deposit: { hospital: 30000, pharmacy: 0 },
      refundOwed: 0,
    });
    const rows = await section("bills", owes);
    expect(rows.map((item) => [item.kind, item.due, item.payLater]).sort()).toEqual([
      ["hospital", later.bill.totals.payable, true],
      ["pharmacy", 10000, true],
    ]);
    owing = owes;
  });

  const openEveryTab = async (page) => {
    const tab = (name) => page.getByRole("button", { name: new RegExp(`^${name}`) });
    await expect(page.getByText(bill.bill.bill_no, { exact: true })).toBeVisible();
    await shot(page, "bills");
    await tab("Prescriptions").click();
    await expect(page.getByRole("button", { name: /^View Prescription/ })).toBeVisible();
    await tab("Lab reports").click();
    await expect(page.getByText("Approved", { exact: true })).toBeVisible();
    await expect(page.getByText("Old thyroid report")).toBeVisible();
    await expect(page.getByText(/Not ready|TSH|Creatinine/)).toHaveCount(0);
    await shot(page, "lab");
    await tab("Other reports").click();
    await expect(page.getByText("Chest X-ray", { exact: true })).toBeVisible();
    await expect(page.getByText("Category card")).toHaveCount(0);
    await tab("Bills").click();
  };

  test("10. the page searches, opens the patient, shows a bill PDF and survives refresh", async ({
    page,
  }) => {
    await loginAs(page, "reception");
    const box = () => page.getByLabel("Search patients");
    await gotoReady(page, "/patient-history", box);
    await box().fill("zzzz nobody");
    await expect(page.getByText("No patient matches “zzzz nobody”")).toBeVisible();
    await box().fill(PHONE);
    await page.getByRole("button", { name: NAME }).click();
    await expect(page).toHaveURL(new RegExp(`/patient-history/${made.patient}$`));
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    await openEveryTab(page);
    await page.getByRole("button", { name: `Bill ${bill.bill.bill_no}`, exact: true }).click();
    await expect(page.locator("canvas.pdf-js-page").first()).toBeVisible({ timeout: 30000 });
    await shot(page, "pdf");
    await page.keyboard.press("Escape");
    await expect(page.locator("canvas.pdf-js-page")).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    await page.setViewportSize({ width: 820, height: 1100 });
    await shot(page, "tablet");
    await page.getByRole("button", { name: "Back" }).click();
    await expect(page).toHaveURL(/\/patient-history$/);
  });

  test("10b. clicking anywhere on a row opens that row's patient", async ({ page }) => {
    await loginAs(page, "reception");
    const box = () => page.getByLabel("Search patients");
    const shared = `98${digits.slice(-7)}`;
    const pair = [made.patient, other.bill.patient_id];
    for (const [index, patientId] of pair.entries())
      await query(`UPDATE patients SET alt_phone = ARRAY[$2] WHERE id = $1`, [
        patientId,
        `${shared}${index}`,
      ]);
    for (const patientId of pair) {
      const { name } = await one(`SELECT name FROM patients WHERE id = $1`, [patientId]);
      await gotoReady(page, "/patient-history", box);
      await box().fill(shared);
      const rows = page.getByRole("listitem").filter({ has: page.locator(".lab-pt__open") });
      await expect(rows.nth(1)).toBeVisible();
      const row = await rows.filter({ hasText: name }).boundingBox();
      await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
      await expect(page).toHaveURL(new RegExp(`/patient-history/${patientId}$`));
    }
  });

  test("11. a patient with nothing saved gets a plain empty message", async ({ page }) => {
    const { id } = await one(`INSERT INTO patients (name, file_no) VALUES ($1, $2) RETURNING id`, [
      `Gtwotwothree ${"Verylongname ".repeat(8)}`,
      `F4Empty-${tag}`,
    ]);
    await loginAs(page, "reception");
    await gotoReady(page, `/patient-history/${id}`, () => page.getByText("No bills found"));
    await shot(page, "empty");
    await gotoReady(page, "/patient-history/2147483600", () =>
      page.getByText("That patient could not be found"),
    );
    await query(`DELETE FROM patients WHERE id = $1`, [id]);
  });

  test("11b. a patient not booked today is found by file number from the reception page", async ({
    page,
  }) => {
    await query(`UPDATE giniflow_visits SET visit_date = visit_date - 400 WHERE patient_id = $1`, [
      owing,
    ]);
    await query(
      `UPDATE appointments SET appointment_date = appointment_date - 400 WHERE patient_id = $1`,
      [owing],
    );
    const { name, file_no: fileNo } = await one(
      `SELECT name, file_no FROM patients WHERE id = $1`,
      [owing],
    );
    await loginAs(page, "reception");
    const box = () => page.getByLabel("Search today's arrivals");
    await gotoReady(page, "/giniflow/station/reception", box);
    await box().fill(fileNo);
    await page.getByRole("link", { name: "see their patient history" }).click();
    await page.getByRole("button", { name }).click();
    const money = page.getByRole("region", { name: "Money summary" });
    await expect(money).toContainText("Deposit left₹300");
    await expect(page.getByText("Due on credit").first()).toBeVisible();
    const count = page.getByRole("button", { name: /^Bills/ }).locator(".st-tab-n");
    await expect(count).toHaveText("2");
    await expect(count).not.toHaveCSS("color", "rgb(255, 255, 255)");
    await shot(page, "owing");
  });

  test("12. History on the reception page opens the right patient", async ({ page }) => {
    await loginAs(page, "reception");
    await gotoReady(page, "/giniflow/station/reception", () =>
      page.getByRole("link", { name: "Patient history" }).first(),
    );
    const row = page.locator(".rec-pt", { hasText: FILE_NO });
    await row.getByRole("button", { name: "History", exact: true }).click();
    const panel = page.getByRole("dialog", { name: `History of ${NAME}` });
    await expect(panel).toContainText(FILE_NO);
    await shot(page, "panel");
    await openEveryTab(page);
    const pane = await panel.boundingBox();
    expect(pane.width).toBe(700);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await shot(page, "panel-phone");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  test("13. a nurse cannot open the page", async ({ page }) => {
    await loginAs(page, "nurse");
    await page.goto(`/patient-history/${made.patient}`);
    await expect(page.locator("main, #root").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(FILE_NO)).toHaveCount(0);
    await expect(page.getByLabel("Record type")).toHaveCount(0);
  });
});
