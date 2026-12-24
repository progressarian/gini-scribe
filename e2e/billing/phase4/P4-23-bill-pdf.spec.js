import { test, expect } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { getPool, one, query } from "../../helpers/db.mjs";
import { CONSULTANTS, USERS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import {
  desk,
  discountCode,
  extraVisit,
  newTag,
  payRule,
  setUp,
  tearDown,
} from "./p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const takings = await import("../../../server/services/billing/payments.js");
const shifts = await import("../../../server/services/billing/cashShifts.js");
const settings = await import("../../../server/services/billing/billingSettings.js");
const billPdf = await import("../../../server/services/billing/billPdf.js");

const db = getPool();
const tag = newTag();
const admin = { actorId: USERS.admin.id, ip: "10.9.6.2", role: USERS.admin.role };
const CARD = "778899001122";
const REFERRAL = "REF20261234";
const GSTIN = "27AAPFU0939F1ZV";
const NASTY = `<script>alert(1)</script> & "quoted" 'single'`;
const ESCAPED = "&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot; &#39;single&#39;";
const CODE = `P4X${tag.toUpperCase()}`;
let ids;
let settingsWas = null;

const htmlFor = async (billId) => billPdf.buildBillHtml(await billPdf.billView(billId, db));

const LAUNCH_FAILED =
  /Could not find Chrom|Failed to launch|Browser was not found|Cannot find (module|package) 'puppeteer'|ENOENT/i;

async function rendered(print) {
  try {
    return await print();
  } catch (error) {
    const message = String(error?.message ?? error).split("\n")[0];
    if (!LAUNCH_FAILED.test(String(error?.message ?? error))) throw error;
    test.skip(true, `Chrome could not be launched here, so no PDF was rendered: ${message}`);
    return null;
  }
}

const closeOpenShifts = () =>
  query(
    `UPDATE cash_shifts
        SET closed_at = NOW(), expected_cash = opening_cash, counted_cash = opening_cash,
            difference = 0
      WHERE closed_at IS NULL AND user_id = $1`,
    [USERS.reception.id],
  );

const fieldOf = (html, label) =>
  new RegExp(`<div class="bp-label">${label}</div><div class="bp-value">([^<]*)</div>`).exec(
    html,
  )?.[1] ?? null;

const cellsOf = (html) => (html.match(/<td[^>]*>([^<]*)<\/td>/g) ?? []).join("\n");

const esc = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const totalOf = (html, label) =>
  new RegExp(
    `<td class="bp-total-name">${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</td><td class="bp-num">([^<]*)</td>`,
  ).exec(html)?.[1] ?? null;

async function pdfPages(pdf) {
  const document = await getDocument({ data: new Uint8Array(pdf) }).promise;
  const pages = [];
  for (let at = 1; at <= document.numPages; at += 1) {
    const content = await (await document.getPage(at)).getTextContent();
    pages.push(
      content.items
        .map((item) => item.str)
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }
  return pages;
}

const paise = (amount) => Math.round(Number(amount) * 100);

const storedTotals = (billId) =>
  one(
    `SELECT actual_amount, discount_amount, tax_amount, patient_payable, claim_amount,
            round_off, paid_amount FROM bills WHERE id = $1`,
    [billId],
  );

async function finalise(billId) {
  const before = await bills.readBill(billId, db);
  const due = before.totals.payable - before.totals.paid;
  if (due > 0) {
    await takings.takePayments(
      billId,
      { version: before.version, payments: [{ mode: "cash", amount: due / 100 }] },
      desk,
      db,
    );
  }
  const current = await bills.readBill(billId, db);
  return bills.finaliseBill(billId, { version: current.version }, desk, db);
}

async function billOn(visit, items) {
  const id = (await bills.openDraft(visit, desk, db)).id;
  for (const item of items) await bills.addLine(id, { item_id: item }, desk, db);
  return id;
}

test.describe.serial("P4-23 bill PDF", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    await payRule(ids, ids.paid, {
      name: "paid consults",
      service_item_id: ids.consultDoctorNew,
      visit_types: ["New", "Follow Up"],
      patient_pays: "amount",
      patient_value: 700,
    });
    await payRule(ids, ids.referral, { name: "referral all", patient_pays: "nothing" });
    await payRule(ids, ids.pensioner, { name: "pensioner pays", patient_pays: "full" });
    await discountCode(ids, CODE, {
      kind: "percent",
      value: 12.5,
      service_item_ids: [ids.dressing],
    });
    await query(`UPDATE patient_schemes SET print_category_on_bill = TRUE WHERE code = ANY($1)`, [
      [ids.paid, ids.referral],
    ]);
    await closeOpenShifts();
    await shifts.openShift({ opening_cash: 0 }, desk, db);
    settingsWas = await settings.getSettings(db);
    await settings.updateSettings(
      { bill_footer: `P4 footer ${tag}`, gst_enabled: false },
      admin,
      db,
    );
  });

  test.afterAll(async () => {
    await tearDown(ids);
    await closeOpenShifts();
    await query(`DELETE FROM cash_shifts WHERE user_id = $1`, [USERS.reception.id]).catch(
      () => null,
    );
    await query(`DELETE FROM tax_codes WHERE code = $1`, [`P4TAX-${tag}`]).catch(() => null);
    if (settingsWas) {
      await query(
        `UPDATE billing_settings SET gst_enabled = $1, gstin = $2, state_code = $3,
                legal_name = $4, bill_footer = $5`,
        [
          settingsWas.gst_enabled,
          settingsWas.gstin,
          settingsWas.state_code,
          settingsWas.legal_name,
          settingsWas.bill_footer,
        ],
      );
    }
  });

  test("1. a General bill prints its number, patient, items and totals", async () => {
    ids.general = await billOn(ids.visit, [ids.dressing, ids.brace]);
    const bill = await finalise(ids.general);
    expect(bill.status).toBe("final");
    const html = await htmlFor(ids.general);

    expect(html).toContain(bill.bill_no);
    expect(html).toContain(`P4 Patient ${tag}`);
    expect(html).toContain(`F4-${tag}`);
    expect(html).toContain(`Dressing ${tag}`);
    expect(html).toContain(`Ankle brace ${tag}`);
    expect(html).toContain(`P4 footer ${tag}`);
    expect(html).not.toContain("SAC/HSN");
    expect(html).not.toContain("GST NO");
    expect(html).not.toContain("Category");
    expect(html).not.toContain("DRAFT");
    expect(html).not.toContain("CANCELLED");

    const stored = await storedTotals(ids.general);
    expect(totalOf(html, "Billed Amount (₹)")).toBe(
      billPdf.amountText(paise(stored.actual_amount)),
    );
    expect(totalOf(html, "Discount (₹)")).toBe(
      paise(stored.discount_amount) ? billPdf.amountText(paise(stored.discount_amount)) : null,
    );
    expect(totalOf(html, "Total Payable Amount (₹)")).toBe(
      billPdf.amountText(paise(stored.patient_payable)),
    );
    expect(paise(stored.claim_amount)).toBe(0);
    expect(totalOf(html, "Claimed From Payer (₹)")).toBeNull();
    expect(totalOf(html, "Paid Amount(₹)")).toBe(billPdf.amountText(paise(stored.paid_amount)));
    expect(totalOf(html, "Mode of Payment")).toBe("Cash");
    expect(totalOf(html, "Round Off (₹)")).toBe(
      paise(stored.round_off) ? billPdf.signedAmountText(paise(stored.round_off)) : null,
    );
    expect(totalOf(html, "Net Payable Amount(₹)")).toBe(
      billPdf.signedAmountText(paise(stored.patient_payable) - paise(stored.paid_amount)),
    );
    expect(totalOf(html, "Net Payable Amount(₹)")).toBe(billPdf.signedAmountText(0));
  });

  test("2. a CGHS Paid bill prints the category and only the last four of the card", async () => {
    const visit = await extraVisit(ids, "Paid");
    ids.paidBill = await billOn(visit.visit, [ids.consultDoctorNew]);
    await bills.setCategory(ids.paidBill, { category: ids.paid, scheme_ref: CARD }, desk, db);
    const bill = await finalise(ids.paidBill);
    expect(bill.totals.payable).toBe(70000);
    expect(bill.totals.claim).toBe(130000);

    const html = await htmlFor(ids.paidBill);
    expect(html).toContain(`P4 CGHS ${tag} › Paid`);
    expect(html).toContain("XXXX1122");
    expect(html).not.toContain(CARD);
    expect(html).not.toContain("7788990011");
    expect(html).toContain(`CGHS ${tag}`);
    expect(html).toContain(billPdf.amountText(130000));
  });

  test("3. a CGHS Referral bill prints the referral number masked, with nothing to pay", async () => {
    const visit = await extraVisit(ids, "Ref");
    const doc = await one(
      `INSERT INTO documents (patient_id, doc_type, title) VALUES ($1, 'referral', 'Referral')
       RETURNING id`,
      [visit.patient],
    );
    ids.referralBill = await billOn(visit.visit, [ids.consultDoctorNew]);
    await bills.setCategory(
      ids.referralBill,
      {
        category: ids.referral,
        scheme_ref: CARD,
        referral_no: REFERRAL,
        referral_doc_id: doc.id,
      },
      desk,
      db,
    );
    const bill = await finalise(ids.referralBill);
    expect(bill.totals.payable).toBe(0);
    expect(bill.totals.claim).toBe(200000);

    const html = await htmlFor(ids.referralBill);
    expect(html).toContain(`P4 CGHS ${tag} › Referral`);
    expect(html).toContain("XXXX1234");
    expect(html).not.toContain(REFERRAL);
    expect(html).not.toContain(CARD);
    expect(html).toContain(billPdf.amountText(200000));
  });

  test("4. the category is left off when the category doesn't print on the bill", async () => {
    const visit = await extraVisit(ids, "Pens");
    const id = await billOn(visit.visit, [ids.dressing]);
    await bills.setCategory(id, { category: ids.pensioner, scheme_ref: CARD }, desk, db);
    await finalise(id);
    const html = await htmlFor(id);
    expect(html).not.toContain("Category");
    expect(html).not.toContain("Pensioner");
    expect(html).not.toContain("XXXX1122");

    await query(`UPDATE patient_schemes SET print_category_on_bill = TRUE WHERE code = $1`, [
      ids.pensioner,
    ]);
    const printed = await htmlFor(id);
    expect(printed).toContain(`P4 CGHS ${tag} › Pensioner`);
    expect(printed).toContain("XXXX1122");
    await query(`UPDATE patient_schemes SET print_category_on_bill = FALSE WHERE code = $1`, [
      ids.pensioner,
    ]);

    await query(`UPDATE patient_schemes SET print_category_on_bill = TRUE WHERE code = $1`, [
      ids.parent,
    ]);
    const inherited = await htmlFor(id);
    expect(inherited).toContain(`P4 CGHS ${tag} › Pensioner`);
    expect(inherited).toContain("XXXX1122");
    await query(`UPDATE patient_schemes SET print_category_on_bill = FALSE WHERE code = $1`, [
      ids.parent,
    ]);
    expect(await htmlFor(id)).not.toContain("XXXX1122");
  });

  test("5. tax columns, SAC/HSN and the GSTIN appear only when GST is on", async () => {
    const off = await htmlFor(ids.general);
    expect(off).not.toContain("CGST");
    expect(off).not.toContain("SGST");
    expect(off).not.toContain(GSTIN);

    const visit = await extraVisit(ids, "Live");
    const draft = await billOn(visit.visit, [ids.dressing, ids.brace]);
    await settings.updateSettings(
      { gstin: GSTIN, legal_name: `P4 Hospital ${tag}`, gst_enabled: true },
      admin,
      db,
    );
    const issued = await htmlFor(ids.general);
    expect(issued).not.toContain("SAC/HSN");
    expect(issued).not.toContain(GSTIN);
    const on = await htmlFor(draft);
    expect(on).toContain("SAC/HSN");
    expect(on).toContain("GST %");
    expect(on).toContain("CGST");
    expect(on).toContain("SGST");
    expect(on).toContain("Tax (₹)");
    expect(on).toContain(GSTIN);
    expect(on).toContain(`P4 Hospital ${tag}`);
    const line = await one(
      `SELECT tax_rate_pct FROM bill_lines WHERE bill_id = $1 ORDER BY line_no LIMIT 1`,
      [draft],
    );
    expect(on).toContain(billPdf.percentText(line.tax_rate_pct));

    await settings.updateSettings({ gst_enabled: false }, admin, db);
    for (const id of [ids.general, draft]) {
      const back = await htmlFor(id);
      expect(back).not.toContain("SAC/HSN");
      expect(back).not.toContain(GSTIN);
    }
  });

  test("6. every entered name, label and footer is escaped, never markup", async () => {
    const visit = await extraVisit(ids, "Xss");
    await query(`UPDATE patients SET name = $2 WHERE id = $1`, [
      visit.patient,
      `P4 ${NASTY} ${tag}`,
    ]);
    const item = await one(
      `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
       VALUES ($1, $2, $3, 300, 'procedure') RETURNING id`,
      [`P4-XSS-${tag}`, `P4 item ${NASTY}`, ids.subgroup],
    );
    try {
      await query(
        `UPDATE patient_schemes SET label = $2, print_category_on_bill = TRUE
                    WHERE code = $1`,
        [ids.pensioner, `P4 label ${NASTY}`],
      );
      await settings.updateSettings({ bill_footer: `P4 footer ${NASTY}` }, admin, db);

      const id = await billOn(visit.visit, [item.id]);
      await bills.setCategory(id, { category: ids.pensioner }, desk, db);
      await finalise(id);

      const html = await htmlFor(id);
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("alert(1)</script>");
      expect(html).toContain(ESCAPED);
      const seen =
        html.match(new RegExp(ESCAPED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ?? [];
      expect(seen.length).toBeGreaterThanOrEqual(4);
    } finally {
      await settings.updateSettings({ bill_footer: `P4 footer ${tag}` }, admin, db);
      await query(
        `UPDATE patient_schemes SET label = 'Pensioner', print_category_on_bill = FALSE
                    WHERE code = $1`,
        [ids.pensioner],
      );
    }
  });

  test("7. a draft says it is not a bill, and a cancelled bill says it is cancelled", async () => {
    const visit = await extraVisit(ids, "Draft");
    const draft = await billOn(visit.visit, [ids.brace]);
    const draftHtml = await htmlFor(draft);
    expect(draftHtml).toContain("DRAFT — NOT A BILL");
    expect(draftHtml).toContain("it is not a bill");
    expect(draftHtml).toContain("Not issued yet");
    expect(draftHtml).toContain(`Ankle brace ${tag}`);

    const dead = await extraVisit(ids, "Dead");
    const id = await billOn(dead.visit, [ids.consultDoctorNew]);
    await bills.setCategory(id, { category: ids.referral, referral_no: REFERRAL }, desk, db);
    const doc = await one(
      `INSERT INTO documents (patient_id, doc_type, title) VALUES ($1, 'referral', 'Referral')
       RETURNING id`,
      [dead.patient],
    );
    await bills.setCategory(id, { referral_doc_id: doc.id }, desk, db);
    const final = await finalise(id);
    await bills.cancelBill(id, { reason: `P4 wrong patient ${NASTY}` }, desk, db);
    const html = await htmlFor(id);
    expect(html).toContain("CANCELLED BILL");
    expect(html).toContain(`P4 wrong patient ${ESCAPED}`);
    expect(html).not.toContain("<script>");
    expect(html).toContain(final.bill_no);
  });

  test("8. a bill with a round-off and a claim prints both, matching what is stored", async () => {
    const visit = await extraVisit(ids, "Round");
    const id = await billOn(visit.visit, [ids.consultDoctorNew, ids.dressing]);
    await bills.setCategory(id, { category: ids.paid, scheme_ref: CARD }, desk, db);
    await bills.addCode(id, { code: CODE }, desk, db);
    const ready = await bills.readBill(id, db);
    expect(ready.totals.round_off).not.toBe(0);
    expect(ready.totals.claim).toBeGreaterThan(0);
    await finalise(id);

    const stored = await storedTotals(id);
    const html = await htmlFor(id);
    expect(totalOf(html, "Round Off (₹)")).toBe(billPdf.signedAmountText(paise(stored.round_off)));
    expect(totalOf(html, "Claimed From Payer (₹)")).toBe(
      billPdf.amountText(paise(stored.claim_amount)),
    );
    expect(totalOf(html, "Total Payable Amount (₹)")).toBe(
      billPdf.amountText(paise(stored.patient_payable)),
    );
    expect(totalOf(html, "Discount (₹)")).toBe(
      paise(stored.discount_amount) ? billPdf.amountText(paise(stored.discount_amount)) : null,
    );
    expect(totalOf(html, "Billed Amount (₹)")).toBe(
      billPdf.amountText(paise(stored.actual_amount)),
    );
    expect(totalOf(html, "Net Payable Amount(₹)")).toBe(
      billPdf.signedAmountText(paise(stored.patient_payable) - paise(stored.paid_amount)),
    );
  });

  test("9. the three bills render as real PDFs", async () => {
    for (const billId of [ids.general, ids.paidBill, ids.referralBill]) {
      const printed = await rendered(() => billPdf.generateBillPdf(billId, desk, db));
      expect(Buffer.isBuffer(printed.pdf)).toBe(true);
      expect(printed.pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(printed.pdf.length).toBeGreaterThan(2000);
      expect(printed.filename).toMatch(/^Bill_.+\.pdf$/);
    }
  });

  test("10. a bill that carries GST keeps its tax on the page after GST is switched off", async () => {
    const tax = await one(
      `INSERT INTO tax_codes (code, sac_hsn, rate_pct) VALUES ($1, '999312', 18) RETURNING id`,
      [`P4TAX-${tag}`],
    );
    const taxed = await one(
      `INSERT INTO service_items (code, name, subgroup_id, base_price, kind, tax_code_id)
       VALUES ($1, $2, $3, 1000, 'procedure', $4) RETURNING id`,
      [`P4-TX-${tag}`, `P4 Taxed ${tag}`, ids.subgroup, tax.id],
    );
    await settings.updateSettings(
      { gstin: GSTIN, legal_name: `P4 Hospital ${tag}`, gst_enabled: true },
      admin,
      db,
    );
    const visit = await extraVisit(ids, "Gst");
    const id = await billOn(visit.visit, [taxed.id]);
    const ready = await bills.readBill(id, db);
    expect(ready.totals.tax).toBe(18000);
    await finalise(id);

    await settings.updateSettings({ gst_enabled: false }, admin, db);
    const html = await htmlFor(id);
    const stored = await storedTotals(id);
    expect(paise(stored.tax_amount)).toBe(18000);
    expect(totalOf(html, "Tax (₹)")).toBe(billPdf.amountText(paise(stored.tax_amount)));
    expect(html).toContain("SAC/HSN");
    expect(html).toContain("999312");
    expect(html).toContain(GSTIN);
    expect(
      paise(stored.actual_amount) -
        paise(stored.discount_amount) +
        paise(stored.tax_amount) +
        paise(stored.round_off),
    ).toBe(paise(stored.patient_payable));
    expect(totalOf(html, "Total Payable Amount (₹)")).toBe(
      billPdf.amountText(paise(stored.patient_payable)),
    );

    const plain = await htmlFor(ids.general);
    expect(plain).not.toContain("SAC/HSN");
    expect(plain).not.toContain(GSTIN);
    await settings.updateSettings({ bill_footer: `P4 footer ${tag}` }, admin, db);
  });

  test("11. every other entered string on the page is escaped, field by field", async () => {
    const LONG = `P4${"z".repeat(300)}`;
    await settings.updateSettings(
      { gstin: GSTIN, legal_name: `P4 Hospital ${NASTY}`, gst_enabled: true },
      admin,
      db,
    );
    try {
      const visit = await extraVisit(ids, "Esc");
      await query(`UPDATE patients SET file_no = $2 WHERE id = $1`, [
        visit.patient,
        `F4${NASTY}`.slice(0, 60),
      ]);
      const item = await one(
        `INSERT INTO service_items (code, name, subgroup_id, base_price, kind)
         VALUES ($1, $2, $3, 400, 'procedure') RETURNING id`,
        [`P4-${NASTY}`.replace(/\s+/g, ""), `${LONG} ${NASTY}`, ids.subgroup],
      );
      await query(
        `UPDATE patient_schemes SET payer_name = $2, print_category_on_bill = TRUE WHERE code = $1`,
        [ids.pensioner, `P4 payer ${NASTY}`],
      );
      const id = await billOn(visit.visit, [item.id]);
      await bills.setCategory(id, { category: ids.pensioner }, desk, db);
      await query(`UPDATE bill_lines SET sac_hsn = $2 WHERE bill_id = $1`, [id, `<td>9993</td>`]);
      const html = await htmlFor(id);

      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<b>");
      expect(fieldOf(html, "UHID")).toContain("&lt;script&gt;");
      expect(fieldOf(html, "Payer")).toBe(`P4 payer ${ESCAPED}`);
      expect(html).toContain(`<div class="bp-org-line">P4 Hospital ${ESCAPED}, `);
      expect(html).toContain(`GST NO: ${GSTIN}`);
      expect(cellsOf(html)).toContain(esc(`P4-${NASTY}`.replace(/\s+/g, "")));
      expect(cellsOf(html)).toContain("&lt;td&gt;9993&lt;/td&gt;");
      expect(html).toContain(LONG);
      expect((html.match(/<td[ >]/g) ?? []).length).toBe((html.match(/<\/td>/g) ?? []).length);
    } finally {
      await settings.updateSettings({ gst_enabled: false }, admin, db);
      await query(
        `UPDATE patient_schemes SET payer_name = NULL, print_category_on_bill = FALSE
                    WHERE code = $1`,
        [ids.pensioner],
      );
    }
  });
  test("12. the bill names the consultant, the operator who finalised it and the payable in words", async () => {
    const doctor = await one(`SELECT name FROM doctors WHERE id = $1`, [CONSULTANTS.banshali.id]);
    const html = await htmlFor(ids.paidBill);
    expect(fieldOf(html, "Consult Name")).toBe(esc(doctor.name));
    expect(fieldOf(html, "Department")).toBe("OPD");
    expect(html).toContain(
      `<span class="bp-operator-label">OPERATOR NAME:</span> ${USERS.reception.short_name} [ `,
    );
    expect(html).toContain('<span class="bp-words-mark">(₹)</span> Seven Hundred Rupees Only');
    expect(html).toContain("AUTHORIZED SIGNATORY");
    expect(html).toContain("TOTAL(₹)");

    const view = await billPdf.billView(ids.paidBill, db);
    const draft = billPdf.buildBillHtml({ ...view, bill: { ...view.bill, status: "draft" } });
    expect(draft).not.toContain("OPERATOR NAME");
  });

  test("13. a long bill repeats the table header on every page and keeps the totals with the last rows", async () => {
    const lines = Array.from({ length: 25 }, (_, index) => ({
      id: String(index + 1),
      bill_code: `P4-LONG-${index + 1}`,
      bill_name: `Long line ${index + 1} ${tag}`,
      quantity: 1,
      rate: 50000,
      actual: 50000,
      discount: 0,
      taxable: 50000,
      cgst: 0,
      sgst: 0,
      patient_payable: 50000,
    }));
    const view = {
      bill: {
        id: "long",
        bill_type: "invoice",
        status: "final",
        bill_no: `LONG-${tag}`,
        bill_date: "2026-09-28",
        lines,
        totals: {
          actual: 1250000,
          discount: 0,
          tax: 0,
          round_off: 0,
          payable: 1250000,
          claim: 0,
          adjustment: 0,
          paid: 1250000,
        },
      },
      patient: { name: `P4 Patient ${tag}`, file_no: `F4-${tag}` },
      category: null,
      settings: { bill_footer: `P4 footer ${tag}`, gst_enabled: false },
      issued: null,
      payments: [],
      hospital: null,
      logo: "",
    };
    const pdf = await rendered(() => billPdf.renderBillPdf(billPdf.buildBillHtml(view)));
    const pages = await pdfPages(pdf);
    expect(pages.length).toBeGreaterThan(1);
    for (const [index, text] of pages.entries()) {
      expect(text).toContain("PARTICULARS");
      expect(text).toContain("RATE");
      expect(text).toContain(`Page ${index + 1} of ${pages.length}`);
    }
    const last = pages[pages.length - 1];
    expect(last).toContain(`Long line 25 ${tag}`);
    expect(last).toContain("BILLED AMOUNT");
    expect(last).toContain("TOTAL PAYABLE AMOUNT");
    expect(last).toContain("NET PAYABLE AMOUNT");
    expect(last).toContain("AUTHORIZED SIGNATORY");
    expect(pages.slice(0, -1).join(" ")).not.toContain("BILLED AMOUNT");
  });

  test("the bill prints how it was paid, split by mode when there is more than one", async () => {
    const visit = await extraVisit(ids, "Modes");
    const id = await billOn(visit.visit, [ids.dressing, ids.brace]);
    expect(await htmlFor(id)).not.toContain("Mode of Payment");
    const draft = await bills.readBill(id, db);
    const due = draft.totals.payable;
    await takings.takePayments(
      id,
      {
        version: draft.version,
        payments: [
          { mode: "cash", amount: 100 },
          { mode: "upi", amount: (due - 10000) / 100, upi_app: "bharatpe", reference: "UPI123" },
        ],
      },
      desk,
      db,
    );
    const html = await htmlFor(id);
    expect(html).toContain("Mode of Payment");
    expect(html).toContain("Cash 100.00");
    expect(html).toContain(`UPI ${billPdf.amountText(due - 10000)}`);

    await query(
      `UPDATE payments SET mode = 'healthray', paid_via = 'card', upi_app = NULL, shift_id = NULL
        WHERE bill_id = $1 AND mode = 'upi'`,
      [id],
    );
    const viaHealthray = await htmlFor(id);
    expect(viaHealthray).toContain(`Card ${billPdf.amountText(due - 10000)}`);
    expect(totalOf(viaHealthray, "Paid in HealthRay (₹)")).toBe(billPdf.amountText(due - 10000));

    await query(`UPDATE payments SET paid_via = NULL WHERE bill_id = $1`, [id]);
    expect(totalOf(await htmlFor(id), "Mode of Payment")).toBe("Cash 100.00");
  });
});
