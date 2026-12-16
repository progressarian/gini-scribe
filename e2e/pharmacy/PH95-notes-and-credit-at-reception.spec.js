import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { gotoReady } from "../helpers/browser.mjs";
import { financialYearOf } from "../../shared/billingVocab.js";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const { buildPharmacyBillHtml } = await import("../../server/services/pharmacy/billPdf.js");

const TAG = `PH95${Date.now().toString(36).toUpperCase()}`;
const TODAY = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const FUTURE = `${new Date().getFullYear() + 2}-06-30`;

test.describe.configure({ mode: "serial" });

test.describe("PH95 bill notes and pharmacy credit shown to reception", () => {
  let admin;
  let pharmacist;
  let reception;
  let patient;
  let batchId;
  let bill;
  let notesWas;

  const draftBill = async (extra = {}) => {
    const draft = await (
      await pharmacist.post("/api/pharmacy/bills", {
        data: { patient_id: patient.id, sale_type: "walkin" },
      })
    ).json();
    const saved = await pharmacist.put(`/api/pharmacy/bills/${draft.id}`, {
      data: {
        version: draft.version,
        sale_type: "walkin",
        lines: [{ batch_id: batchId, qty_units: 20 }],
        ...extra,
      },
    });
    expect(saved.status(), await saved.text()).toBe(200);
    return saved.json();
  };

  const setNotes = async (bill_footer) => {
    const { updated_at, updated_by_name, ...current } = await (
      await admin.get("/api/pharmacy/settings")
    ).json();
    const saved = await admin.put("/api/pharmacy/settings", { data: { ...current, bill_footer } });
    expect(saved.status(), await saved.text()).toBe(200);
    return current.bill_footer;
  };

  const creditNotes = (api = reception) =>
    api.get(`/api/pharmacy/accounts/${patient.id}/credit-notes`);

  test.beforeAll(async () => {
    admin = await apiAs("pharmacy_admin");
    pharmacist = await apiAs("pharmacy");
    reception = await apiAs("reception");
    notesWas = await setNotes("Returns only with the bill\nKeep insulin cold");
    for (const series of ["PH", "PHR", "PHCN"]) {
      await admin.put("/api/pharmacy/settings/series", {
        data: { series, fy: financialYearOf(TODAY), prefix: `${series}/`, number_width: 6 },
      });
    }
    const medicine = await (
      await admin.post("/api/pharmacy/medicines", {
        data: {
          name: `${TAG} Telma 40`,
          form: "TAB",
          pack_size: 10,
          unit_label: "tab",
          pack_label: "strip",
          gst_rate_pct: 12,
        },
      })
    ).json();
    const receipt = await (
      await admin.post("/api/pharmacy/purchases", { data: { kind: "opening" } })
    ).json();
    const saved = await (
      await admin.put(`/api/pharmacy/purchases/${receipt.id}`, {
        data: {
          version: receipt.version,
          lines: [
            {
              medicine_id: medicine.id,
              batch_no: "NOTE1",
              expiry_date: FUTURE,
              qty_packs: 50,
              purchase_rate: "20",
              gst_rate_pct: 12,
              mrp: "40",
              sale_rate: "35",
            },
          ],
        },
      })
    ).json();
    const posted = await (
      await admin.post(`/api/pharmacy/purchases/${receipt.id}/post`, {
        data: { version: saved.version },
      })
    ).json();
    batchId = posted.lines[0].batch_id;
    patient = (
      await (
        await pharmacist.post("/api/pharmacy/bills/patients", {
          data: { name: `${TAG} Noted`, phone: `84${String(Date.now()).slice(-8)}` },
        })
      ).json()
    ).patient;
  });

  test.afterAll(async () => {
    await setNotes(notesWas);
    await Promise.all([admin?.dispose(), pharmacist?.dispose(), reception?.dispose()]);
  });

  test("the typed note prints at the end, before the standard note, and is escaped", async () => {
    const draft = await draftBill({
      notes: "Keep <b>cool</b>\nCall on Monday",
      left_out_notes: ["Keep insulin cold"],
    });
    expect(draft.standard_note).toBe("Returns only with the bill\nKeep insulin cold");
    const done = await pharmacist.post(`/api/pharmacy/bills/${draft.id}/finalise`, {
      data: {
        version: draft.version,
        payments: [{ mode: "cash", amount: Number(draft.net_amount) }],
      },
    });
    expect(done.status(), await done.text()).toBe(200);
    bill = await done.json();
    const html = buildPharmacyBillHtml({
      hospital: { name: "Gini" },
      bill,
      settings: { bill_footer: "Wording changed by the admin later" },
    });
    expect(html).not.toContain("Keep insulin cold");
    expect(html).not.toContain("Wording changed");
    expect(html).toContain(
      "Note: Keep &lt;b&gt;cool&lt;/b&gt;\nCall on Monday\nTERMS &amp; CONDITIONS:\n1. Returns only with the bill",
    );
    expect(html.indexOf("Note: Keep")).toBeGreaterThan(html.indexOf("AUTHORIZED SIGNATORY"));
  });

  test("reception reads the credit notes; a patient without any has an empty list", async () => {
    const before = await (await creditNotes()).json();
    expect(before).toEqual({
      balance: "0.00",
      due: "0.00",
      open_bills: [],
      total: 0,
      notes: [],
    });
    const back = await pharmacist.post(`/api/pharmacy/bills/${bill.id}/returns`, {
      data: {
        version: bill.version,
        reason: "Dose changed",
        lines: [{ line_id: bill.lines[0].id, qty_units: 10 }],
        refund: { mode: "neft" },
      },
    });
    expect(back.status(), await back.text()).toBe(201);
    const note = await back.json();
    const after = await (await creditNotes()).json();
    expect(after.total).toBe(1);
    expect(after.notes[0]).toMatchObject({
      bill_no: note.bill_no,
      original_bill_no: bill.bill_no,
      net_amount: note.net_amount,
      refunded: note.net_amount,
      refund_mode: "neft",
    });
    const nurse = await apiAs("nurse");
    expect((await creditNotes(nurse)).status()).toBe(403);
    await nurse.dispose();
    const give = await reception.post(`/api/pharmacy/bills/${bill.id}/returns`, { data: {} });
    expect(give.status()).toBe(403);
  });

  test("standard notes are ticked by default and all print", async () => {
    const draft = await draftBill();
    expect(draft.left_out_notes).toEqual([]);
    const done = await (
      await pharmacist.post(`/api/pharmacy/bills/${draft.id}/finalise`, {
        data: {
          version: draft.version,
          payments: [{ mode: "cash", amount: Number(draft.net_amount) }],
        },
      })
    ).json();
    expect(done.issued_note).toBe("Returns only with the bill\nKeep insulin cold");
  });

  test("reception sees what the patient still owes the pharmacy", async () => {
    const draft = await draftBill();
    const asked = await pharmacist.post(`/api/pharmacy/credit/bills/${draft.id}/requests`, {
      data: { version: draft.version, amount: Number(draft.net_amount), reason: "Pays next visit" },
    });
    expect(asked.ok(), await asked.text()).toBe(true);
    const { credit } = await (await pharmacist.get(`/api/pharmacy/bills/${draft.id}`)).json();
    const decided = await admin.post(`/api/pharmacy/credit/requests/${credit.id}/decision`, {
      data: { decision: "approve", approved_amount: Number(draft.net_amount) },
    });
    expect(decided.ok(), await decided.text()).toBe(true);
    const fresh = await (await pharmacist.get(`/api/pharmacy/bills/${draft.id}`)).json();
    const done = await pharmacist.post(`/api/pharmacy/bills/${draft.id}/finalise`, {
      data: { version: fresh.version, payments: [] },
    });
    expect(done.status(), await done.text()).toBe(200);
    const seen = await (await creditNotes()).json();
    expect(seen.due).toBe(draft.net_amount);
    expect(seen.open_bills).toHaveLength(1);
    expect(seen.open_bills[0].due_amount).toBe(draft.net_amount);
  });

  test("a note left unsaved is saved when the bill is finalised", async ({ page }) => {
    const draft = await draftBill();
    await loginAs(page, "pharmacy");
    await gotoReady(
      page,
      `/pharmacy/billing/${draft.id}`,
      () => page.getByLabel("Note on the bill"),
      { timeout: 30000 },
    );
    await page.getByLabel("Note on the bill").fill("Take after food");
    await expect(page.getByText("Notes not saved yet")).toBeVisible();
    await page.getByRole("button", { name: /Finalise and collect/ }).click();
    await page.getByRole("button", { name: "Finalise bill" }).click();
    await expect(page.getByRole("button", { name: "Print bill" })).toBeVisible();
    await expect(page.getByText("Take after food")).toBeVisible();
    const saved = await (await pharmacist.get(`/api/pharmacy/bills/${draft.id}`)).json();
    expect(saved).toMatchObject({ status: "final", notes: "Take after food" });
  });
});
