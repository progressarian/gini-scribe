import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { one } from "../helpers/db.mjs";
import { gstinCheckCharacter } from "../../shared/pharmacyVocab.js";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const TAG = `PH94${Date.now().toString(36).toUpperCase()}`;
const FUTURE = `${new Date().getFullYear() + 2}-06-30`;
const TODAY = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const PURCHASES = "/api/pharmacy/purchases";

test.describe.configure({ mode: "serial" });

test.describe("PH94 goods received at the pharmacy desk", () => {
  let admin;
  let pharmacist;
  let vendor;
  let medicine;
  let waiting;

  const receive = async (api, invoice_no, batch_no) => {
    const started = await api.post(PURCHASES, { data: { kind: "purchase" } });
    expect(started.status(), await started.text()).toBe(201);
    const receipt = await started.json();
    return api.put(`${PURCHASES}/${receipt.id}`, {
      data: {
        version: receipt.version,
        vendor_id: vendor.id,
        invoice_no,
        invoice_date: TODAY,
        lines: [
          {
            medicine_id: medicine.id,
            batch_no,
            expiry_date: FUTURE,
            qty_packs: 4,
            free_packs: 1,
            purchase_rate: "100",
            gst_rate_pct: 12,
            mrp: "150",
            sale_rate: "140",
          },
        ],
      },
    });
  };

  const post = (api, receipt) =>
    api.post(`${PURCHASES}/${receipt.id}/post`, { data: { version: receipt.version } });

  const submit = (api, receipt) =>
    api.post(`${PURCHASES}/${receipt.id}/submit`, { data: { version: receipt.version } });

  const payloadOf = (receipt) => ({
    version: receipt.version,
    vendor_id: receipt.vendor_id,
    vendor_gstin: receipt.vendor_gstin,
    invoice_no: receipt.invoice_no,
    invoice_date: receipt.invoice_date,
    lines: receipt.lines.map((l) => ({
      medicine_id: l.medicine_id,
      batch_no: l.batch_no,
      expiry_date: l.expiry_date,
      qty_packs: l.qty_packs,
      free_packs: l.free_packs,
      purchase_rate: l.purchase_rate,
      gst_rate_pct: l.gst_rate_pct,
      mrp: l.mrp,
      sale_rate: l.sale_rate,
    })),
  });

  test.beforeAll(async () => {
    admin = await apiAs("pharmacy_admin");
    pharmacist = await apiAs("pharmacy");
    vendor = await (
      await admin.post("/api/pharmacy/vendors", {
        data: {
          name: `${TAG} Distributors`,
          phone: "9876500094",
          bank_name: "Secret Bank",
          bank_account: "1234567890",
        },
      })
    ).json();
    medicine = await (
      await admin.post("/api/pharmacy/medicines", {
        data: {
          name: `${TAG} Glycomet 500`,
          form: "TAB",
          pack_size: 10,
          unit_label: "tab",
          pack_label: "strip",
          gst_rate_pct: 12,
        },
      })
    ).json();
  });

  test.afterAll(async () => {
    await Promise.all([admin?.dispose(), pharmacist?.dispose()]);
  });

  test("the pharmacist sees vendor names but not their bank details", async () => {
    const { rows } = await (await pharmacist.get(`${PURCHASES}/vendors`)).json();
    const found = rows.find((v) => v.id === vendor.id);
    expect(Object.keys(found).sort()).toEqual(["city", "gstin", "id", "name"]);
    expect((await pharmacist.get("/api/pharmacy/vendors")).status()).toBe(403);
  });

  test("goods wait for approval: nothing is on sale and the pharmacist cannot post", async () => {
    const empty = await (await pharmacist.post(PURCHASES, { data: { kind: "purchase" } })).json();
    const early = await submit(pharmacist, empty);
    expect(early.status()).toBe(409);
    expect((await early.json()).error).toContain("Before sending for approval");

    const saved = await (await receive(pharmacist, `${TAG}-1`, "GLY1")).json();
    expect((await post(pharmacist, saved)).status()).toBe(403);
    const sent = await submit(pharmacist, saved);
    expect(sent.status(), await sent.text()).toBe(200);
    waiting = await sent.json();
    expect(waiting).toMatchObject({ status: "draft", needs_review: true, reviewed_at: null });
    expect(waiting.submitted_by_name).toBeTruthy();
    expect((await submit(pharmacist, waiting)).status()).toBe(409);
    expect(
      await one(`SELECT 1 FROM pharmacy_batches WHERE medicine_id = $1`, [medicine.id]),
    ).toBeFalsy();
    const list = await (
      await admin.get(PURCHASES, { params: { status: "to_approve", q: TAG } })
    ).json();
    expect(list.rows.map((r) => r.id)).toEqual([waiting.id]);
  });

  test("a correction stays in the queue and the admin must approve what is there now", async () => {
    const stale = waiting.version;
    const corrected = await pharmacist.put(`${PURCHASES}/${waiting.id}`, {
      data: { ...payloadOf(waiting), notes: "Counted again" },
    });
    expect(corrected.status(), await corrected.text()).toBe(200);
    waiting = await corrected.json();
    expect(waiting.submitted_at).toBeTruthy();
    expect((await post(admin, { ...waiting, version: stale })).status()).toBe(409);
    const done = await post(admin, waiting);
    expect(done.status(), await done.text()).toBe(200);
    const approved = await done.json();
    expect(approved).toMatchObject({ status: "posted" });
    expect(approved.reviewed_at).toBeTruthy();
    const stock = await one(`SELECT qty_units FROM pharmacy_stock WHERE batch_id = $1`, [
      approved.lines[0].batch_id,
    ]);
    expect(stock.qty_units).toBe(50);
    const list = await (
      await admin.get(PURCHASES, { params: { status: "to_approve", q: TAG } })
    ).json();
    expect(list.rows).toEqual([]);
  });

  test("the vendor GST number is checked, kept on the receipt and offered next time", async () => {
    const draft = await (await receive(pharmacist, `${TAG}-GST`, "GLY9")).json();
    const save = (vendor_gstin, version) =>
      pharmacist.put(`${PURCHASES}/${draft.id}`, {
        data: { ...payloadOf(draft), version, vendor_gstin },
      });
    expect((await save("03ABCDE1234F1Z", draft.version)).status()).toBe(400);
    const gstin = `03ABCDE1234F1Z${gstinCheckCharacter("03ABCDE1234F1Z")}`;
    const response = await save(gstin.toLowerCase(), draft.version);
    expect(response.status(), await response.text()).toBe(200);
    const saved = await response.json();
    expect(saved.vendor_gstin).toBe(gstin);
    expect((await (await post(admin, saved)).json()).vendor_gstin).toBe(gstin);
    const { rows } = await (await pharmacist.get(`${PURCHASES}/vendors`)).json();
    expect(rows.find((v) => v.id === vendor.id).gstin).toBe(gstin);
  });

  test("the same vendor bill number cannot be received twice", async () => {
    const again = await receive(pharmacist, `${TAG}-1`, "GLY2");
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toContain("already recorded");
  });

  test("admin-only work is refused and admin receipts stay hidden from the pharmacist", async () => {
    const opening = await pharmacist.post(PURCHASES, { data: { kind: "opening" } });
    expect(opening.status()).toBe(403);
    const addStock = await pharmacist.post(`${PURCHASES}/add-stock`, { data: {} });
    expect(addStock.status()).toBe(403);
    expect((await pharmacist.get(`${PURCHASES}/stock-import/template.xlsx`)).status()).toBe(403);

    const mine = await (await receive(admin, `${TAG}-ADMIN`, "GLY3")).json();
    expect(mine.needs_review).toBe(false);
    expect((await pharmacist.get(`${PURCHASES}/${mine.id}`)).status()).toBe(404);
    expect((await post(pharmacist, mine)).status()).toBe(403);
    const list = await (await pharmacist.get(PURCHASES, { params: { q: TAG } })).json();
    expect(list.rows.map((r) => r.id)).not.toContain(mine.id);
    expect((await submit(admin, mine)).status()).toBe(409);
  });

  test("the pharmacist sends a receipt and the admin approves it on screen", async ({
    page,
    browser,
  }) => {
    const saved = await (await receive(pharmacist, `${TAG}-5`, "GLY5")).json();
    await loginAs(page, "pharmacy");
    await gotoReady(
      page,
      "/giniflow/station/pharmacy",
      () => page.getByRole("link", { name: "Goods receive", exact: true }),
      { timeout: 30000 },
    );
    await page.getByRole("link", { name: "Goods receive", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Goods receive", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Opening stock" })).toHaveCount(0);
    await page.getByRole("link", { name: saved.receipt_no }).click();
    await page.getByRole("button", { name: "Send for approval" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send for approval" }).click();
    await expect(page.getByText(/^Sent for approval/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Send for approval" })).toHaveCount(0);

    const context = await browser.newContext();
    const adminPage = await context.newPage();
    await loginAs(adminPage, "pharmacy_admin");
    const approve = adminPage.getByRole("button", { name: "Approve and add to stock" });
    await gotoReady(adminPage, `/pharmacy/purchases/${saved.id}`, () => approve, {
      timeout: 30000,
    });
    await approve.click();
    const dialog = adminPage.getByRole("dialog");
    await expect(dialog).toContainText(`${TAG}-5`);
    await dialog.getByRole("button", { name: "Approve and add to stock" }).click();
    await expect(adminPage.getByText(/^Posted to/)).toBeVisible();
    await context.close();
  });
});
