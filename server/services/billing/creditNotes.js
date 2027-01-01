import { billPatientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import {
  AS_PAID,
  PAYBACK_MODES,
  PAYBACK_NOW_MODES,
  REFUND_MODES,
} from "../../../shared/billingVocab.js";
import { takeRefundedTestsOff } from "./refundedTests.js";
import { writeAudit } from "./audit.js";
import { creditNoteNumber } from "./creditNoteNumber.js";
import { indiaToday } from "./categoryResolver.js";
import { auditFields, lockRow, readNumber } from "./common.js";
import { lockVisitOfBill } from "../giniflow/visitGate.js";
import { ISSUED_GST_COLUMNS, issuedGstReady } from "./issuedGst.js";
import {
  moneyOn,
  noteDue,
  payOut,
  refundLegs,
  refundPlan,
  releaseTestOrders,
  restoreDepositLegs,
} from "./payments.js";
import { paidOutOn, refundModeChoices } from "./refundMode.js";
import { revertRefusal } from "./refundRevert.js";
import { assertNotEditing } from "./editLock.js";
import { syncMemberships } from "./membershipCards.js";
import { httpError, inTransaction } from "./transaction.js";
import { cleanManualDiscount, manualAmount } from "./manualDiscounts.js";
import { allocate } from "./priceBill.js";
import { activePackages, listPriceOf } from "./packages.js";

const BILL_COLUMNS = `id, bill_no, series, fy, bill_type, original_bill_id, patient_id, visit_id,
  appointment_id, bill_date::text AS bill_date, status, scheme_code, scheme_label, payer_name,
  ${billPatientAgeSql("bills")} AS patient_age, actual_amount, discount_amount, tax_amount, patient_payable, claim_amount,
  adjustment_amount, round_off, paid_amount, claim_status, version, finalised_by, finalised_at,
  created_at, credit_kind, manual_discount_kind, manual_discount_value, manual_discount_reason,
  manual_discount_by`;

const SPEC = { table: "bills", noun: "bill", columns: BILL_COLUMNS };

const COPIED = [
  "service_item_id",
  "source",
  "lab_order_id",
  "doctor_id",
  "group_code",
  "subgroup_code",
  "item_code",
  "bill_code",
  "bill_name",
  "base_rate",
  "rate",
  "tax_code",
  "sac_hsn",
  "tax_rate_pct",
  "payment_rule_id",
  "payment_rule",
  "package_item_id",
];

const PARTS = [
  "actual_amount",
  "discount",
  "listed_discount",
  "payable_discount",
  "bill_discount",
  "taxable",
  "cgst",
  "sgst",
  "patient_payable",
  "claim_amount",
  "adjustment_amount",
];

const CREDITED = ["quantity", ...PARTS];

const LINES_SQL = `
  SELECT l.id, l.line_no, l.is_live, l.quantity, ${[...COPIED, ...PARTS].map((key) => `l.${key}`).join(", ")},
         o.id AS order_id, o.sample_status, pk.name AS package_name,
         ${CREDITED.map((key) => `c.${key} AS credited_${key}`).join(", ")},
         dc.given AS discount_credited
    FROM bill_lines l
    LEFT JOIN giniflow_lab_orders o ON o.id = l.lab_order_id
    LEFT JOIN service_items pk ON pk.id = l.package_item_id
    LEFT JOIN LATERAL (
      SELECT ${CREDITED.map((key) => `COALESCE(SUM(x.${key}), 0) AS ${key}`).join(", ")}
        FROM bill_lines x WHERE x.credited_line_id = l.id
    ) c ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(x.patient_payable), 0) AS given
        FROM bill_lines x JOIN bills n ON n.id = x.bill_id
       WHERE x.credited_line_id = l.id AND n.credit_kind = 'discount'
    ) dc ON TRUE
   WHERE l.bill_id = $1
   ORDER BY l.line_no, l.id`;

const NOTE_LINE_COLUMNS = `id, line_no, credited_line_id, service_item_id, source, lab_order_id,
  item_code, bill_code, bill_name, quantity, rate, actual_amount, discount, taxable, cgst, sgst,
  tax_code, sac_hsn, tax_rate_pct, payment_rule, patient_payable, claim_amount, adjustment_amount,
  package_item_id`;

export const REFUND_LINES_MAX = 100;
export const FLOOR_CANCEL_WAITING = "floor_cancel_waiting_on";
const QUANTITY_MAX = 999999.99;
const ROUND_OFF = { min: -49, max: 50 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rupees = (amount) => (amount / 100).toFixed(2);
const hundredths = (quantity) => Math.round(Number(quantity) * 100);
const quantityText = (value) => String(value / 100);

const billLabel = (bill) => (bill?.bill_no ? `bill ${bill.bill_no}` : "this visit's draft bill");

function cleanUuid(value, label) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(text)) throw httpError(400, `Choose a valid ${label}`);
  return text.toLowerCase();
}

export function cleanRefundMode(value) {
  if (value === undefined || value === null || value === "") return AS_PAID;
  const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!REFUND_MODES.includes(mode)) {
    throw httpError(
      400,
      "Money can go back only as one of: as paid, cash, card, UPI, kept as deposit",
    );
  }
  return mode;
}

function cleanQuantity(value) {
  const message = "The quantity to refund must be a number";
  const quantity = readNumber(value, message);
  if (quantity === undefined) return null;
  if (quantity <= 0 || quantity > QUANTITY_MAX) {
    throw httpError(400, `The quantity to refund must be more than 0 and at most ${QUANTITY_MAX}`);
  }
  if (Number(quantity.toFixed(2)) !== quantity) {
    throw httpError(400, "The quantity to refund can have at most 2 decimals");
  }
  return quantity;
}

export function cleanRefundLines(value) {
  if (!Array.isArray(value) || !value.length) {
    throw httpError(400, "Choose the lines to refund, or the whole bill");
  }
  if (value.length > REFUND_LINES_MAX) {
    throw httpError(400, `At most ${REFUND_LINES_MAX} lines can be refunded at once`);
  }
  const seen = new Set();
  return value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw httpError(400, "Each line to refund needs the line and the quantity");
    }
    const lineId = cleanUuid(entry.line_id, "line");
    if (seen.has(lineId)) {
      throw httpError(
        400,
        "A line can be asked for only once — put all of its quantity on one row",
        {
          line_id: lineId,
        },
      );
    }
    seen.add(lineId);
    return { line_id: lineId, quantity: cleanQuantity(entry.quantity) };
  });
}

function share(total, part, whole) {
  if (part === whole) return total;
  return Number((BigInt(total) * BigInt(part) * 2n + BigInt(whole)) / (BigInt(whole) * 2n));
}

const amountsOf = (row, prefix) =>
  Object.fromEntries(PARTS.map((key) => [key, paise(row[`${prefix}${key}`])]));

function lineOf(row) {
  return {
    row,
    id: row.id,
    line_no: row.line_no,
    name: row.bill_name,
    is_live: row.is_live,
    quantity: hundredths(row.quantity),
    credited_quantity: hundredths(row.credited_quantity),
    original: amountsOf(row, ""),
    credited: amountsOf(row, "credited_"),
    discount_credited: paise(row.discount_credited ?? 0),
    order: row.order_id
      ? { id: row.order_id, done: !UNDRAWN_SAMPLE_STATUSES.includes(row.sample_status) }
      : null,
  };
}

function assertCreditable(bill) {
  if (bill.bill_type !== "invoice") {
    throw httpError(409, "That is a credit note — only a bill can be refunded");
  }
  if (bill.status === "draft") {
    throw httpError(
      409,
      `${billLabel(bill)} is still a draft — remove the line instead of refunding it`,
    );
  }
  if (bill.status === "cancelled") {
    throw httpError(409, `${billLabel(bill)} was cancelled, so there is nothing to refund`);
  }
  return bill;
}

async function loadCredit(db, billId, { lock }) {
  const id = cleanUuid(billId, "bill");
  let bill;
  if (lock) {
    await lockVisitOfBill(db, id);
    bill = await lockRow(db, SPEC, id);
  } else {
    const { rows } = await db.query(`SELECT ${BILL_COLUMNS} FROM bills WHERE id = $1`, [id]);
    if (!rows.length) throw httpError(404, "That bill no longer exists");
    bill = rows[0];
  }
  assertCreditable(bill);
  await assertNotEditing(db, bill.id, "refunding it");
  const { rows } = await db.query(LINES_SQL, [bill.id]);
  const { rows: prior } = await db.query(
    `SELECT COALESCE(SUM(round_off), 0) AS round_off, COALESCE(SUM(claim_amount), 0) AS claim
       FROM bills WHERE original_bill_id = $1`,
    [bill.id],
  );
  return {
    bill,
    lines: rows.map(lineOf),
    packages: rows.some((row) => row.package_item_id) ? await activePackages(db) : [],
    priorRoundOff: paise(prior[0].round_off),
    priorClaim: paise(prior[0].claim),
  };
}

function creditPiece(line, quantity) {
  return scaledPiece(line, quantity, line.credited_quantity + quantity, line.quantity);
}

function amountPiece(line, quantity, amount) {
  const paid = line.original.patient_payable;
  if (!paid) return scaledPiece(line, quantity, 0, 1);
  return scaledPiece(line, quantity, line.credited.patient_payable + amount, paid);
}

function scaledPiece(line, quantity, after, whole) {
  const o = line.original;
  const c = line.credited;
  const upTo = (key) => share(o[key], after, whole) - c[key];
  const offActual = (x) => x.discount - x.payable_discount - x.bill_discount;
  const listedOff = (x) => x.listed_discount - x.payable_discount;
  const piece = {
    payable_discount: upTo("payable_discount"),
    bill_discount: upTo("bill_discount"),
    cgst: upTo("cgst"),
    patient_payable: upTo("patient_payable"),
    claim_amount: upTo("claim_amount"),
    adjustment_amount: upTo("adjustment_amount"),
  };
  const off = share(offActual(o), after, whole) - offActual(c);
  const listed = share(listedOff(o), after, whole) - listedOff(c);
  piece.sgst = piece.cgst;
  piece.discount = off + piece.payable_discount + piece.bill_discount;
  piece.listed_discount = listed + piece.payable_discount;
  piece.taxable =
    piece.patient_payable +
    piece.claim_amount +
    piece.adjustment_amount +
    piece.payable_discount +
    piece.bill_discount -
    piece.cgst -
    piece.sgst;
  piece.actual_amount = off + piece.taxable;
  const fits =
    off >= 0 &&
    listed >= 0 &&
    PARTS.every((key) => piece[key] >= 0 && c[key] + piece[key] <= o[key]);
  if (!fits) {
    throw httpError(
      409,
      `${line.name} can't be credited ${quantityText(quantity)} at a time — credit what is left of it in one go`,
      { line_id: line.id },
    );
  }
  return { ...piece, listed_actual: share(paise(line.row.rate), quantity, 100) };
}

function chooseLine(bill, byId, entry) {
  const line = byId.get(entry.line_id);
  if (!line) {
    throw httpError(409, `That line isn't on ${billLabel(bill)}`, { line_id: entry.line_id });
  }
  const left = line.quantity - line.credited_quantity;
  if (left <= 0) {
    throw httpError(409, `${line.name} has already been credited in full`, { line_id: line.id });
  }
  const quantity = entry.quantity === null ? left : hundredths(entry.quantity);
  if (quantity > left) {
    throw httpError(409, `Only ${quantityText(left)} of ${line.name} is left to credit`, {
      line_id: line.id,
      left: left / 100,
    });
  }
  if (bill.claim_status === "cleared" && line.original.claim_amount > 0) {
    throw httpError(
      409,
      `${line.name}'s claim of ₹${rupees(line.original.claim_amount)} has already been paid by ${bill.payer_name ?? "the payer"}, so it can't be credited here — that money went to the payer, not the patient`,
      { code: "claim_cleared", line_id: line.id },
    );
  }
  return { line, quantity, piece: creditPiece(line, quantity), frees: quantity === left };
}

const leftToPay = (line) => line.original.patient_payable - line.credited.patient_payable;

function packageCredit(packages, lines, chosen) {
  const groups = new Map();
  for (const entry of chosen) {
    const packageId = entry.line.row.package_item_id;
    if (packageId && entry.frees) groups.set(packageId, [...(groups.get(packageId) ?? []), entry]);
  }
  for (const [packageId, entries] of groups) {
    const members = lines.filter((line) => line.row.package_item_id === packageId);
    const open = members.filter((line) => line.credited_quantity < line.quantity);
    const taking = new Set(entries.map((entry) => entry.line.id));
    const staying = open.filter((line) => !taking.has(line.id));
    const listed = members.reduce(
      (sum, line) => sum + Math.round((paise(line.row.rate) * line.quantity) / 100),
      0,
    );
    const paid = members.reduce((sum, line) => sum + line.original.patient_payable, 0);
    const stayingList = listPriceOf(
      packages,
      staying.map((line) => ({
        item_id: line.row.service_item_id,
        base: paise(line.row.base_rate),
      })),
    );
    const keep = listed ? Math.round((stayingList * paid) / listed) : 0;
    const most = entries.reduce((sum, entry) => sum + leftToPay(entry.line), 0);
    const owedBack = Math.min(
      most,
      Math.max(0, open.reduce((sum, line) => sum + leftToPay(line), 0) - keep),
    );
    const base = entries.map((entry) => leftToPay(entry.line));
    const amounts = new Map(
      allocate(
        owedBack,
        base.map((_, index) => index),
        base,
      ).map(({ index, share: part }) => [index, part]),
    );
    entries.forEach((entry, index) => {
      entry.piece = amountPiece(entry.line, entry.quantity, amounts.get(index) ?? 0);
    });
  }
  return chosen;
}

function planCredit(loaded, wanted) {
  const { bill, lines } = loaded;
  const byId = new Map(lines.map((line) => [line.id, line]));
  const chosen = packageCredit(
    loaded.packages ?? [],
    lines,
    wanted
      .map((entry) => chooseLine(bill, byId, entry))
      .sort((a, b) => a.line.line_no - b.line.line_no),
  );
  const sum = (key) => chosen.reduce((total, entry) => total + entry.piece[key], 0);
  const taken = new Map(chosen.map((entry) => [entry.line.id, entry.quantity]));
  const creditsEverything = lines.every(
    (line) => line.credited_quantity + (taken.get(line.id) ?? 0) === line.quantity,
  );
  const linePayable = sum("patient_payable");
  const roundOff = creditsEverything
    ? Math.min(
        ROUND_OFF.max,
        Math.max(ROUND_OFF.min, -linePayable, paise(bill.round_off) - loaded.priorRoundOff),
      )
    : 0;
  return {
    lines: chosen,
    credits_everything: creditsEverything,
    totals: {
      actual: sum("actual_amount"),
      discount: sum("discount"),
      tax: sum("cgst") + sum("sgst"),
      payable: linePayable + roundOff,
      claim: sum("claim_amount"),
      adjustment: sum("adjustment_amount"),
      round_off: roundOff,
    },
  };
}

function wantedFrom(input, lines) {
  if (input?.whole_bill === true) {
    const open = lines.filter((line) => line.credited_quantity < line.quantity);
    if (!open.length) {
      throw httpError(409, "Everything on this bill has already been credited");
    }
    return open.map((line) => ({ line_id: line.id, quantity: null }));
  }
  return cleanRefundLines(input?.lines);
}

const shapePlanLine = (entry) => ({
  line_id: entry.line.id,
  line_no: entry.line.line_no,
  bill_name: entry.line.name,
  quantity: entry.quantity / 100,
  left_after: (entry.line.quantity - entry.line.credited_quantity - entry.quantity) / 100,
  frees_line: entry.frees,
  test: entry.line.order
    ? { lab_order_id: entry.line.order.id, done: entry.line.order.done }
    : null,
  actual: entry.piece.actual_amount,
  discount: entry.piece.discount,
  tax: entry.piece.cgst + entry.piece.sgst,
  patient_payable: entry.piece.patient_payable,
  claim: entry.piece.claim_amount,
  adjustment: entry.piece.adjustment_amount,
});

export async function checkRefund(client, billId, input) {
  const loaded = await loadCredit(client, billId, { lock: false });
  const plan = planCredit(loaded, wantedFrom(input, loaded.lines));
  return {
    bill: loaded.bill,
    plan,
    refund_lines: plan.lines.map((entry) => ({
      line_id: entry.line.id,
      quantity: entry.quantity / 100,
    })),
  };
}

export async function previewCredit(billId, input, db = pool) {
  const mode = cleanRefundMode(input?.mode);
  const { bill, plan, refund_lines: refundLines } = await checkRefund(db, billId, input);
  const money = await moneyOn(db, bill.id);
  const owedAfter = Math.max(0, money.payable - money.credited - plan.totals.payable);
  const due = Math.min(plan.totals.payable, Math.max(0, money.held - owedAfter));
  return {
    bill_id: bill.id,
    bill_no: bill.bill_no,
    refund_lines: refundLines,
    lines: plan.lines.map(shapePlanLine),
    totals: plan.totals,
    tests_done: plan.lines.filter((entry) => entry.line.order?.done).map((e) => e.line.name),
    refund: {
      due,
      against_balance: plan.totals.payable - due,
      mode,
      legs: await refundLegs(db, bill.id, mode, due),
    },
  };
}

export async function creditableLines(billId, db = pool) {
  const { bill, lines } = await loadCredit(db, billId, { lock: false });
  return {
    bill_id: bill.id,
    bill_no: bill.bill_no,
    claim_status: bill.claim_status,
    lines: lines.map((line) => ({
      line_id: line.id,
      line_no: line.line_no,
      bill_name: line.name,
      service_item_id: line.row.service_item_id,
      quantity: line.quantity / 100,
      credited_quantity: line.credited_quantity / 100,
      left: (line.quantity - line.credited_quantity) / 100,
      patient_payable: line.original.patient_payable,
      claim: line.original.claim_amount,
      credited_payable: line.credited.patient_payable,
      credited_claim: line.credited.claim_amount,
      claim_cleared: bill.claim_status === "cleared" && line.original.claim_amount > 0,
      test: line.order ? { lab_order_id: line.order.id, done: line.order.done } : null,
      package_item_id: line.row.package_item_id ?? null,
      package_name: line.row.package_name ?? null,
    })),
  };
}

const LINE_INSERT = [
  "bill_id",
  "visit_id",
  "line_no",
  "is_live",
  "credited_line_id",
  "quantity",
  "listed_actual",
  ...COPIED,
  ...PARTS,
  "created_by",
  "updated_by",
];

async function insertNoteLine(client, note, index, entry, ctx) {
  const values = {
    bill_id: note.id,
    visit_id: note.visit_id,
    line_no: index + 1,
    is_live: false,
    credited_line_id: entry.line.id,
    quantity: quantityText(entry.quantity),
    listed_actual: rupees(entry.piece.listed_actual),
    ...Object.fromEntries(COPIED.map((key) => [key, entry.line.row[key]])),
    ...Object.fromEntries(PARTS.map((key) => [key, rupees(entry.piece[key])])),
    created_by: ctx?.actorId ?? null,
    updated_by: ctx?.actorId ?? null,
  };
  const { rows } = await client.query(
    `INSERT INTO bill_lines (${LINE_INSERT.join(", ")})
     VALUES (${LINE_INSERT.map((_, i) => `$${i + 1}`).join(", ")})
     RETURNING ${NOTE_LINE_COLUMNS}`,
    LINE_INSERT.map((key) => values[key]),
  );
  return rows[0];
}

async function insertNote(client, bill, plan, number, day, ctx) {
  const snapshot = (await issuedGstReady(client)) ? ISSUED_GST_COLUMNS : [];
  const { rows } = await client.query(
    `INSERT INTO bills (bill_type, original_bill_id, patient_id, visit_id, appointment_id,
                        bill_date, status, scheme_code, scheme_label, payer_name, patient_age,
                        actual_amount, discount_amount, tax_amount, patient_payable, claim_amount,
                        adjustment_amount, round_off, bill_no, series, fy, finalised_by,
                        finalised_at, created_by, updated_by${snapshot.map((c) => `, ${c}`).join("")})
     SELECT 'credit_note', $1, $2, $3, $4, $5::date, 'final', $6, $7, $8, $9, $10, $11, $12, $13,
            $14, $15, $16, $17, $18, $19, $20, NOW(), $20, $20${snapshot.map((c) => `, o.${c}`).join("")}
       FROM bills o WHERE o.id = $1
     RETURNING ${BILL_COLUMNS}`,
    [
      bill.id,
      bill.patient_id,
      bill.visit_id,
      bill.appointment_id,
      day,
      bill.scheme_code,
      bill.scheme_label,
      bill.payer_name,
      bill.patient_age,
      rupees(plan.totals.actual),
      rupees(plan.totals.discount),
      rupees(plan.totals.tax),
      rupees(plan.totals.payable),
      rupees(plan.totals.claim),
      rupees(plan.totals.adjustment),
      rupees(plan.totals.round_off),
      number.number,
      number.series,
      number.fy,
      ctx?.actorId ?? null,
    ],
  );
  return rows[0];
}

async function ordersToRelease(client, bill, plan, { releaseDoneTests = false } = {}) {
  const candidates = [
    ...new Set(
      plan.lines
        .filter(
          (entry) =>
            entry.frees && entry.line.order && (releaseDoneTests || !entry.line.order.done),
        )
        .map((entry) => entry.line.order.id),
    ),
  ];
  if (!candidates.length) return [];
  const { rows } = await client.query(
    `SELECT DISTINCT lab_order_id FROM bill_lines
      WHERE bill_id = $1 AND is_live AND lab_order_id = ANY($2::uuid[])`,
    [bill.id, candidates],
  );
  const stillBilled = new Set(rows.map((row) => row.lab_order_id));
  return candidates.filter((id) => !stillBilled.has(id));
}

function refuseDoneTests(plan, adminReason) {
  if (adminReason) return;
  const done = plan.lines.find((entry) => entry.line.order?.done);
  if (!done) return;
  throw httpError(
    409,
    `${done.line.name} has already been done, so it can be refunded only with the admin's reason — write it in the note`,
    { code: "test_done", line_id: done.line.id },
  );
}

export async function creditNoteIn(client, input, ctx) {
  if (typeof client?.release !== "function") {
    throw new Error("creditNoteIn needs the approving transaction's client, not the pool");
  }
  const adminReason = typeof input?.adminReason === "string" ? input.adminReason.trim() : "";
  const loaded = await loadCredit(client, input?.billId, { lock: true });
  const plan = planCredit(loaded, cleanRefundLines(input?.lines));
  refuseDoneTests(plan, adminReason);
  const bill = loaded.bill;
  const day = indiaToday();
  const number = await creditNoteNumber(client, bill, day);
  const note = await insertNote(client, bill, plan, number, day, ctx);
  const noteLines = [];
  for (const [index, entry] of plan.lines.entries()) {
    noteLines.push(await insertNoteLine(client, note, index, entry, ctx));
  }
  const freed = plan.lines.filter((entry) => entry.frees).map((entry) => entry.line.id);
  if (freed.length) {
    await client.query(
      `UPDATE bill_lines SET is_live = FALSE, updated_at = NOW(), updated_by = $2
        WHERE id = ANY($1::uuid[]) AND is_live`,
      [freed, ctx?.actorId ?? null],
    );
    await syncMemberships(client, bill.id, ctx);
  }
  const claimGone =
    bill.claim_status === "pending" &&
    loaded.priorClaim + plan.totals.claim >= paise(bill.claim_amount);
  const { rows: updated } = await client.query(
    `UPDATE bills
        SET claim_status = CASE WHEN $2 THEN 'none' ELSE claim_status END,
            version = version + 1, updated_at = NOW(), updated_by = $3
      WHERE id = $1
      RETURNING ${BILL_COLUMNS}`,
    [bill.id, claimGone, ctx?.actorId ?? null],
  );
  const released = await releaseTestOrders(
    client,
    updated[0],
    ctx,
    await ordersToRelease(client, bill, plan, {
      releaseDoneTests: input?.releaseDoneTests === true,
    }),
  );
  const takenOff = input?.requestId ? await takeRefundedTestsOff(client, updated[0], ctx) : [];
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: note.id,
    action: "create",
    after: {
      ...note,
      lines: noteLines,
      request_id: input?.requestId ?? null,
      admin_reason: adminReason || null,
    },
    ...auditFields(ctx),
  });
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: bill.id,
    action: "update",
    before: bill,
    after: {
      ...updated[0],
      credit_note_id: note.id,
      credit_note_no: note.bill_no,
      freed_lines: freed,
      released_orders: released.map((order) => order.lab_order_id),
      tests_taken_off: takenOff,
    },
    ...auditFields(ctx),
  });
  return {
    credit_note_id: note.id,
    credit_note_no: note.bill_no,
    totals: plan.totals,
    freed_lines: freed,
    released,
  };
}

const shapeNoteLine = (row) => ({
  id: row.id,
  line_no: row.line_no,
  credited_line_id: row.credited_line_id,
  service_item_id: row.service_item_id,
  source: row.source,
  lab_order_id: row.lab_order_id,
  item_code: row.item_code,
  bill_code: row.bill_code,
  bill_name: row.bill_name,
  quantity: Number(row.quantity),
  rate: paise(row.rate),
  actual: paise(row.actual_amount),
  discount: paise(row.discount),
  taxable: paise(row.taxable),
  cgst: paise(row.cgst),
  sgst: paise(row.sgst),
  tax: paise(row.cgst) + paise(row.sgst),
  tax_code: row.tax_code,
  sac_hsn: row.sac_hsn,
  tax_rate_pct: row.tax_rate_pct === null ? null : Number(row.tax_rate_pct),
  payment_rule: row.payment_rule,
  patient_payable: paise(row.patient_payable),
  claim: paise(row.claim_amount),
  adjustment: paise(row.adjustment_amount),
});

async function shapeCreditNote(db, row) {
  const { rows: lines } = await db.query(
    `SELECT ${NOTE_LINE_COLUMNS} FROM bill_lines WHERE bill_id = $1 ORDER BY line_no, id`,
    [row.id],
  );
  const { rows: originals } = await db.query(
    `SELECT id, bill_no, bill_date::text AS bill_date FROM bills WHERE id = $1`,
    [row.original_bill_id],
  );
  const { rows: requests } = await db.query(
    `SELECT id, kind, reason, requested_mode, approved_mode, mode_reason, decision_note
       FROM billing_requests WHERE credit_note_id = $1`,
    [row.id],
  );
  const plan = await refundPlan(row.id, db);
  const paidOut = await paidOutOn(db, row.id);
  const request = requests[0] ?? null;
  return {
    id: row.id,
    bill_no: row.bill_no,
    bill_type: row.bill_type,
    status: row.status,
    bill_date: row.bill_date,
    series: row.series,
    fy: row.fy,
    patient_id: row.patient_id,
    visit_id: row.visit_id,
    category: row.scheme_code,
    category_label: row.scheme_label,
    payer_name: row.payer_name,
    version: row.version,
    original: originals[0] ?? null,
    totals: {
      actual: paise(row.actual_amount),
      discount: paise(row.discount_amount),
      tax: paise(row.tax_amount),
      payable: paise(row.patient_payable),
      claim: paise(row.claim_amount),
      adjustment: paise(row.adjustment_amount),
      round_off: paise(row.round_off),
      refunded: paise(row.paid_amount),
    },
    refund: {
      request_id: request?.id ?? null,
      reason: request?.reason ?? null,
      requested_mode: request?.requested_mode ?? null,
      approved_mode: request?.approved_mode ?? null,
      mode_reason: request?.mode_reason ?? null,
      admin_note: request?.decision_note ?? null,
      due: plan.due,
      legs: plan.legs,
      paid: paidOut.map(({ mode, amount, reference }) => ({
        mode,
        amount: paise(amount),
        reference,
      })),
      mode_choices: request?.approved_mode ? refundModeChoices(plan.due, paidOut) : [],
    },
    lines: lines.map(shapeNoteLine),
    credit_kind: row.credit_kind,
    can_revert: !revertRefusal({
      creditKind: row.credit_kind,
      requestKind: request?.kind,
      paidModes: paidOut.map((payment) => payment.mode),
    }),
    discount: discountOf(row),
    finalised_at: row.finalised_at,
    created_at: row.created_at,
  };
}

export async function readCreditNote(creditNoteId, db = pool) {
  const id = cleanUuid(creditNoteId, "credit note");
  const { rows } = await db.query(`SELECT ${BILL_COLUMNS} FROM bills WHERE id = $1`, [id]);
  if (!rows.length) throw httpError(404, "That credit note no longer exists");
  if (rows[0].bill_type !== "credit_note")
    throw httpError(409, "That is a bill, not a credit note");
  if (rows[0].status === "cancelled") {
    throw httpError(409, `Credit note ${rows[0].bill_no} was reverted`);
  }
  return shapeCreditNote(db, rows[0]);
}

export async function listCreditNotes(billId, db = pool) {
  const id = cleanUuid(billId, "bill");
  const { rows } = await db.query(
    `SELECT ${BILL_COLUMNS} FROM bills
      WHERE original_bill_id = $1 AND status <> 'cancelled' ORDER BY created_at, id`,
    [id],
  );
  const notes = [];
  for (const row of rows) notes.push(await shapeCreditNote(db, row));
  return notes;
}

const CREDIT_SUMMARY_SQL = `
  SELECT c.id, c.bill_no, c.bill_date::text AS bill_date, c.patient_payable, c.paid_amount,
         c.version, c.credit_kind,
         COALESCE(r.approved_mode, CASE WHEN c.credit_kind = 'discount' THEN '${AS_PAID}' END)
           AS approved_mode
    FROM bills c LEFT JOIN billing_requests r ON r.credit_note_id = c.id
   WHERE c.original_bill_id = $1 AND c.bill_type = 'credit_note' AND c.status <> 'cancelled'
   ORDER BY c.created_at, c.id`;

const LATEST_REFUND_SQL = `
  SELECT id, status, reason, reason_code, requested_mode, approved_mode, mode_reason,
         decision_note, requested_at, decided_at, credit_note_id
    FROM billing_requests
   WHERE bill_id = $1 AND kind = 'refund'
   ORDER BY requested_at DESC, id DESC
   LIMIT 1`;

const CANCELLED_NOT_REFUNDED_SQL = `
  SELECT l.id, l.bill_name, l.quantity, l.patient_payable, w.after
    FROM bill_lines l
    JOIN LATERAL (
      SELECT a.after FROM billing_audit a
       WHERE a.entity = 'bill_lines' AND a.entity_id = l.id::text
         AND a.after ? '${FLOOR_CANCEL_WAITING}'
       ORDER BY a.at DESC LIMIT 1
    ) w ON TRUE
   WHERE l.bill_id = $1 AND l.credited_line_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM bill_lines x WHERE x.credited_line_id = l.id)
     AND NOT EXISTS (SELECT 1 FROM billing_requests r
                      WHERE r.bill_id = l.bill_id AND r.kind = 'refund'
                        AND r.refund_lines @> jsonb_build_array(
                              jsonb_build_object('line_id', l.id::text)))
   ORDER BY l.line_no, l.id`;

const shapeCancelled = (row) => ({
  line_id: row.id,
  bill_name: row.bill_name,
  quantity: Number(row.quantity),
  patient_payable: paise(row.patient_payable),
  reason_code: row.after.refund_reason_code ?? null,
  note: row.after.refund_note ?? null,
});

export async function billCredits(db, bill) {
  if (bill?.bill_type !== "invoice" || bill.status === "draft") return null;
  const money = await moneyOn(db, bill.id);
  const [{ rows: notes }, { rows: requests }, { rows: cancelled }] = await Promise.all([
    db.query(CREDIT_SUMMARY_SQL, [bill.id]),
    db.query(LATEST_REFUND_SQL, [bill.id]),
    db.query(CANCELLED_NOT_REFUNDED_SQL, [bill.id]),
  ]);
  const shaped = notes.map((row) => {
    const left = paise(row.patient_payable) - paise(row.paid_amount);
    return {
      id: row.id,
      bill_no: row.bill_no,
      bill_date: row.bill_date,
      version: row.version,
      payable: paise(row.patient_payable),
      refunded: paise(row.paid_amount),
      due: row.approved_mode ? Math.max(0, Math.min(left, money.refundable)) : 0,
      approved_mode: row.approved_mode ?? null,
      credit_kind: row.credit_kind,
    };
  });
  const unpaid = shaped.reduce((sum, note) => sum + note.payable - note.refunded, 0);
  const request = requests[0] ?? null;
  return {
    credited: money.credited,
    refunded: money.paid_out,
    balance: money.balance,
    to_pay_back: Math.max(0, Math.min(unpaid, money.refundable)),
    notes: shaped,
    cancelled_not_refunded: cancelled.map(shapeCancelled),
    request: request && {
      id: request.id,
      status: request.status,
      reason: request.reason,
      reason_code: request.reason_code ?? null,
      requested_mode: request.requested_mode,
      approved_mode: request.approved_mode ?? null,
      mode_reason: request.mode_reason ?? null,
      decision_note: request.decision_note ?? null,
      requested_at: request.requested_at,
      decided_at: request.decided_at ?? null,
      credit_note_id: request.credit_note_id ?? null,
    },
  };
}

const discountOf = (row) =>
  row.credit_kind === "discount" && row.manual_discount_kind
    ? {
        kind: row.manual_discount_kind,
        value: Number(row.manual_discount_value),
        reason: row.manual_discount_reason ?? null,
        by: row.manual_discount_by ?? null,
      }
    : null;

const ONLY_PAYABLE = (share) => ({
  ...Object.fromEntries(PARTS.map((key) => [key, 0])),
  actual_amount: share,
  taxable: share,
  patient_payable: share,
  listed_actual: 0,
});

function cleanDiscountItem(input) {
  const discount = cleanManualDiscount({ kind: input?.kind, value: input?.value }, "The discount");
  if (!discount) throw httpError(400, "Enter the discount");
  const lineId = input?.line_id ? cleanUuid(input.line_id, "line") : null;
  const packageItemId = input?.package_item_id ? Number(input.package_item_id) : null;
  if (lineId && packageItemId) throw httpError(400, "Choose one line or one package, not both");
  return { discount, lineId, packageItemId };
}

function cleanDiscountItems(input) {
  if (input?.items === undefined) return [cleanDiscountItem(input)];
  if (!Array.isArray(input.items) || !input.items.length) {
    throw httpError(400, "Choose the items to discount");
  }
  if (["kind", "value", "line_id", "package_item_id"].some((key) => input[key] != null)) {
    throw httpError(400, "Send one discount or a list of item discounts, not both");
  }
  const items = input.items.map(cleanDiscountItem);
  if (items.some((item) => !item.lineId && !item.packageItemId)) {
    throw httpError(400, "Each discount in the list needs its item");
  }
  return items;
}

function cleanFinalDiscount(input) {
  const items = cleanDiscountItems(input);
  const text = typeof input?.reason === "string" ? input.reason.trim() : "";
  if (text.length > 1000) throw httpError(400, "The reason can be at most 1000 characters");
  const payback = input?.payback ?? AS_PAID;
  if (!PAYBACK_MODES.includes(payback)) {
    throw httpError(
      400,
      "Choose how the money goes back: cash, UPI, deposit or the way it was paid",
    );
  }
  const reference = typeof input?.reference === "string" ? input.reference.trim() || null : null;
  return { items, reason: text || null, payback, reference };
}

const discountTarget = ({ lineId, packageItemId }) => {
  if (lineId) return (line) => line.id === lineId;
  if (packageItemId) return (line) => Number(line.row.package_item_id) === packageItemId;
  return () => true;
};

function wholeBillDiscount(lines) {
  return lines
    .filter((line) => line.quantity > line.credited_quantity)
    .reduce(
      (sum, line) => {
        const left = line.quantity - line.credited_quantity;
        return {
          gross: sum.gross + share(line.original.actual_amount, left, line.quantity),
          given:
            sum.given + share(line.original.discount, left, line.quantity) + line.discount_credited,
        };
      },
      { gross: 0, given: 0 },
    );
}

function planDiscountItem(loaded, { discount, lineId, packageItemId }, named) {
  const { bill } = loaded;
  const lines = loaded.lines.filter(discountTarget({ lineId, packageItemId }));
  if (bill.status !== "final") {
    throw httpError(409, `${billLabel(bill)} is not final — give the discount on the draft`);
  }
  if (lineId && !lines.length) {
    throw httpError(409, `That line isn't on ${billLabel(bill)}`, { line_id: lineId });
  }
  if (packageItemId && !lines.length) {
    throw httpError(409, `That package isn't on ${billLabel(bill)}`);
  }
  const label = named
    ? (packageItemId && lines[0].row.package_name) || lines[0].name
    : billLabel(bill);
  const open = lines
    .map((line) => ({ line, left: line.original.patient_payable - line.credited.patient_payable }))
    .filter((entry) => entry.left > 0);
  const base = open.reduce((sum, entry) => sum + entry.left, 0);
  const whole = wholeBillDiscount(lines);
  const amount =
    discount.kind === "percent"
      ? Math.min(base, Math.max(0, manualAmount(discount, whole.gross) - whole.given))
      : manualAmount(discount, base);
  if (!amount && discount.kind === "percent" && whole.given > 0) {
    throw httpError(
      409,
      `${label} already has ₹${rupees(whole.given)} off its ₹${rupees(whole.gross)}, which is ${discount.value}% or more — nothing more to give`,
      { gross: whole.gross, given: whole.given },
    );
  }
  if (!amount) {
    throw httpError(
      409,
      !named && (lineId || packageItemId)
        ? "Nothing is left to discount on that line"
        : `Nothing is left to discount on ${label}`,
    );
  }
  const shares = allocate(
    amount,
    open.map((_, index) => index),
    open.map((entry) => entry.left),
  );
  return {
    whole,
    lines: shares.map(({ index, share }) => ({
      line: open[index].line,
      quantity: 0,
      frees: false,
      piece: ONLY_PAYABLE(share),
    })),
    amount,
  };
}

function planDiscount(loaded, { items }) {
  const planned = items.map((item) => planDiscountItem(loaded, item, items.length > 1));
  const lines = planned.flatMap((entry) => entry.lines);
  const seen = new Set();
  for (const { line } of lines) {
    if (seen.has(line.id)) {
      throw httpError(400, `${line.name} is in this discount twice — keep it once`, {
        line_id: line.id,
      });
    }
    seen.add(line.id);
  }
  const amount = planned.reduce((sum, entry) => sum + entry.amount, 0);
  return {
    whole: {
      gross: planned.reduce((sum, entry) => sum + entry.whole.gross, 0),
      given: planned.reduce((sum, entry) => sum + entry.whole.given, 0),
    },
    items: planned.map((entry, index) => ({
      ...items[index].discount,
      line_id: items[index].lineId,
      package_item_id: items[index].packageItemId,
      amount: entry.amount,
    })),
    discount:
      items.length === 1 ? items[0].discount : { kind: "flat", value: Number(rupees(amount)) },
    lines,
    credits_everything: false,
    totals: {
      actual: amount,
      discount: 0,
      tax: 0,
      payable: amount,
      claim: 0,
      adjustment: 0,
      round_off: 0,
    },
  };
}

async function discountOutcome(db, billId, amount) {
  const money = await moneyOn(db, billId);
  const owedAfter = Math.max(0, money.payable - money.credited - amount);
  const back = Math.min(amount, Math.max(0, money.held - owedAfter));
  return { amount, pay_back: back, off_balance: amount - back };
}

export async function previewFinalDiscount(billId, input, db = pool) {
  const wanted = cleanFinalDiscount(input);
  const loaded = await loadCredit(db, billId, { lock: false });
  const plan = planDiscount(loaded, wanted);
  return {
    bill_id: loaded.bill.id,
    bill_no: loaded.bill.bill_no,
    lines: plan.lines.map((entry) => ({
      line_id: entry.line.id,
      bill_name: entry.line.name,
      amount: entry.piece.patient_payable,
    })),
    gross: plan.whole.gross,
    already_given: plan.whole.given,
    items: plan.items,
    ...(await discountOutcome(db, loaded.bill.id, plan.totals.payable)),
  };
}

export async function discountFinalBill(billId, input, ctx, db = pool) {
  const wanted = cleanFinalDiscount(input);
  return inTransaction(async (client) => {
    const loaded = await loadCredit(client, billId, { lock: true });
    const plan = planDiscount(loaded, wanted);
    const outcome = await discountOutcome(client, loaded.bill.id, plan.totals.payable);
    const bill = loaded.bill;
    const day = indiaToday();
    const number = await creditNoteNumber(client, bill, day);
    const inserted = await insertNote(client, bill, plan, number, day, ctx);
    const { rows: marked } = await markDiscountNote(
      client,
      `UPDATE bills SET credit_kind = 'discount', manual_discount_kind = $2,
          manual_discount_value = $3, manual_discount_reason = $4, manual_discount_by = $5,
          manual_discount_at = NOW(), payback_mode = $6
        WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
      [
        inserted.id,
        plan.discount.kind,
        plan.discount.value,
        wanted.reason,
        ctx?.actorId ?? null,
        wanted.payback === AS_PAID ? null : wanted.payback,
      ],
    );
    const note = marked[0];
    const noteLines = [];
    for (const [index, entry] of plan.lines.entries()) {
      noteLines.push(await insertNoteLine(client, note, index, entry, ctx));
    }
    const { rows: updated } = await client.query(
      `UPDATE bills SET version = version + 1, updated_at = NOW(), updated_by = $2
        WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
      [bill.id, ctx?.actorId ?? null],
    );
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: note.id,
      action: "create",
      after: {
        ...note,
        lines: noteLines,
        discount: {
          ...plan.discount,
          reason: wanted.reason,
          line_id: wanted.items.length === 1 ? wanted.items[0].lineId : null,
          package_item_id: wanted.items.length === 1 ? wanted.items[0].packageItemId : null,
          items: plan.items,
        },
        role: ctx?.role ?? null,
      },
      ...auditFields(ctx),
    });
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "update",
      before: bill,
      after: {
        ...updated[0],
        credit_note_id: note.id,
        credit_note_no: note.bill_no,
        discount_after_final: outcome,
      },
      ...auditFields(ctx),
    });
    const kept = await restoreDepositLegs(client, note.id, ctx);
    const paidNow = PAYBACK_NOW_MODES.includes(wanted.payback)
      ? await payBackNow(client, note.id, wanted, ctx)
      : 0;
    return {
      credit_note_id: note.id,
      credit_note_no: note.bill_no,
      ...outcome,
      payback: wanted.payback,
      kept_as_deposit: kept,
      paid_now: paidNow,
      paid_in_cash: wanted.payback === "cash" ? paidNow : 0,
    };
  }, db);
}

const PAYBACK_MODE_CHECK = "bills_payback_mode_check";

async function markDiscountNote(client, sql, values) {
  try {
    return await client.query(sql, values);
  } catch (error) {
    if (error.code !== "23514" || error.constraint !== PAYBACK_MODE_CHECK) throw error;
    throw httpError(
      409,
      "Refunding a discount by UPI needs a database update first. Ask an administrator to run its migration, or choose another way.",
    );
  }
}

async function payBackNow(client, noteId, { payback: mode, reference }, ctx) {
  const { rows } = await client.query(
    `SELECT version, patient_payable, paid_amount, original_bill_id FROM bills WHERE id = $1`,
    [noteId],
  );
  const due = noteDue(rows[0], await moneyOn(client, rows[0].original_bill_id));
  if (!due) return 0;
  await payOut(
    noteId,
    { version: rows[0].version, payments: [{ mode, amount: rupees(due), reference }] },
    ctx,
    client,
  );
  return due;
}

export async function chargeKeptCreditIn(client, { billId, credits }, ctx) {
  const loaded = await loadCredit(client, billId, { lock: true });
  const { bill, lines } = loaded;
  if (bill.status !== "final") throw httpError(409, `${billLabel(bill)} is not final yet`);
  const entries = credits
    .filter((credit) => credit.amount > 0)
    .map((credit) => {
      const line = lines.find((entry) => entry.id === credit.lineId);
      if (!line) {
        throw httpError(409, `That line isn't on ${billLabel(bill)}`, { line_id: credit.lineId });
      }
      const left = line.original.patient_payable - line.credited.patient_payable;
      if (credit.amount > left) {
        throw httpError(409, `Only ₹${rupees(left)} is left to refund on ${line.name}`);
      }
      return { line, quantity: 0, frees: false, piece: ONLY_PAYABLE(credit.amount) };
    });
  if (!entries.length) return null;
  const amount = entries.reduce((sum, entry) => sum + entry.piece.patient_payable, 0);
  const plan = {
    lines: entries,
    credits_everything: false,
    totals: {
      actual: amount,
      discount: 0,
      tax: 0,
      payable: amount,
      claim: 0,
      adjustment: 0,
      round_off: 0,
    },
  };
  const day = indiaToday();
  const number = await creditNoteNumber(client, bill, day);
  const inserted = await insertNote(client, bill, plan, number, day, ctx);
  const { rows: marked } = await client.query(
    `UPDATE bills SET credit_kind = 'cancel_charge' WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
    [inserted.id],
  );
  const note = marked[0];
  const noteLines = [];
  for (const [index, entry] of plan.lines.entries()) {
    noteLines.push(await insertNoteLine(client, note, index, entry, ctx));
  }
  const { rows: updated } = await client.query(
    `UPDATE bills SET version = version + 1, updated_at = NOW(), updated_by = $2
      WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
    [bill.id, ctx?.actorId ?? null],
  );
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: note.id,
    action: "create",
    after: { ...note, lines: noteLines, role: ctx?.role ?? null },
    ...auditFields(ctx),
  });
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: bill.id,
    action: "update",
    before: bill,
    after: { ...updated[0], credit_note_id: note.id, credit_note_no: note.bill_no },
    ...auditFields(ctx),
  });
  return { credit_note_id: note.id, credit_note_no: note.bill_no, amount };
}
