import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { buildPatient, insertRow } from "../helpers/builders.mjs";
import { financialYearOf } from "../../shared/billingVocab.js";
import { VENDOR_RETURN_REASON_LABEL } from "../../shared/pharmacyVocab.js";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const SHOTS = process.env.E2E_SHOTS;
const TAG = `PH97${Date.now().toString(36).toUpperCase()}`;
const dayOffset = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
const TODAY = dayOffset(0);
const DESKTOP = { width: 1600, height: 900 };
const PHONE = { width: 390, height: 844 };

const PAGES = [
  ["dashboard", "Pharmacy today"],
  ["billing", "Pharmacy bills"],
  ["billing/new", "New pharmacy bill"],
  ["prescriptions", "Prescriptions"],
  ["credit", "Pharmacy credit"],
  ["credit?tab=dues", "Pharmacy credit"],
  ["stock", "Pharmacy stock"],
  ["stock?tab=list", "Pharmacy stock"],
  ["stock?tab=report", "Pharmacy stock"],
  ["needed", "Needed in stock"],
  ["purchases", "Goods receipts"],
  ["expiry", "Expiry"],
  ["transfers", "Stock transfers"],
  ["indents", "Department indents"],
  ["vendors", "Vendors"],
  ["medicines", "Medicines"],
  ["departments", "Departments"],
  ["settings", "Pharmacy settings"],
  ["reports", "Pharmacy reports"],
  ["reports/rx-taken", "Prescriptions taken"],
  ["reports/top-items", "Top selling items"],
  ["ledger", "Patient ledger"],
];

test.describe.configure({ mode: "serial" });

test.describe("PH97 every pharmacy page shares one frame", () => {
  let admin;
  let patient;
  let detailPages;

  const call = async (method, path, data) => {
    const response = await admin[method](`/api/pharmacy/${path}`, { data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response.json();
  };

  test.beforeAll(async () => {
    admin = await apiAs("pharmacy_admin");
    for (const series of ["PH", "PHR", "PHCN"]) {
      await admin.put("/api/pharmacy/settings/series", {
        data: { series, fy: financialYearOf(TODAY), prefix: `${series}/`, number_width: 6 },
      });
    }
    const vendor = await call("post", "vendors", {
      name: `${TAG} Distributor`,
      phone: "9811112222",
    });
    const medicine = await call("post", "medicines", {
      name: `${TAG} Telma 40`,
      form: "TAB",
      pack_size: 10,
      unit_label: "tab",
      pack_label: "strip",
      gst_rate_pct: 12,
    });
    const line = (batch_no, days, qty_packs) => ({
      medicine_id: medicine.id,
      batch_no,
      expiry_date: dayOffset(days),
      qty_packs,
      purchase_rate: "20",
      gst_rate_pct: 12,
      mrp: "40",
      sale_rate: "35",
    });
    const receipt = await call("post", "purchases", { kind: "opening" });
    const saved = await call("put", `purchases/${receipt.id}`, {
      version: receipt.version,
      lines: [line("NEAR1", 20, 2), line("FAR1", 400, 8)],
    });
    const posted = await call("post", `purchases/${receipt.id}/post`, { version: saved.version });
    await call("post", "vendor-returns", {
      vendor_id: vendor.id,
      reason: Object.keys(VENDOR_RETURN_REASON_LABEL)[0],
      lines: [{ batch_id: posted.lines[0].batch_id, qty_units: 10 }],
    });
    const draftReceipt = await call("post", "purchases", { kind: "opening" });

    patient = await buildPatient({ name: `${TAG} Suman Kumari` });
    await insertRow("giniflow_visits", {
      patient_id: patient.id,
      visit_date: TODAY,
      current_status: "pharmacy_pending",
    });
    for (const name of ["Telma 40", "Brand Z 2"]) {
      await insertRow("medications", {
        patient_id: patient.id,
        name: `${TAG} ${name}`,
        frequency: "1-0-1",
        is_active: true,
        visit_status: "current",
        last_prescribed_date: TODAY,
      });
    }
    const bill = await call("post", "bills", { patient_id: patient.id, sale_type: "opd" });
    await call("put", `bills/${bill.id}`, {
      version: bill.version,
      sale_type: "opd",
      lines: [{ batch_id: posted.lines.at(-1).batch_id, qty_units: 10, discount_pct: 0 }],
    });
    detailPages = [
      [`billing/${bill.id}`, /New pharmacy bill/],
      [`purchases/${receipt.id}`, new RegExp(receipt.receipt_no)],
      [`purchases/${draftReceipt.id}`, new RegExp(draftReceipt.receipt_no)],
      [`accounts/${patient.id}`, new RegExp(TAG)],
      [`prescriptions?patient=${patient.id}`, "Prescriptions"],
    ];
  });

  test.afterAll(async () => admin?.dispose());

  const checkAll = async (page, size, label) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(`${page.url()}: ${error.message}`));
    await page.setViewportSize(size);
    await loginAs(page, "pharmacy_admin");
    for (const [path, title] of [...PAGES, ...detailPages]) {
      await test.step(`${label} ${path}`, async () => {
        await gotoReady(
          page,
          `/pharmacy/${path}`,
          () => page.getByRole("heading", { level: 1, name: title }),
          { timeout: 30_000 },
        );
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(page.locator(".phx .ld-rows")).toHaveCount(0);
        await expect(page.locator('.phx .phs-empty[role="alert"]')).toHaveCount(0);
        if (SHOTS) {
          const name = path.replace(/patient=\d+/, "patient").replace(/\d+/, "one");
          await page.screenshot({ path: `${SHOTS}/ph-${label}-${name.replace(/\W+/g, "-")}.png` });
        }
        const frame = await page.locator(".phx .inner").evaluate((el) => ({
          width: el.offsetWidth,
          over: el.parentElement.scrollWidth - el.parentElement.clientWidth,
        }));
        expect.soft(frame.over, `${path} scrolls sideways`).toBeLessThanOrEqual(1);
        expect.soft(frame.width, `${path} width`).toBe(Math.min(size.width, 1480));
      });
    }
    expect(errors).toEqual([]);
  };

  test("desktop", async ({ page }) => {
    test.setTimeout(120_000);
    await checkAll(page, DESKTOP, "desktop");
  });

  test("phone", async ({ page }) => {
    test.setTimeout(120_000);
    await checkAll(page, PHONE, "phone");
  });

  test("the prescriptions list resizes and remembers its width", async ({ page }) => {
    await loginAs(page, "pharmacy_admin");
    const handle = page.getByRole("separator", { name: "Resize the patient list" });
    await gotoReady(page, "/pharmacy/prescriptions", () => handle, { timeout: 30_000 });
    const width = () => page.locator(".prx-list").evaluate((el) => el.offsetWidth);
    const before = await width();
    const box = await handle.boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 80, at.y);
    await page.mouse.up();
    expect(await width()).toBe(before + 80);
    await page.reload();
    await expect(handle).toBeVisible();
    expect(await width()).toBe(before + 80);
    await handle.dblclick();
    expect(await width()).toBe(before);
  });

  test("dialogs use the same colours as the pages", async ({ page }) => {
    await loginAs(page, "pharmacy_admin");
    const add = page.getByRole("button", { name: "Add vendor" });
    await gotoReady(page, "/pharmacy/vendors", () => add, { timeout: 30_000 });
    const colour = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
    const expected = await colour(add);
    await add.click();
    const save = page.getByRole("dialog").locator(".flow-btn-primary");
    await expect(save).toBeVisible();
    expect(await colour(save)).toBe(expected);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ph-dialog.png` });
  });

  test("instructions open from an info icon by mouse, keyboard and in dialogs", async ({
    page,
  }) => {
    await loginAs(page, "pharmacy_admin");
    const main = page.locator(".phx");
    const tip = page.getByRole("tooltip");
    const about = (scope, name) => scope.getByRole("button", { name, exact: true });

    await gotoReady(page, "/pharmacy/vendors", () => about(main, "About this page"), {
      timeout: 30_000,
    });
    await expect(page.getByText("Suppliers the pharmacy buys stock from.")).toHaveCount(0);
    await about(main, "About this page").hover();
    await expect(tip).toHaveText("Suppliers the pharmacy buys stock from.");
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
    await about(main, "About this page").focus();
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);

    await gotoReady(page, "/pharmacy/departments", () =>
      page.getByRole("button", { name: "Add department" }),
    );
    await page.getByRole("button", { name: "Add department" }).click();
    const dialog = page.getByRole("dialog", { name: "Add department" });
    await expect(dialog).toBeVisible();
    await expect(tip).toHaveCount(0);
    await about(dialog, "About this form").hover();
    await expect(tip).toContainText("A department keeps its own stock");
    const box = await tip.boundingBox();
    const onTop = await page.evaluate(
      ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('[role="tooltip"]')),
      [box.x + box.width / 2, box.y + box.height / 2],
    );
    expect(onTop).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ph-tip-dialog.png` });

    await gotoReady(page, "/pharmacy/settings", () => page.getByLabel("Credit limit per patient"));
    await expect(page.getByLabel("Credit limit per patient")).toHaveAccessibleDescription(
      /The most one patient may owe/,
    );
    await about(main, "About this field").last().hover();
    await expect(tip).toContainText("The most one patient may owe");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/ph-tip-settings.png` });
  });
});
