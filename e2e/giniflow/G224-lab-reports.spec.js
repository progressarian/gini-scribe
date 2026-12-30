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
const group = `P4G-${tag}`;
const shot = (page, name) =>
  process.env.E2E_SHOTS &&
  page.screenshot({ path: `${process.env.E2E_SHOTS}/labreport-${name}.png` });
const n = (tiles, key) => tiles.find((tile) => tile.key === key).value;
let ids;
let api;
let before;
let first;

const report = async (key, params = {}) => {
  const query = new URLSearchParams({ from: ids.day, to: ids.day, ...params });
  const res = await api.get(`/api/lab-reports/${key}?${query}`);
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
};

async function bill(
  visit,
  patient,
  lines,
  { type = "invoice", original = null, day = ids.day } = {},
) {
  const { id } = await one(
    `INSERT INTO bills (patient_id, visit_id, bill_date, status, bill_type, original_bill_id)
     VALUES ($1, $2, $3::date, 'draft', $4, $5) RETURNING id`,
    [patient, visit, day, type, original],
  );
  const made = [];
  for (const [index, line] of lines.entries()) {
    const net = line.amount - line.discount + line.tax;
    made.push(
      await one(
        `INSERT INTO bill_lines (bill_id, visit_id, line_no, service_item_id, group_code, subgroup_code,
           bill_name, quantity, base_rate, rate, listed_actual, actual_amount, listed_discount, discount,
           taxable, cgst, sgst, patient_payable, credited_line_id, is_live, tax_rate_pct, lab_order_id, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8::numeric,$8,$8,$8,$9::numeric,$9,$8::numeric-$9::numeric,
                 $10::numeric/2,$10::numeric/2,$11,$12,$13,18,$14,$15) RETURNING id`,
        [
          id,
          visit,
          index + 1,
          line.item,
          group,
          `P4S-${tag}`,
          line.name,
          line.amount,
          line.discount,
          line.tax,
          net,
          line.credits ?? null,
          type === "invoice",
          line.order ?? null,
          line.order ? "lab_order" : "added",
        ],
      ),
    );
  }
  await query(
    `UPDATE bills SET status = 'final', finalised_at = now(), bill_no = $2, series = 'G224', fy = $3 WHERE id = $1`,
    [id, `G224-${type}-${patient}-${day}-${tag}`, ids.fy],
  );
  return { id, lines: made };
}

async function order(visit, status, tests, events = []) {
  const { id } = await one(
    `INSERT INTO giniflow_lab_orders (visit_id, urgency, payment_status, sample_status, kind)
     VALUES ($1, 'today', 'paid', $2, 'lab') RETURNING id`,
    [visit, status],
  );
  for (const name of tests)
    await query(`INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name) VALUES ($1, $2)`, [
      id,
      name,
    ]);
  for (const [step, time] of events)
    await query(
      `INSERT INTO giniflow_lab_order_events (lab_order_id, track, status, occurred_at)
       VALUES ($1, 'sample', $2, ($3::text || 'T' || $4::text || '+05:30')::timestamptz)`,
      [id, step, ids.day, time],
    );
  return id;
}

test.describe.serial("G224 the lab report", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    api = await apiAs("lab_admin");
    before = await report("overview");
    first = await extraVisit(ids, "RepA", { healthray: false });
    const second = await extraVisit(ids, "RepB", { healthray: false });
    const lab = { item: ids.hba1c, name: ids.hba1cName, amount: 700, discount: 70, tax: 10 };
    await bill(first.visit, first.patient, [
      lab,
      { item: ids.abi, name: ids.abiName, amount: 400, discount: 0, tax: 0 },
    ]);
    const refunded = await bill(second.visit, second.patient, [{ ...lab, discount: 0, tax: 0 }]);
    await bill(
      second.visit,
      second.patient,
      [{ ...lab, discount: 0, tax: 0, credits: refunded.lines[0].id }],
      { type: "credit_note", original: refunded.id },
    );
    await order(
      first.visit,
      "uploaded",
      [ids.hba1cName, ids.looseName],
      [
        ["sample_received", "09:10:00"],
        ["uploaded", "10:40:00"],
      ],
    );
    await order(second.visit, "processing", [ids.hba1cName], [["sample_received", "09:30:00"]]);
  });

  test.afterAll(async () => {
    await api?.dispose();
    await tearDown(ids);
  });

  test("1. revenue leaves out machine tests and takes refunds off", async () => {
    const { tiles, sections } = await report("tests", { group });
    const [part] = sections;
    expect(part.rows).toHaveLength(1);
    expect(part.rows[0]).toMatchObject({
      billed: 1,
      amount: 70000,
      discount: 7000,
      tax: 1000,
      net_price: 64000,
    });
    expect(part.total).toMatchObject({ billed: 1, net_price: 64000 });
    expect(n(tiles, "billed_patients")).toBe(2);
    expect(n(tiles, "bills")).toBe(2);
    expect(n(tiles, "refunded")).toBe(70000);
  });

  test("2. details, categories and consultants add up to the same revenue", async () => {
    const details = await report("details", { group });
    expect(details.sections[0].rows.map((row) => row.net_price).sort()).toEqual([0, 64000]);
    for (const key of ["details", "categories", "consultants"]) {
      const { sections } = await report(key, { group });
      expect(sections[0].total.net_price, key).toBe(64000);
      expect(
        sections[0].rows.reduce((sum, row) => sum + row.net_price, 0),
        key,
      ).toBe(64000);
    }
  });

  test("3. the overview counts patients, tests and reports", async () => {
    const after = await report("overview");
    const added = (key) => n(after.tiles, key) - n(before.tiles, key);
    expect(added("patients")).toBe(2);
    expect(added("ordered")).toBe(3);
    expect(added("done")).toBe(2);
    expect(added("pending")).toBe(1);
    expect(added("net_price")).toBe(64000);
    for (const period of ["week", "month", "none"])
      expect((await report("overview", { period })).sections[0].rows, period).toHaveLength(1);
  });

  test("4. workload shows the hour and the time to report", async () => {
    const { sections } = await report("workload");
    const [hours, weekdays, times] = sections;
    expect(hours.rows.find((row) => row.label === "9 AM – 10 AM").ordered).toBeGreaterThanOrEqual(
      3,
    );
    expect(weekdays.rows).toHaveLength(1);
    expect(times.rows.find((row) => row.test_name === ids.looseName)).toMatchObject({
      ordered: 1,
      done: 1,
      timed: 1,
      typical: 90,
    });
  });

  test("5. bad requests are refused and other roles cannot open it", async () => {
    const status = async (client, path) => (await client.get(`/api/lab-reports${path}`)).status();
    expect(await status(api, "/nothing")).toBe(404);
    expect(await status(api, "/nothing/export.xlsx")).toBe(404);
    expect(await status(api, "/workload/export.xlsx?group=ANY")).toBe(400);
    expect(await status(api, "/tests?from=2026-12-31&to=2026-12-01")).toBe(400);
    expect(await status(api, "/tests?from=2024-01-01&to=2026-01-01")).toBe(400);
    for (const role of ["lab", "reception", "nurse"]) {
      const other = await apiAs(role);
      expect(await status(other, "/tests"), role).toBe(403);
      expect(await status(other, "/details/export.xlsx"), role).toBe(403);
      await other.dispose();
    }
  });

  for (const role of ["admin", "lab_admin"]) {
    test(`6. ${role} opens it from the menu and downloads the Excel`, async ({ page }) => {
      await page.setViewportSize({ width: 1366, height: 900 });
      await loginAs(page, role);
      await gotoReady(page, `/lab-reports?range=today&group=${group}`, () =>
        page.getByRole("tab", { name: "Revenue by test" }),
      );
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: /^Billing/ })
        .click();
      await expect(
        page.getByRole("list", { name: "Billing" }).getByRole("link", { name: "Lab Report" }),
      ).toBeVisible();
      await shot(page, `menu-${role}`);
      await page.mouse.move(900, 700);
      await expect(page.getByRole("list", { name: "Billing" })).toBeHidden();
      await expect(page.getByRole("table", { name: "Lab work and revenue" })).toBeVisible();
      await shot(page, `overview-${role}`);
      for (const [tab, table] of [
        ["Revenue by test", "Billing service wise"],
        ["Details", "Lab tests by patient"],
        ["Workload", "By weekday"],
        ["By category", "By patient category"],
        ["By consultant", "By consultant"],
      ]) {
        await page.getByRole("tab", { name: tab }).click();
        await expect(page.getByRole("table", { name: table })).toBeVisible();
        await shot(page, `${tab.replace(/ /g, "-")}-${role}`);
      }
      const downloadTab = async (tab, fileName) => {
        await page.getByRole("tab", { name: tab }).click();
        const saved = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download Excel" }).click();
        const file = await saved;
        expect(file.suggestedFilename()).toBe(`lab-${fileName}-${ids.day}-to-${ids.day}.xlsx`);
        const book = new ExcelJS.Workbook();
        await book.xlsx.load(await readFile(await file.path()));
        expect(book.worksheets).toHaveLength(1);
        return book.worksheets[0];
      };
      const ws = await downloadTab("Revenue by test", "revenue-by-test");
      expect(ws.name).toBe("BILLING SERVICE WISE REPORT");
      expect(ws.getCell("B1").value).toBe("GINI ADVANCED CARE HOSPITAL");
      expect(ws.getCell("B4").value).toBeTruthy();
      expect(ws.getRow(11).values.slice(1)).toEqual([
        "SR. NO",
        "SERVICE GROUP",
        "NAME",
        "BILLING COUNT",
        "TOTAL AMOUNT (₹)",
        "TOTAL DISCOUNT (₹)",
        "TOTAL TAX (₹)",
        "TOTAL NET PRICE (₹)",
      ]);
      expect(ws.getRow(12).values.slice(4)).toEqual([1, 700, 70, 10, 640]);
      expect(ws.getRow(13).getCell(1).value).toBe("TOTAL");
      const details = await downloadTab("Details", "details");
      expect(details.name).toBe("DETAILS");
      expect(details.getRow(11).values.slice(1)).toEqual([
        "SR. NO",
        "DATE",
        "PATIENT NAME",
        "UHID",
        "LAB NO.",
        "COUNT",
        "TOTAL AMOUNT (₹)",
        "DISCOUNT (₹)",
        "NET PRICE (₹)",
      ]);
      expect(details.getRow(14).getCell(1).value).toBe("TOTAL");
      expect(details.getRow(14).values.slice(6)).toEqual([1, 700, 70, 640]);
    });
  }

  test("7. the phone layout does not scroll sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "lab_admin");
    await gotoReady(page, "/lab-reports?range=today", () =>
      page.getByRole("table", { name: "Lab work and revenue" }),
    );
    const wider = await page
      .locator(".lab-room .scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wider).toBeLessThanOrEqual(0);
    await shot(page, "phone");
  });

  test("8. details merges one patient's bills from every date into one row", async ({ page }) => {
    const earlier = (await one(`SELECT ($1::date - 1)::text AS day`, [ids.day])).day;
    const labNo = `L-${tag}`;
    const { id: earlierVisit } = await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, $2::date) RETURNING id`,
      [first.patient, earlier],
    );
    const orderId = await order(earlierVisit, "uploaded", [ids.hba1cName]);
    await query(`UPDATE giniflow_lab_orders SET case_no = $2 WHERE id = $1`, [orderId, labNo]);
    await bill(
      earlierVisit,
      first.patient,
      [
        {
          item: ids.hba1c,
          name: ids.hba1cName,
          amount: 300,
          discount: 50,
          tax: 0,
          order: orderId,
        },
      ],
      { day: earlier },
    );
    const { name, file_no } = await one(`SELECT name, file_no FROM patients WHERE id = $1`, [
      first.patient,
    ]);
    const { sections } = await report("details", { group, from: earlier });
    const [part] = sections;
    expect(part.rows).toHaveLength(2);
    const shown = (day) => formatDate(day);
    expect(part.rows.find((row) => row.patient_name === name)).toEqual({
      dates: `${shown(ids.day)}, ${shown(earlier)}`,
      patient_name: name,
      file_no,
      lab_nos: labNo,
      quantity: 2,
      amount: 100000,
      discount: 12000,
      net_price: 89000,
    });
    expect(part.total).toEqual({
      quantity: 2,
      amount: 100000,
      discount: 12000,
      net_price: 89000,
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await loginAs(page, "lab_admin");
    await gotoReady(
      page,
      `/lab-reports?report=details&range=custom&from=${earlier}&to=${ids.day}&group=${group}`,
      () => page.getByRole("table", { name: "Lab tests by patient" }),
    );
    await expect(page.getByRole("row", { name: new RegExp(labNo) })).toHaveCount(1);
    await shot(page, "details-merged");
  });

  test("9. every tab's Excel holds the same rows as the page for the same filters", async () => {
    const consultant = String(
      (
        await one(`SELECT assigned_doctor_id AS id FROM giniflow_visits WHERE id = $1`, [
          first.visit,
        ])
      ).id,
    );
    for (const [key, params] of [
      ["overview", { period: "week" }],
      ["tests", { group }],
      ["details", { group }],
      ["details", { group, consultant }],
      ["details", { group: `NONE-${tag}` }],
      ["workload", { consultant }],
      ["categories", { group }],
      ["consultants", { group, consultant }],
    ]) {
      const label = `${key} ${JSON.stringify(params)}`;
      const { title, sections } = await report(key, params);
      const query = new URLSearchParams({ from: ids.day, to: ids.day, ...params });
      const res = await api.get(`/api/lab-reports/${key}/export.xlsx?${query}`);
      expect(res.status(), label).toBe(200);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(await res.body());
      expect(book.worksheets, label).toHaveLength(sections.length);
      for (const [index, part] of sections.entries()) {
        const ws = book.worksheets[index];
        expect(ws.getCell("B2").value, label).toContain(`Lab Report | OPD | ${title}`);
        if (params.consultant) expect(ws.getCell("B2").value, label).toContain("Consultant: ");
        const written = part.rows.map((_, at) =>
          part.columns.map((column, c) => ws.getRow(12 + at).getCell(c + 2).value),
        );
        const onPage = part.rows.map((row) =>
          part.columns.map(({ key: name, kind }) =>
            kind === "money" ? row[name] / 100 : (row[name] ?? null),
          ),
        );
        expect(written, label).toEqual(onPage);
        const after = ws.getRow(12 + part.rows.length).getCell(1).value;
        expect(after, label).toBe(part.total && part.rows.length ? "TOTAL" : null);
      }
    }
  });

  test("10. details can be searched by patient name, UHID or phone, and so can its Excel", async ({
    page,
  }) => {
    const phone = `9${String(first.patient).padStart(9, "0").slice(-9)}`;
    await query(`UPDATE patients SET phone = $2 WHERE id = $1`, [first.patient, phone]);
    const { name, file_no } = await one(`SELECT name, file_no FROM patients WHERE id = $1`, [
      first.patient,
    ]);
    const found = async (q) =>
      (await report("details", { group, q })).sections[0].rows.map((row) => row.patient_name);
    for (const q of [
      name,
      name.toUpperCase(),
      ` ${file_no} `,
      phone,
      `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
    ])
      expect(await found(q), q).toEqual([name]);
    expect(await found(tag)).toHaveLength(2);
    expect(await found("%")).toEqual([]);
    expect(await found(`nobody-${tag}`)).toEqual([]);

    const { tiles, sections } = await report("details", { group, q: file_no });
    expect(n(tiles, "billed_patients")).toBe(1);
    expect(n(tiles, "net_price")).toBe(sections[0].total.net_price);
    expect(sections[0].total.net_price).toBe(sections[0].rows[0].net_price);

    const refused = async (path) => (await api.get(`/api/lab-reports${path}`)).status();
    expect(await refused("/tests?q=abc")).toBe(400);
    expect(await refused(`/details?q=${"a".repeat(81)}`)).toBe(400);

    await page.setViewportSize({ width: 1366, height: 900 });
    await loginAs(page, "lab_admin");
    const table = page.getByRole("table", { name: "Lab tests by patient" });
    await gotoReady(page, `/lab-reports?report=details&range=today&group=${group}`, () => table);
    const rows = table.locator("tbody tr");
    const box = page.getByRole("textbox", { name: "Search patients" });
    await expect(rows).toHaveCount(2);
    await box.fill(phone);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(name);
    expect(page.url()).not.toContain(phone);
    await shot(page, "search");
    const saved = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Excel" }).click();
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await readFile(await (await saved).path()));
    const ws = book.worksheets[0];
    expect(ws.getCell("B2").value).toContain(`Search: ${phone}`);
    expect(ws.getRow(12).getCell(3).value).toBe(name);
    expect(ws.getRow(13).getCell(1).value).toBe("TOTAL");

    await box.fill(`nobody-${tag}`);
    await expect(page.getByText("Nothing to show")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(box).toHaveValue("");
    await expect(table).toBeVisible();
    await page.getByRole("tab", { name: "Overview" }).click();
    await expect(box).toBeHidden();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "Details" }).click();
    await expect(box).toBeVisible();
    const wider = await page
      .locator(".lab-room .scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wider).toBeLessThanOrEqual(0);
    await shot(page, "search-phone");
  });
});
