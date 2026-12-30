import { test, expect } from "@playwright/test";
import { query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { pdfText } from "../helpers/pdf.mjs";
import {
  DEFAULT_LAB_REPORT_LAYOUT as DEFAULTS,
  normalizeLabReportLayout,
} from "../../shared/labReportLayout.js";

const { renderLabReportPdf } = await import("../../server/services/lab/labReportLayout.js");

const URL = "/api/lab-report-layout";
const KEYS = `key LIKE 'lab_report_%'`;
const PIXEL =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect x="10" y="5" width="60" height="30" fill="#112233"/></svg>',
  ).toString("base64");

const layoutWith = (patch) =>
  normalizeLabReportLayout(
    Object.fromEntries(
      Object.entries(DEFAULTS).map(([key, value]) => [
        key,
        Array.isArray(value) || typeof value !== "object"
          ? (patch[key] ?? value)
          : { ...value, ...patch[key] },
      ]),
    ),
  );

let api;
let savedRows;

test.describe.serial("G207 lab report layout settings", () => {
  test.describe.configure({ timeout: 180000 });
  test.beforeAll(async () => {
    savedRows = (await query(`SELECT key, value FROM app_kv WHERE ${KEYS}`)).rows;
    await query(`DELETE FROM app_kv WHERE ${KEYS}`);
    api = await apiAs("lab_admin");
  });

  test.afterAll(async () => {
    await api?.dispose();
    await query(`DELETE FROM app_kv WHERE ${KEYS}`);
    for (const { key, value } of savedRows || [])
      await query(`INSERT INTO app_kv (key, value) VALUES ($1, $2::jsonb)`, [
        key,
        JSON.stringify(value),
      ]);
  });

  test("1. starts on the defaults, and only lab admin and admin reach it", async () => {
    expect(await (await api.get(URL)).json()).toEqual(DEFAULTS);
    const admin = await apiAs("admin");
    expect((await admin.get(URL)).status()).toBe(200);
    await admin.dispose();
    for (const role of ["lab", "reception", "nurse"]) {
      const other = await apiAs(role);
      expect((await other.get(URL)).status(), role).toBe(403);
      expect((await other.put(URL, { data: DEFAULTS })).status(), role).toBe(403);
      await other.dispose();
    }
  });

  test("2. saves, audits and resets", async () => {
    const layout = layoutWith({ header: { name: "E2E Lab", tagline: "Fast results" } });
    const saved = await api.put(URL, { data: layout });
    expect(saved.status(), await saved.text()).toBe(200);
    expect((await (await api.get(URL)).json()).header.name).toBe("E2E Lab");
    const { rows } = await query(
      `SELECT details FROM audit_log WHERE action = 'update_lab_report_layout'
        ORDER BY id DESC LIMIT 1`,
    );
    expect(rows[0].details.after.header.tagline).toBe("Fast results");
    expect(await (await api.delete(URL)).json()).toEqual(DEFAULTS);
  });

  test("3. refuses text the printer font cannot draw, bad colours and small QRs", async () => {
    for (const patch of [
      { header: { ...DEFAULTS.header, name: "ਗਿਨੀ" } },
      { header: { ...DEFAULTS.header, color: "navy" } },
      { qr: { ...DEFAULTS.qr, sizeMm: 5 } },
    ])
      expect((await api.put(URL, { data: { ...DEFAULTS, ...patch } })).status()).toBe(400);
  });

  test("4. the preview prints unsaved changes", async () => {
    const res = await api.post(`${URL}/preview.pdf`, {
      data: layoutWith({
        header: { name: "Preview Lab", registration: "CE-42" },
        results: { showRange: false, title: "Pathology Report" },
        footer: { note: "Correlate clinically", endText: "Finished" },
        signatories: [{ name: "Dr. Signer", qualification: "MD Pathology", registration: "77" }],
      }),
    });
    expect(res.headers()["content-type"]).toContain("application/pdf");
    const text = await pdfText(await res.body());
    for (const part of [
      "Preview Lab",
      "CE-42",
      "Pathology Report",
      "Correlate clinically",
      "Finished",
      "Dr. Signer",
      "Reg. No. 77",
    ])
      expect(text).toContain(part);
    expect(text).not.toContain("REFERENCE RANGE");
  });

  test("5. a signature image can be added and removed", async () => {
    const path = `${URL}/images/signature-1`;
    expect(await (await api.get(path)).json()).toMatchObject({ dataUri: null, isDefault: true });
    const put = await api.put(path, { data: { dataUri: PIXEL } });
    expect(put.status(), await put.text()).toBe(200);
    expect((await (await api.get(path)).json()).dataUri).toMatch(/^data:image\/png/);
    expect(await (await api.delete(path)).json()).toMatchObject({ dataUri: null });
  });

  test("5b. the paper behind a signature is removed and the ink stays", async ({ page }) => {
    const path = `${URL}/images/signature-1`;
    const photo =
      "data:image/svg+xml;base64," +
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="496" height="200"><defs>
         <linearGradient id="g"><stop offset="0" stop-color="#f4f0e6"/><stop offset="1" stop-color="#a8a49c"/></linearGradient></defs>
         <rect width="496" height="200" fill="url(#g)"/>
         <path d="M40 140 C120 10 160 190 240 90 S360 40 450 120" stroke="#1a2a7a" stroke-width="5" fill="none"/></svg>`,
      ).toString("base64");
    expect((await api.post(`${path}/remove-background`)).status()).toBe(400);
    expect((await (await api.put(path, { data: { dataUri: photo } })).json()).warning).toBeTruthy();

    await loginAs(page, "lab_admin");
    await page.goto("/settings/lab/report-layout");
    const card = page.getByRole("group", { name: "Signature 1 image" });
    await card.getByRole("button", { name: "Remove background" }).click();
    await expect(page.getByText("background removed")).toBeVisible();
    await expect(card.getByRole("button", { name: "Remove background" })).toHaveCount(0);
    await expect(card.getByText("This image has a background")).toHaveCount(0);

    const { dataUri } = await (await api.get(path)).json();
    const shares = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      const alphas = data.filter((_, index) => index % 4 === 3);
      const share = (test) => alphas.filter(test).length / alphas.length;
      return { clear: share((a) => a === 0), ink: share((a) => a > 200) };
    }, dataUri);
    expect(shares.clear).toBeGreaterThan(0.85);
    expect(shares.ink).toBeGreaterThan(0.02);
    const reception = await apiAs("reception");
    expect((await reception.post(`${path}/remove-background`)).status()).toBe(403);
    await reception.dispose();
    await api.delete(path);
  });

  test("6. a 60 row test prints every row once, with the header on each page", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      name: `Param-${i}-end`,
      result: String(i),
      unit: "mg/dL",
      refRange: "≥ 4",
      flag: "",
    }));
    const pdf = await renderLabReportPdf({
      patient: { name: "A VERY LONG PATIENT NAME ".repeat(5), ageSex: "50 Years / Male" },
      sections: [{ groupName: "CBC", rows }],
      layout: DEFAULTS,
    });
    const text = await pdfText(pdf);
    for (const { name } of rows) expect(text.split(name).length - 1, name).toBe(1);
    const pages = text.split("\f").filter((page) => page.trim());
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(page).toContain(DEFAULTS.header.name);
    expect(text).toContain(">= 4");
    expect(text).toContain("CBC (contd.)");
  });

  test("7. the settings screen edits, previews, saves and discards", async ({ page }) => {
    await loginAs(page, "lab_admin");
    await page.goto("/settings/lab/report-layout");
    await expect(page.getByTitle("Sample lab report")).toBeVisible({ timeout: 60000 });
    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();
    const tagline = page.getByLabel("Tagline");
    await tagline.fill("Typed tagline");
    await expect(page.getByText("You have unsaved changes.")).toBeVisible();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(tagline).toHaveValue("");

    await tagline.fill("ਲੈਬ");
    await expect(page.getByRole("alert")).toContainText("Use English letters");
    await expect(save).toBeDisabled();

    await tagline.fill("Typed tagline");
    const headings = page
      .getByRole("region", { name: "End of the report" })
      .getByRole("group", { name: /^(Signature \d|Report QR)$/ });
    await expect(headings).toHaveCount(3);
    for (const [index, name] of ["Signature 1", "Report QR", "Signature 2"].entries())
      await expect(headings.nth(index)).toHaveAccessibleName(name);
    await expect(page.locator(".lrl select, .lrl input[type=range]")).toHaveCount(0);
    await page.getByRole("button", { name: /^Size/ }).click();
    await expect(page.getByRole("option", { name: "10 mm" })).toBeAttached();
    await expect(page.getByRole("option", { name: "40 mm" })).toBeAttached();
    await page.getByRole("option", { name: "30 mm" }).click();
    await page.getByRole("button", { name: /^Position/ }).click();
    await page.getByRole("option", { name: "Header, on every page" }).click();
    await page.getByRole("switch", { name: "Health ID" }).click();
    await page
      .getByRole("group", { name: "Margins with letter head" })
      .getByLabel("Left (inches)")
      .fill("0.5");
    await page.getByRole("button", { name: /^Border/ }).click();
    await page.getByRole("option", { name: "Box" }).click();
    const preview = page.waitForResponse(/preview\.pdf$/);
    expect((await preview).status()).toBe(200);
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/settings.png`, fullPage: true });
    await save.click();
    await expect(page.getByText("All changes saved.")).toBeVisible();
    const saved = await (await api.get(URL)).json();
    expect(saved.header.tagline).toBe("Typed tagline");
    expect(saved.qr.position).toBe("header");
    expect(saved.qr.sizeMm).toBe(30);
    expect(saved.margins.withLetterhead.left).toBe(0.5);
    expect(saved.patientBlock.border).toBe("box");
    expect(saved.patientFields.find((f) => f.key === "healthId").show).toBe(true);

    await page.getByRole("button", { name: "Reset to default" }).click();
    await page.getByRole("button", { name: "Reset layout" }).click();
    await expect(tagline).toHaveValue("");
  });

  test("8. margins, patient border, signature place and watermark reach the paper", async () => {
    const paper = async (patch, extra = {}) =>
      pdfText(
        await renderLabReportPdf({
          patient: { name: "PAGE PATIENT", ageSex: "50 Years / Male", uhid: "UH-1" },
          details: { caseNo: "G1", phone: "9000000000" },
          dates: { registered: "2026-01-15T03:30:00Z" },
          sections: ["CBC", "LFT"].map((groupName) => ({
            groupName,
            rows: [{ name: `${groupName} row`, result: "1", unit: "", refRange: "", flag: "" }],
          })),
          signed: true,
          approver: "E2E Approver",
          layout: layoutWith({ ...patch, results: { newPagePerPanel: true, ...patch.results } }),
          ...extra,
        }),
      );
    const count = (text, part) => text.split(part).length - 1;
    const plain = await paper({});
    expect(count(plain, "E2E Approver")).toBe(2);
    expect(count(plain, "Age/Sex:")).toBe(2);
    const qrUrl = "https://example.org/r/x";
    expect(count(await paper({}, { qrUrl }), "Scan to see")).toBe(2);
    for (const sizeMm of [10, 40]) {
      const sized = await paper({ qr: { sizeMm } }, { qrUrl });
      expect(count(sized, "Scan to see"), `${sizeMm} mm`).toBe(2);
    }
    const olderSaved = await paper({ qr: { position: "end" } }, { qrUrl });
    for (const text of olderSaved.split("\f").slice(0, 2))
      expect(text.indexOf("Scan to see")).toBeGreaterThan(text.indexOf(" row"));
    expect(count(olderSaved, "Scan to see")).toBe(2);
    expect(plain).toContain("15/Jan/2026 9:00 AM");
    expect(plain).not.toMatch(/9000000000|OUR LAB/);
    const changed = await paper({
      signaturePlacement: "lastPage",
      patientBlock: { showOnEveryPage: false, showTime: false, border: "box" },
      patientFields: DEFAULTS.patientFields.map((field) => ({ ...field, show: true })),
      results: { watermark: "OUR LAB", fontFamily: "helvetica" },
    });
    expect(count(changed, "E2E Approver")).toBe(1);
    expect(count(changed, "Age/Sex:")).toBe(1);
    expect(count(changed, "PAGE PATIENT")).toBe(2);
    expect(changed).toContain("9000000000");
    expect(changed).not.toContain("9:00 AM");
  });

  test("9. an older saved layout keeps its choices and gets the new ones", async () => {
    const { margins: _margins, patientBlock: _block, ...older } = DEFAULTS;
    const layout = normalizeLabReportLayout({
      ...older,
      results: { title: "Old title", fontSize: 9, accentColor: "#D4A017" },
    });
    expect(layout.results).toMatchObject({ title: "Old title", fontSize: 9, rowLeft: 6 });
    expect(layout.margins).toEqual(DEFAULTS.margins);
    const wide = { ...DEFAULTS.margins, withLetterhead: { left: 9, right: 0, top: 0, bottom: 0 } };
    expect((await api.put(URL, { data: { ...DEFAULTS, margins: wide } })).status()).toBe(400);
  });

  test("10. the settings screen fits a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "lab_admin");
    await page.goto("/settings/lab/report-layout");
    await expect(page.getByRole("heading", { name: "Header" })).toBeVisible();
    if (process.env.E2E_SHOTS)
      await page.screenshot({ path: `${process.env.E2E_SHOTS}/settings-phone.png` });
  });
});
