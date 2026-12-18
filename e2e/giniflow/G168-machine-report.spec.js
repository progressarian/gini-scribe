import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { pickDate, pickOption } from "../helpers/pickers.mjs";
import { USERS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = crypto.randomBytes(3).toString("hex");
const DAY_MS = 86400000;
const shift = (day, n) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const today = shift(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10), 0);
const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
const monday = shift(today, -weekday);
const monthStart = `${today.slice(0, 8)}01`;
const lastMonthEnd = shift(monthStart, -1);
const lastMonthStart = `${lastMonthEnd.slice(0, 8)}01`;
const yearStart = `${today.slice(0, 4)}-01-01`;
const busyDay = shift(today, -100);

const RANGES = {
  Today: [today, today],
  "This week": [monday, today],
  "This month": [monthStart, today],
  "Last month": [lastMonthStart, lastMonthEnd],
  "This year": [yearStart, today],
};

const expected = [];
const patients = [];
let addedXray = false;

async function patient(label) {
  const { id } = await one(
    `INSERT INTO patients (name, file_no, phone, age, sex) VALUES ($1, $2, '9800000168', 55, 'Male')
     RETURNING id`,
    [`G168 ${label} ${tag}`, `G168${label}${tag}`.slice(0, 30)],
  );
  patients.push(id);
  return id;
}

async function file(id, type, day, more = {}) {
  await query(
    `INSERT INTO documents (patient_id, doc_type, title, doc_date, source, uploaded_by_patient)
     VALUES ($1, $2, 'G168', $3, $4, $5)`,
    [id, type, day, more.source ?? "healthray", more.byPatient ?? false],
  );
}

async function order(id, tests, visitDay, { status = "reported", started = null } = {}) {
  const visit = await one(
    `INSERT INTO giniflow_visits (patient_id, visit_date, current_status) VALUES ($1, $2, 'exited')
     ON CONFLICT (patient_id, visit_date) DO UPDATE SET updated_at = NOW() RETURNING id`,
    [id, visitDay],
  );
  const { id: orderId } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, ordered_by, payment_status, sample_status, kind)
     VALUES ($1, $2, 'paid', $3, 'machine') RETURNING id`,
    [visit.id, USERS.admin.id, status],
  );
  for (const name of tests) {
    await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
      orderId,
      name,
    ]);
  }
  if (started) {
    await query(
      `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, occurred_at)
       VALUES ($1, 'sample', 'in_progress', ($2 || 'T10:00:00+05:30')::timestamptz)`,
      [orderId, started],
    );
  }
}

const expect1 = (station, id, day, tests) => expected.push({ station, id, day, tests });
const within = (station, [from, to]) =>
  expected.filter((e) => e.station === station && e.day >= from && e.day <= to);
const totalsOf = (rows) => ({
  patients: new Set(rows.map((r) => r.id)).size,
  tests: rows.reduce((n, r) => n + r.tests.length, 0),
});

const urlOf = (station, params, file = "") =>
  `/api/giniflow/stations/${station}/report${file}?${new URLSearchParams(params)}`;

async function sheets(buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  const summary = {};
  book.getWorksheet("Summary").eachRow((r) => (summary[r.getCell(1).value] = r.getCell(2).value));
  const rows = [];
  book.getWorksheet("Patients").eachRow((r, n) => n > 1 && rows.push(r.values.slice(1)));
  return { summary, rows, headers: book.getWorksheet("Patients").getRow(1).values.slice(1) };
}

test.describe.serial("G168 tests-done report on the machine, echo and x-ray stations", () => {
  test.beforeAll(async () => {
    const { rowCount } = await query(
      `INSERT INTO flow_step_catalog
         (id, name, default_duration_min, station, assigned_role, display_order, machine,
          machine_short_name, machine_icon, order_test_name, bill_names, report_doc_types,
          machine_station)
       VALUES ('x_ray', 'X-Ray', 10, 'Lab', 'xray_tech', 9, TRUE, 'X-Ray', '🩻', 'X-Ray',
               '{X-Ray}', '{xray}', 'xray')
       ON CONFLICT (id) DO NOTHING`,
    );
    addedXray = rowCount === 1;
    const admin = await apiAs("admin");
    const saved = await admin.patch("/api/flow/step-catalog/x_ray", { data: { name: "X-Ray" } });
    expect(saved.status()).toBe(200);
    await admin.dispose();

    const edges = [
      ...new Set([
        today,
        monday,
        shift(monday, -1),
        monthStart,
        lastMonthEnd,
        lastMonthStart,
        shift(lastMonthStart, -1),
        yearStart,
        shift(yearStart, -1),
      ]),
    ];
    for (const day of edges) {
      for (const [station, type, name] of [
        ["machine", "ecg", "ECG"],
        ["echo", "echo", "2D Echo"],
        ["xray", "xray", "X-Ray"],
      ]) {
        const id = await patient(`edge-${day}-${type}`);
        await file(id, type, day);
        expect1(station, id, day, [name]);
      }
    }

    const three = await patient("three");
    await order(three, ["ABI", "VPT", "Fundus"], today, { started: today });
    await file(three, "abi", today);
    expect1("machine", three, today, ["ABI", "VPT", "Fundus"]);

    const late = await patient("late");
    await order(late, ["TMT"], shift(today, -1), { started: today });
    await file(late, "tmt", shift(today, -1));
    expect1("machine", late, today, ["TMT"]);

    const mixed = await patient("mixed");
    await order(mixed, ["ABI"], today);
    await file(mixed, "vpt", today);
    await order(mixed, ["X-Ray"], today);
    await file(mixed, "xray", today);
    await file(mixed, "xray", today);
    expect1("machine", mixed, today, ["ABI", "VPT"]);
    expect1("xray", mixed, today, ["X-Ray"]);

    const notDone = await patient("notdone");
    await order(notDone, ["ABI"], today, { status: "paid" });
    await order(notDone, ["VPT"], today, { status: "cancelled" });
    await order(notDone, ["2D Echo"], today, { status: "in_progress", started: today });
    await file(notDone, "ecg", today, { source: "upload", byPatient: true });

    const blocked = await patient("blocked");
    await file(blocked, "ecg", today);
    await query(`UPDATE patients SET is_blocked = TRUE WHERE id = $1`, [blocked]);

    for (let i = 0; i < 30; i += 1) {
      for (const [station, type, name] of [
        ["machine", "vpt", "VPT"],
        ["echo", "echo", "2D Echo"],
        ["xray", "xray", "X-Ray"],
      ]) {
        const id = await patient(`busy${String(i).padStart(2, "0")}-${type}`);
        await file(id, type, busyDay);
        expect1(station, id, busyDay, [name]);
      }
    }
  });

  test.afterAll(async () => {
    await query(`DELETE FROM documents WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
    if (addedXray) await query(`DELETE FROM flow_step_catalog WHERE id = 'x_ray'`);
    const admin = await apiAs("admin");
    await admin.patch("/api/flow/step-catalog/echo", { data: {} });
    await admin.dispose();
  });

  for (const station of ["machine", "echo", "xray"]) {
    test(`1. ${station}: every period counts the right patients, on screen data and in Excel`, async () => {
      const api = await apiAs(`${station}_tech`);
      for (const [label, range] of [...Object.entries(RANGES), ["Custom", [busyDay, busyDay]]]) {
        const want = within(station, range);
        const params = { from: range[0], to: range[1], q: tag, pageSize: 100 };
        const res = await api.get(urlOf(station, params));
        expect(res.status(), label).toBe(200);
        const body = await res.json();
        expect(body.total, label).toBe(want.length);
        expect(body.summary, label).toMatchObject(totalsOf(want));
        const key = (id, day, tests) => `${id}|${day}|${[...tests].sort().join()}`;
        expect(body.rows.map((r) => key(r.patientId, r.date, r.tests)).sort(), label).toEqual(
          want
            .map((e) => key(e.id, e.day, e.tests))
            .sort()
            .slice(0, 100),
        );
        const xlsx = await api.get(urlOf(station, params, "/export.xlsx"));
        expect(xlsx.status(), label).toBe(200);
        const { summary, rows } = await sheets(await xlsx.body());
        expect(rows.length, label).toBe(want.length);
        expect(xlsx.headers()["content-disposition"]).toContain(`${station}-report-${range[0]}`);
        expect(summary.Patients, label).toBe(body.summary.patients);
        expect(summary["Tests done"], label).toBe(body.summary.tests);
      }
      await api.dispose();
    });
  }

  test("2. the machine filter, defaults and refusals", async () => {
    const api = await apiAs("machine_tech");
    const vpt = await (
      await api.get(urlOf("machine", { from: today, to: today, q: tag, machine: "vpt" }))
    ).json();
    expect(vpt.summary).toMatchObject({ patients: 2, tests: 2 });
    expect(vpt.rows.every((r) => r.tests.join() === "VPT")).toBe(true);
    const both = { from: today, to: today, q: tag, machine: "vpt,fundus" };
    const two = await (await api.get(urlOf("machine", both))).json();
    expect(two.summary).toMatchObject({ patients: 2, tests: 3 });
    expect(two.summary.byMachine.map((m) => [m.id, m.tests])).toEqual([
      ["vpt", 2],
      ["fundus", 1],
    ]);
    const book = await sheets(await (await api.get(urlOf("machine", both, "/export.xlsx"))).body());
    expect(book.summary).toMatchObject({ "Tests chosen": "VPT, Fundus", "Tests done": 3 });
    expect(book.rows).toHaveLength(2);
    const plain = await (await api.get(urlOf("machine", {}))).json();
    expect(plain).toMatchObject({ from: today, to: today });
    for (const bad of [
      { from: today, to: shift(today, -1) },
      { from: shift(today, -400), to: today },
      { from: "2026-02-31" },
      { machine: "echo" },
      { machine: "abi,echo" },
    ]) {
      expect((await api.get(urlOf("machine", bad))).status(), JSON.stringify(bad)).toBe(400);
    }
    const wild = await (await api.get(urlOf("machine", { from: today, to: today, q: "%" }))).json();
    expect(wild.total).toBe(0);
    await api.dispose();
  });

  test("3. a technician cannot read another station's report or file", async () => {
    for (const [role, others] of [
      ["machine_tech", ["echo", "xray"]],
      ["echo_tech", ["machine", "xray"]],
      ["xray_tech", ["machine", "echo"]],
      ["pharmacy", ["machine", "echo", "xray"]],
    ]) {
      const api = await apiAs(role);
      for (const station of others) {
        expect((await api.get(urlOf(station, {}))).status(), `${role} ${station}`).toBe(403);
        expect((await api.get(urlOf(station, {}, "/export.xlsx"))).status()).toBe(403);
      }
      await api.dispose();
    }
  });

  for (const [station, title] of [
    ["machine", "Machine Room"],
    ["echo", "Echo Station"],
    ["xray", "X-Ray Station"],
  ]) {
    test(`4. ${title} screen: periods, search, paging and a matching download`, async ({
      page,
    }) => {
      await loginAs(page, `${station}_tech`);
      const tab = page.getByRole("tab", { name: "Report", exact: true });
      await gotoReady(page, `/giniflow/station/${station}`, () => tab);
      await expect(page.getByLabel(/^Search machine tests/)).toBeVisible();
      await tab.click();
      await expect(page).toHaveURL(/view=report/);
      await expect(page.getByLabel(/^Search machine tests/)).toHaveCount(0);
      const panel = page.getByRole("region", { name: `${title} report` });
      await panel.getByRole("textbox", { name: "Search patients" }).fill(tag);
      const shows = async (range) => {
        const { patients: people, tests } = totalsOf(within(station, range));
        const totals = panel.getByLabel("Report totals").locator("dd");
        await expect(totals.nth(0)).toHaveText(String(people));
        await expect(totals.nth(1)).toHaveText(String(tests));
      };
      await shows(RANGES.Today);
      for (const label of Object.keys(RANGES).slice(1)) {
        await pickOption(panel, "Period", label);
        await shows(RANGES[label]);
      }
      await page.screenshot({ path: `e2e/.artifacts/G168-${station}-year.png` });

      await pickOption(panel, "Period", "Custom");
      await pickDate(panel, "From", busyDay);
      await pickDate(panel, "To", busyDay);
      await shows([busyDay, busyDay]);
      const rows = panel.getByRole("table", { name: "Patients tested" }).locator("tbody tr");
      await expect(rows).toHaveCount(25);
      await panel.getByRole("button", { name: /Next/ }).click();
      await expect(rows).toHaveCount(5);

      const saved = page.waitForEvent("download");
      await panel.getByRole("button", { name: "Download Excel" }).click();
      const download = await saved;
      expect(download.suggestedFilename()).toBe(`${station}-report-${busyDay}-to-${busyDay}.xlsx`);
      const file = await sheets(await readFile(await download.path()));
      expect(file.rows).toHaveLength(30);
      expect(file.summary.Patients).toBe(30);
      expect(file.headers).toEqual([
        "Date",
        "Patient",
        "UHID",
        "Age",
        "Sex",
        "Tests done",
        "Number of tests",
        "Ordered by",
      ]);
      expect(file.rows[0][0].toISOString().slice(0, 10)).toBe(busyDay);

      await panel.getByRole("textbox", { name: "Search patients" }).fill("nobody-has-this");
      await expect(panel).toContainText("No tests in this period match the filters.");
      await expect(panel.getByRole("button", { name: "Download Excel" })).toBeDisabled();
      await panel.getByRole("button", { name: "Clear filters" }).click();
      await pickDate(panel, "To", shift(busyDay, -1));
      await expect(panel.getByRole("alert")).toHaveText("The start date is after the end date.");

      await page.reload();
      await expect(panel).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `e2e/.artifacts/G168-${station}-phone.png` });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await page.getByRole("tab", { name: "Queue", exact: true }).click();
      await expect(page.getByLabel(/^Search machine tests/)).toBeVisible();
    });
  }

  test("5. the test filter and a failed load", async ({ page }) => {
    await loginAs(page, "machine_tech");
    const panel = page.getByRole("region", { name: "Machine Room report" });
    await gotoReady(page, "/giniflow/station/machine?view=report", () => panel);
    await panel.getByRole("textbox", { name: "Search patients" }).fill(tag);
    const totals = panel.getByLabel("Report totals").locator("dd");
    const tests = panel.getByRole("group", { name: "Tests", exact: true });
    await expect(totals.nth(1)).toHaveText(String(totalsOf(within("machine", RANGES.Today)).tests));
    await tests.getByRole("button", { name: "All tests" }).click();
    const chooser = page.getByRole("dialog", { name: "Choose tests" });
    await chooser.getByRole("checkbox", { name: "VPT" }).check();
    await chooser.getByRole("checkbox", { name: "Fundus" }).check();
    await page.screenshot({ path: "e2e/.artifacts/G168-machine-tests-open.png" });
    await chooser.getByRole("button", { name: "Apply" }).click();
    await expect(tests.getByRole("button")).toContainText("VPT, Fundus");
    await expect(totals.nth(0)).toHaveText("2");
    await expect(totals.nth(1)).toHaveText("3");
    const saved = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Download Excel" }).click();
    const picked = await sheets(await readFile(await (await saved).path()));
    expect(picked.summary["Tests done"]).toBe(3);
    await page.screenshot({ path: "e2e/.artifacts/G168-machine-filter.png" });
    await page.route("**/stations/machine/report?*", (route) =>
      route.fulfill({ status: 400, json: { error: "Report is unavailable" } }),
    );
    await pickOption(panel, "Period", "This month");
    await expect(panel.getByRole("alert")).toContainText("Report is unavailable");
    await page.unroute("**/stations/machine/report?*");
    await panel.getByRole("button", { name: "Try again" }).click();
    await expect(panel.getByRole("table", { name: "Patients tested" })).toBeVisible();
  });
});
