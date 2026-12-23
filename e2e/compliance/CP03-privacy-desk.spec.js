import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { anonymousApi, apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { pickOption } from "../helpers/pickers.mjs";

const REQUESTS = "/api/privacy/requests";
const LOG = "/api/privacy/access-log";

test("only an admin can open the privacy desk", async () => {
  for (const role of ["reception", "banshali"]) {
    const api = await apiAs(role);
    expect((await api.get(REQUESTS)).status(), role).toBe(403);
    expect((await api.get(LOG)).status(), role).toBe(403);
  }
  expect((await (await anonymousApi()).get(LOG)).status()).toBe(403);
  expect((await (await apiAs("admin")).get(REQUESTS)).ok()).toBe(true);
});

test("a request keeps its history, is due in 30 days and can't be reopened", async () => {
  const api = await apiAs("admin");
  const patient = await buildPatient();
  const data = { patient_id: patient.id, kind: "access", details: "Wants a copy of reports" };
  const created = await (await api.post(REQUESTS, { data })).json();
  expect(created.status).toBe("open");
  const due = await one(
    `SELECT due_on - (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS days
       FROM privacy_requests WHERE id = $1`,
    [created.id],
  );
  expect(due.days).toBe(30);

  const move = (status, note) =>
    api.post(`${REQUESTS}/${created.id}/status`, { data: { status, note } });
  expect((await move("completed", "")).status()).toBe(400);
  expect((await move("in_progress", "Collecting reports")).ok()).toBe(true);
  const done = await (await move("completed", "Copy handed over")).json();
  expect(done.events.map((e) => e.status)).toEqual(["open", "in_progress", "completed"]);
  expect((await move("in_progress", "Try to reopen")).status()).toBe(409);
  await expect(
    query("DELETE FROM privacy_request_events WHERE request_id = $1", [created.id]),
  ).rejects.toThrow(/append-only/);
  expect((await api.post(REQUESTS, { data: { ...data, patient_id: 999999999 } })).status()).toBe(
    404,
  );
});

test("the access log can be searched by patient, section and Indian day", async () => {
  const api = await apiAs("admin");
  const patient = await buildPatient();
  await query(
    `INSERT INTO patient_access_log (at, doctor_id, patient_id, section)
     VALUES ('2026-12-01 20:00+00', 1, $1, 'labs'), ('2026-12-01 10:00+00', 1, $1, 'chart')`,
    [patient.id],
  );
  const find = async (params) =>
    (await (await api.get(LOG, { params: { patient: patient.file_no, ...params } })).json()).data;
  expect((await find({})).map((r) => r.section)).toEqual(["labs", "chart"]);
  expect((await find({ section: "labs" })).length).toBe(1);
  expect((await find({ from: "2026-12-02", to: "2026-12-02" })).map((r) => r.section)).toEqual([
    "labs",
  ]);
  expect((await api.get(LOG, { params: { from: "bad" } })).status()).toBe(400);
});

test("an admin logs and closes a request on screen", async ({ page }) => {
  const patient = await buildPatient();
  await loginAs(page, "admin");
  await gotoReady(page, "/settings/privacy", () =>
    page.getByRole("heading", { name: "Patient requests" }),
  );
  await page.getByRole("button", { name: "New request" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Find the patient").fill(patient.file_no);
  await dialog.getByRole("button", { name: patient.name }).click();
  await pickOption(dialog, "What the patient is asking for", "Deletion");
  await dialog.getByLabel("Details").fill("Asked at the desk, ID checked");
  await dialog.getByRole("button", { name: "Log request" }).click();
  await expect(dialog).toHaveCount(0);

  const row = page.getByRole("row", { name: patient.name });
  await expect(row).toContainText("Open");
  await page.screenshot({ path: "e2e/.artifacts/privacy-requests.png" });
  await row.getByRole("button", { name: /Open request/ }).click();
  await pickOption(dialog, "Move to", "Rejected");
  await dialog.getByLabel(/What was done/).fill("Record must be kept by law");
  await page.screenshot({ path: "e2e/.artifacts/privacy-request-dialog.png" });
  await dialog.getByRole("button", { name: "Save update" }).click();
  await expect(row).toHaveCount(0);

  await page.getByRole("link", { name: "Record access" }).click();
  await expect(page.getByRole("heading", { name: "Record access" })).toBeVisible();
  await page.getByLabel("Search by patient").fill("no-such-patient");
  await expect(page.getByText("No entries match the current filters.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("table")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "e2e/.artifacts/privacy-access-phone.png" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a copy of records downloads for an access request only, and is logged", async () => {
  const api = await apiAs("admin");
  const patient = await buildPatient();
  await query(
    `INSERT INTO lab_results (patient_id, test_name, result, unit, test_date)
     VALUES ($1, 'HbA1c <check>', 7.2, '%', '2026-12-01')`,
    [patient.id],
  );
  const ask = async (kind) =>
    (
      await api.post(REQUESTS, {
        data: { patient_id: patient.id, kind, details: "Asked at the desk" },
      })
    ).json();
  const copy = await api.get(`${REQUESTS}/${(await ask("access")).id}/record-copy.pdf`);
  expect(copy.status()).toBe(200);
  const pdf = await copy.body();
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  fs.writeFileSync("e2e/.artifacts/record-copy.pdf", pdf);
  const nominee = await ask("nominee");
  expect(nominee.kind).toBe("nominee");
  expect((await api.get(`${REQUESTS}/${nominee.id}/record-copy.pdf`)).status()).toBe(409);
  const reception = await apiAs("reception");
  expect((await reception.get(`${REQUESTS}/${nominee.id}/record-copy.pdf`)).status()).toBe(403);

  await api.get("/api/patients", { params: { q: patient.file_no } });
  const logged = (sql, params) => async () => (await one(sql, params))?.detail ?? null;
  await expect
    .poll(
      logged("SELECT detail FROM patient_access_log WHERE section = 'export' AND patient_id = $1", [
        patient.id,
      ]),
      { timeout: 15000 },
    )
    .toBe("copy of records");
  const searches = "SELECT COUNT(*)::int AS n FROM patient_access_log WHERE section = 'search'";
  await expect.poll(async () => (await one(searches)).n, { timeout: 15000 }).toBeGreaterThan(0);
});
