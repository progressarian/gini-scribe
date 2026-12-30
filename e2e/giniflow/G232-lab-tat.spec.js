import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { one, query } from "../helpers/db.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { extraVisit, newTag, setUp, tearDown } from "../billing/phase4/p4-bills-fixture.mjs";
import { formatDate } from "../../shared/dateFormat.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const tag = newTag();
const TABLE = "Turnaround time by patient";
const shot = (page, name) =>
  process.env.E2E_SHOTS && page.screenshot({ path: `${process.env.E2E_SHOTS}/labtat-${name}.png` });
const n = (tiles, key) => tiles.find((tile) => tile.key === key);
let ids;
let api;
let people;

const at = (time) => `${ids.day}T${time}+05:30`;
const instant = (time) => new Date(at(time)).toISOString();
const shownDay = () => formatDate(ids.day);

const report = async (params = {}) => {
  const search = new URLSearchParams({ from: ids.day, to: ids.day, q: tag, ...params });
  const res = await api.get(`/api/lab-reports/tat?${search}`);
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
};

const patientsIn = (part) => part.rows.filter((row) => row.depth === 2);

async function order(visit, status, events, { kind = "lab", outside = false } = {}) {
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, sample_status, kind, is_outsourced)
     VALUES ($1, 'today', 'paid', $2, $3, $4) RETURNING id`,
    [visit, status, kind, outside],
  );
  await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
    id,
    kind === "lab" ? ids.hba1cName : ids.abiName,
  ]);
  for (const [step, time, meta = null] of events)
    await query(
      `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, occurred_at, meta)
       VALUES ($1, 'sample', $2, $3::timestamptz, COALESCE($4::jsonb, '{}'::jsonb))`,
      [id, step, at(time), meta ? JSON.stringify(meta) : null],
    );
  return id;
}

async function bill(person, time, orders, items = [ids.hba1c, ids.abi]) {
  const { id } = await one(
    `INSERT INTO bills (patient_id, visit_id, bill_date, status, bill_type)
     VALUES ($1, $2, $3::date, 'draft', 'invoice') RETURNING id`,
    [person.patient, person.visit, ids.day],
  );
  for (const [index, orderId] of orders.entries())
    await query(
      `INSERT INTO bill_lines (bill_id, visit_id, line_no, service_item_id, group_code, subgroup_code,
         bill_name, quantity, base_rate, rate, listed_actual, actual_amount, listed_discount, discount,
         taxable, cgst, sgst, patient_payable, is_live, tax_rate_pct, lab_order_id, source)
       VALUES ($1,$2,$3,$4,$5,$6,'Lab test',1,100,100,100,100,0,0,100,0,0,100,TRUE,0,$7,'lab_order')`,
      [id, person.visit, index + 1, items[index], `P4G-${tag}`, `P4S-${tag}`, orderId],
    );
  const billNo = `G232-${person.patient}-${tag}`;
  await query(
    `UPDATE bills SET status = 'final', finalised_at = $2::timestamptz, bill_no = $3,
            series = 'G232', fy = $4 WHERE id = $1`,
    [id, at(time), billNo, ids.fy],
  );
  return billNo;
}

test.describe.serial("G232 the lab TAT page", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    api = await apiAs("lab_admin");
    const visit = (label) => extraVisit(ids, label, { healthray: false });
    people = {
      timed: await visit("TatA"),
      pending: await visit("TatB"),
      unbilled: await visit("TatC"),
      early: await visit("TatD"),
      outside: await visit("TatE"),
      home: await visit("TatF"),
      machine: await visit("TatG"),
    };
    people.timed.billNo = await bill(people.timed, "09:00:00", [
      await order(people.timed.visit, "uploaded", [
        ["sample_collected", "09:06:00"],
        ["uploaded", "09:40:00"],
      ]),
      await order(people.timed.visit, "uploaded", [
        ["sample_collected", "09:08:00"],
        ["uploaded", "10:02:00"],
      ]),
    ]);
    await bill(people.pending, "09:10:00", [
      await order(people.pending.visit, "processing", [["sample_collected", "09:20:00"]]),
    ]);
    await order(people.unbilled.visit, "uploaded", [
      ["sample_collected", "09:30:00"],
      ["uploaded", "10:00:00"],
    ]);
    await bill(people.early, "10:00:00", [
      await order(people.early.visit, "uploaded", [
        ["sample_collected", "09:50:00"],
        ["uploaded", "11:00:00"],
      ]),
    ]);
    await bill(people.outside, "09:00:00", [
      await order(
        people.outside.visit,
        "uploaded",
        [
          ["sample_collected", "09:05:00"],
          ["uploaded", "15:00:00"],
        ],
        { outside: true },
      ),
    ]);
    await bill(people.home, "09:00:00", [
      await order(people.home.visit, "uploaded", [
        ["sample_collected", "08:55:00", { site: "home", collectedAt: instant("07:00:00") }],
        ["uploaded", "12:00:00"],
      ]),
    ]);
    await bill(
      people.machine,
      "09:00:00",
      [
        await order(people.machine.visit, "reported", [["reported", "09:40:00"]], {
          kind: "machine",
        }),
      ],
      [ids.abi],
    );
  });

  test.afterAll(async () => {
    await api?.dispose();
    await tearDown(ids);
  });

  test("1. in-house patients are timed from the finalised bill, one row each", async () => {
    const { filters, tiles, sections } = await report();
    expect(filters.scope).toBe("in_house");
    const [part] = sections;
    expect(part.count).toBe(4);
    expect(part.columns.map((column) => column.key)).toEqual([
      "label",
      "file_no",
      "sex",
      "bill_no",
      "invoice_at",
      "collected_at",
      "ready_at",
      "waiting",
      "reporting",
      "status",
    ]);
    const [day, ...rest] = part.rows;
    expect(day).toMatchObject({
      depth: 1,
      label: `${shownDay()} · 4 patients`,
      waiting: 480,
      reporting: 3660,
    });
    expect(patientsIn(part)).toHaveLength(4);
    expect(rest.map((row) => [row.label, row.waiting, row.reporting, row.status])).toEqual([
      [`P4 TatA ${tag}`, 360, 3720, "Ready"],
      [`P4 TatB ${tag}`, 600, null, "Report pending"],
      [`P4 TatD ${tag}`, null, 3600, "Sample before bill"],
      [`P4 TatC ${tag}`, null, null, "Not billed"],
    ]);
    expect(rest[0]).toMatchObject({
      file_no: `F4TatA-${tag}`,
      sex: "Male",
      bill_no: people.timed.billNo,
      invoice_at: "9:00 am",
      collected_at: "9:06 am",
      ready_at: "10:02 am",
    });
    expect(rest[3]).toMatchObject({ bill_no: null, invoice_at: null });
    expect(n(tiles, "tat_patients").value).toBe(4);
    expect(n(tiles, "avg_waiting")).toMatchObject({
      kind: "duration",
      value: 480,
      sub: "2 of 4 patients timed",
    });
    expect(n(tiles, "avg_reporting")).toMatchObject({ value: 3660, sub: "2 of 4 patients timed" });
    expect(n(tiles, "tat_pending").value).toBe(1);
  });

  test("2. outside, home and machine tests are separate, and All shows every patient", async () => {
    const only = async (scope) => {
      const { tiles, sections } = await report({ scope });
      return { tiles, rows: patientsIn(sections[0]), columns: sections[0].columns };
    };
    const outside = await only("outside");
    expect(outside.rows.map((row) => [row.label, row.waiting, row.reporting])).toEqual([
      [`P4 TatE ${tag}`, 300, 21600],
    ]);
    const home = await only("home");
    expect(home.rows).toHaveLength(1);
    expect(home.rows[0]).toMatchObject({
      label: `P4 TatF ${tag}`,
      collected_at: "7:00 am",
      waiting: null,
      reporting: 10800,
      status: "Sample before bill",
    });
    const machine = await only("machine");
    expect(machine.rows.map((row) => [row.label, row.waiting, row.reporting, row.status])).toEqual([
      [`P4 TatG ${tag}`, null, 2400, "Ready"],
    ]);
    const all = await only("all");
    expect(all.rows).toHaveLength(7);
    expect(n(all.tiles, "tat_patients").value).toBe(7);
    expect(all.columns.at(-1)).toMatchObject({ key: "tests", label: "Tests" });
    expect(all.rows.find((row) => row.label === `P4 TatE ${tag}`).tests).toBe("Outside lab");
    expect(all.rows.find((row) => row.label === `P4 TatA ${tag}`).tests).toBe("In-house lab");
  });

  test("3. the date range and the patient search narrow it", async () => {
    const earlier = (await one(`SELECT ($1::date - 1)::text AS day`, [ids.day])).day;
    const yesterday = await report({ from: earlier, to: earlier });
    expect(n(yesterday.tiles, "tat_patients").value).toBe(0);
    expect(yesterday.sections[0].rows).toEqual([]);
    const month = await report({ from: `${ids.day.slice(0, 8)}01` });
    expect(n(month.tiles, "tat_patients").value).toBe(4);
    const single = await report({ q: `F4TatB-${tag}` });
    expect(patientsIn(single.sections[0]).map((row) => row.label)).toEqual([`P4 TatB ${tag}`]);
    expect(n(single.tiles, "avg_waiting").value).toBe(600);
    expect(n(await report({ q: `nobody-${tag}` }).then((r) => r.tiles), "tat_patients").value).toBe(
      0,
    );
  });

  test("4. bad requests are refused, other roles cannot open it, and it is not a Lab Report tab", async () => {
    const status = async (client, path) => (await client.get(`/api/lab-reports${path}`)).status();
    expect(await status(api, "/tat?scope=everything")).toBe(400);
    expect(await status(api, "/tat?group=ANY")).toBe(400);
    expect(await status(api, "/workload?scope=all")).toBe(400);
    expect(await status(api, "/tat?from=2026-12-31&to=2026-12-01")).toBe(400);
    for (const role of ["lab", "reception", "nurse"]) {
      const other = await apiAs(role);
      expect(await status(other, "/tat"), role).toBe(403);
      expect(await status(other, "/tat/export.xlsx"), role).toBe(403);
      await other.dispose();
    }
    const catalog = await (await api.get("/api/lab-reports")).json();
    expect(catalog.reports.find((item) => item.key === "tat")).toMatchObject({
      title: "Turnaround time",
      filters: ["scope"],
      search: true,
      standalone: true,
    });
    expect(catalog.reports.filter((item) => item.standalone).map((item) => item.key)).toEqual([
      "tat",
    ]);
  });

  for (const role of ["admin", "lab_admin"]) {
    test(`5. ${role} opens it from the menu, filters it and downloads the Excel`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1366, height: 900 });
      await loginAs(page, role);
      const table = page.getByRole("table", { name: TABLE });
      await gotoReady(page, "/lab-tat?range=today", () => table);
      await expect(page.getByRole("tablist", { name: "Lab reports" })).toHaveCount(0);
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: /^Billing/ })
        .click();
      await expect(
        page.getByRole("list", { name: "Billing" }).getByRole("link", { name: "Lab TAT" }),
      ).toBeVisible();
      await shot(page, `menu-${role}`);
      await page.mouse.move(900, 700);
      await expect(page.getByRole("list", { name: "Billing" })).toBeHidden();

      const box = page.getByRole("textbox", { name: "Search patients" });
      await box.fill(tag);
      const rows = table.locator("tbody tr");
      await expect(rows).toHaveCount(5);
      await expect(rows.nth(0)).toContainText(`${shownDay()} · 4 patients`);
      await expect(rows.nth(0)).toContainText("8 min");
      await expect(rows.nth(0)).toContainText("1 h 01 min");
      await expect(rows.nth(1)).toContainText(`P4 TatA ${tag}`);
      await expect(rows.nth(1)).toContainText("6 min");
      await expect(rows.nth(1)).toContainText("1 h 02 min");
      await expect(rows.nth(1)).toContainText("Ready");
      await expect(rows.nth(4)).toContainText("Not billed");
      const totals = page.getByRole("group", { name: "Totals for this report" });
      await expect(totals).toContainText("Total patients");
      await expect(totals).toContainText("Avg waiting TAT");
      await expect(totals).toContainText("8 min");
      await expect(totals).toContainText("Avg reporting TAT");
      await expect(totals).toContainText("1 h 01 min");
      await expect(totals).toContainText("2 of 4 patients timed");
      await shot(page, `in-house-${role}`);

      await rows.nth(0).getByRole("button").click();
      await expect(rows).toHaveCount(1);
      await rows.nth(0).getByRole("button").click();
      await expect(rows).toHaveCount(5);

      await page.getByRole("button", { name: "Tests" }).click();
      await page.getByRole("option", { name: "All tests" }).click();
      await expect(rows).toHaveCount(8);
      await expect(table.getByRole("columnheader", { name: "Tests" })).toBeVisible();
      expect(page.url()).toContain("scope=all");
      await shot(page, `all-${role}`);

      const saved = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download Excel" }).click();
      const file = await saved;
      expect(file.suggestedFilename()).toBe(`lab-turnaround-${ids.day}-to-${ids.day}.xlsx`);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(await readFile(await file.path()));
      expect(book.worksheets).toHaveLength(1);
      const ws = book.worksheets[0];
      expect(ws.getCell("B2").value).toContain("Lab Report | OPD | Turnaround time");
      expect(ws.getCell("B2").value).toContain("Tests: All tests");
      expect(ws.getCell("B2").value).toContain(`Search: ${tag}`);
      expect(ws.getRow(11).values.slice(1)).toEqual([
        "SR. NO",
        "DATE OF VISIT",
        "PATIENT NAME",
        "UHID",
        "GENDER",
        "BILL NO.",
        "INVOICE TIME",
        "SAMPLE COLLECTED",
        "REPORT READY",
        "WAITING TAT",
        "REPORTING TAT",
        "STATUS",
        "TESTS",
      ]);
      const first = ws.getRow(12);
      expect(first.getCell(2).value).toBe(ids.day);
      expect(first.getCell(3).value).toBe(`P4 TatA ${tag}`);
      expect(first.getCell(7).value).toBe(`${shownDay()} 9:00 AM`);
      expect(first.getCell(10).value).toEqual(new Date("1899-12-30T00:06:00.000Z"));
      expect(first.getCell(11).value).toEqual(new Date("1899-12-30T01:02:00.000Z"));
      expect(first.getCell(10).numFmt).toBe("[h]:mm:ss");
      expect(ws.getRow(19).getCell(1).value).toBeNull();
      expect(ws.getRow(20).getCell(1).value).toBe("Total patients: 7");

      await box.fill(`nobody-${tag}`);
      await expect(page.getByText("Nothing to show")).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(box).toHaveValue("");
      expect(page.url()).not.toContain("scope=");
    });
  }

  test("6. the date presets and a custom range change the dates sent", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await loginAs(page, "lab_admin");
    const table = page.getByRole("table", { name: TABLE });
    await gotoReady(page, "/lab-tat?range=today", () =>
      page.getByRole("button", { name: "Dates" }),
    );
    const box = page.getByRole("textbox", { name: "Search patients" });
    await box.fill(tag);
    await expect(table.locator("tbody tr")).toHaveCount(5);
    for (const [preset, count] of [
      ["Yesterday", 0],
      ["This month", 5],
    ]) {
      await page.getByRole("button", { name: "Dates" }).click();
      await page.getByRole("option", { name: preset, exact: true }).click();
      if (count) await expect(table.locator("tbody tr")).toHaveCount(count);
      else await expect(page.getByText("Nothing to show")).toBeVisible();
    }
    await page.goto(`/lab-tat?range=custom&from=${ids.day}&to=${ids.day}&scope=outside`);
    await box.fill(tag);
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(table.locator("tbody tr").nth(1)).toContainText(`P4 TatE ${tag}`);
    await expect(table.locator("tbody tr").nth(1)).toContainText("6 h 00 min");
    await shot(page, "outside");
  });

  test("7. the Lab Report page has no TAT tab and the phone layout does not scroll sideways", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await loginAs(page, "lab_admin");
    await gotoReady(page, "/lab-reports?range=today", () =>
      page.getByRole("tab", { name: "Workload" }),
    );
    await expect(page.getByRole("tab", { name: "Turnaround time" })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoReady(page, "/lab-tat?range=today&scope=all", () =>
      page.getByRole("group", { name: "Totals for this report" }),
    );
    await page.getByRole("textbox", { name: "Search patients" }).fill(tag);
    await expect(page.getByRole("table", { name: TABLE })).toBeVisible();
    const wider = await page
      .locator(".lab-room .scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wider).toBeLessThanOrEqual(0);
    await shot(page, "phone");
  });
});
