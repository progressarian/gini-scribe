import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { pdfText } from "../helpers/pdf.mjs";
import { DEFAULT_LAB_REPORT_LAYOUT as DEFAULTS } from "../../shared/labReportLayout.js";

const { printedSections } = await import("../../server/services/lab/labSharedRows.js");
const { renderLabReportPdf } = await import("../../server/services/lab/labReportLayout.js");

const PANEL = "Full Check-up";
const URL = "/api/lab-report-layout";
const heading = (testId, testName, depth = 0) => ({ testId, testName, depth, isGroup: true });
const field = (testId, testName, depth = 0) => ({ testId, testName, depth, isGroup: false });

const GROUPS = [
  {
    test: PANEL,
    params: [
      heading("1", "Haematology · Blood Count"),
      field("2", "Hemoglobin"),
      heading("3", "Biochemistry · Renal Function"),
      heading("4", "SERUM CREATININE"),
      field("5", "Creatinine", 1),
      field("6", "Uric Acid"),
      heading("7", "Biochemistry · Iron Studies"),
      heading("8", "IRON STUDIES"),
      field("9", "Ferritin", 1),
      heading("10", "Immunology · Vitamins"),
      field("11", "Vitamin D"),
    ],
  },
];
const row = (name) => ({ name, result: "5", unit: "u", refRange: "1 - 9", flag: "" });
const sectionOf = (...names) => [{ groupName: PANEL, rows: names.map(row) }];
const SAVED = sectionOf("Ferritin", "Uric Acid", "Typed Extra", "Hemoglobin", "Creatinine");

const print = (sections, results = {}) =>
  renderLabReportPdf({
    patient: { name: "TEST PATIENT" },
    sections,
    layout: { ...DEFAULTS, results: { ...DEFAULTS.results, ...results } },
  });
const textOf = async (...args) => pdfText(await print(...args));
const places = (text, words) => words.map((word) => text.indexOf(word));

test.describe.serial("LC21 sub categories on the printed report", () => {
  test("1. names print in test order, and only where a result is printed", async () => {
    const text = await textOf(printedSections(SAVED, GROUPS));
    const order = places(text, [
      PANEL,
      "Typed Extra",
      "Haematology",
      "Blood Count",
      "Hemoglobin",
      "Biochemistry",
      "Renal Function",
      "SERUM CREATININE",
      "Creatinine ",
      "Uric Acid",
      "Iron Studies",
      "Ferritin",
    ]);
    expect(Math.min(...order)).toBeGreaterThanOrEqual(0);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text.match(/Biochemistry/g)).toHaveLength(1);
    expect(text).not.toContain("IRON STUDIES");
    expect(text).not.toContain("Immunology");
  });

  test("2. switched off, the report prints as before", async () => {
    const off = await textOf(printedSections(SAVED, GROUPS), { showSubcategories: false });
    expect(off).toBe(await textOf(SAVED));
    expect(off).not.toContain("Renal Function");
  });

  test("3. a category that runs over the page is named again and no value is lost", async () => {
    const names = Array.from({ length: 90 }, (_, at) => `Value ${at + 1} end`);
    const groups = [
      {
        test: PANEL,
        params: [
          heading("1", "Haematology · Blood Count"),
          ...names.map((name, at) => field(String(at + 10), name)),
        ],
      },
    ];
    const text = await textOf(printedSections(sectionOf(...names), groups));
    expect(text).toContain("Blood Count (contd.)");
    for (const name of names) expect(text.split(name)).toHaveLength(2);
  });

  test("4. admin turns names and lines off and on for every report", async ({ page }) => {
    const { rows: saved } = await query(`SELECT value FROM app_kv WHERE key = 'lab_report_layout'`);
    const api = await apiAs("lab_admin");
    try {
      await api.put(URL, { data: DEFAULTS });
      await loginAs(page, "lab_admin");
      await page.goto("/settings/lab/report-layout");
      const names = page.getByRole("switch", { name: "Sub category names" });
      const line = page.getByRole("switch", { name: "Line below each sub category" });
      await expect(names).toBeChecked();
      await expect(line).toBeChecked();
      await line.click();
      await names.click();
      await expect(line).toBeDisabled();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("All changes saved.")).toBeVisible();
      expect((await (await api.get(URL)).json()).results).toMatchObject({
        showSubcategories: false,
        lineBelowSubcategory: false,
      });
    } finally {
      await api.dispose();
      await query(`DELETE FROM app_kv WHERE key = 'lab_report_layout'`);
      for (const { value } of saved)
        await query(`INSERT INTO app_kv (key, value) VALUES ('lab_report_layout', $1::jsonb)`, [
          JSON.stringify(value),
        ]);
    }
  });
});
