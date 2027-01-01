import { billPatientAgeSql, patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { BILL_CONSULTANT_SQL, billConsultantOf, HOSPITAL_ADMIN_ID_SQL } from "./billConsultant.js";
import { paise } from "../../../shared/labPayment.js";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import { decryptAadhaarFull, encryptAadhaar } from "../../utils/aadhaarCrypt.js";
import { writeAudit, writeAuditMany } from "./audit.js";
import { nextNumber, seriesFor } from "./billNumber.js";
import { numberBillReceipts } from "./receiptNumber.js";
import { addsConsultation, getSettings } from "./billingSettings.js";
import {
  announceUsed,
  confirmRepeatAtCounter,
  liveLineFor,
  repeatApprovalFor,
  useRepeatApproval,
} from "./billingRequests.js";
import { normalizeGender, resolveCategoryFor } from "./categoryResolver.js";
import { testsAfterConsult } from "./afterConsult.js";
import { teamNotesOnBill } from "../giniflow/orderNotes.js";
import { addBilledConsult, showToPaidDoctors } from "./billedConsult.js";
import { cghsSubForReferral, startingCghsSub } from "../../../shared/cghsSubCategory.js";
import { HOME_COLLECTION_CODE } from "../../../shared/billingVocab.js";
import { columnReady } from "../slots/readiness.js";
import {
  lockVisit,
  lockVisitOfBill,
  rememberVisitBillsLocked,
  visitBillsAreLocked,
  visitIsHeld,
} from "../giniflow/visitGate.js";
import { checkCode } from "./discountRules.js";
import { issuedGstReady } from "./issuedGst.js";
import { assertBillLineBalances } from "./lineInvariant.js";
import {
  moneyOn,
  orderShares,
  orderStatesOn,
  refuseReceptionMoney,
  releaseTestOrders,
  clearInHealthray,
  PAYMENTS_AT_ONCE,
  settleTestOrders,
  tickBillingStep,
  syncLabSteps,
  takePayments,
} from "./payments.js";
import { allocate, priceBill, sharedReads } from "./priceBill.js";
import { priceChangeText, priceChanges, takenAboveText } from "./priceDrift.js";
import { followUpWindowItem, takesPatientPrice, visitConsultationType } from "./serviceItems.js";
import { refuseRemoved, removedDoctor } from "./removedDoctors.js";
import { afterCommit, httpError, inTransaction, isClient } from "./transaction.js";
import { cleanPaidMode } from "./paymentMode.js";
import { assertPayLaterRoom } from "./payLaterCredit.js";
import {
  auditFields,
  cleanMoney,
  hasField,
  INT_MAX,
  lockRow,
  MONEY_MAX,
  readNumber,
  wholeNumber,
} from "./common.js";
import { markDraftSaved } from "./draftSaves.js";
import { assertNotEditing } from "./editLock.js";
import { assertCardUsable, membershipPricing, syncMemberships } from "./membershipCards.js";
import { carrySchemeToUpcoming } from "../patientSchemes.js";
import { billCredits } from "./creditNotes.js";
import {
  lockVisitOrders,
  orderToLink,
  liveOrderTestsOfLine,
  priceOrdersFromBill,
  SETTLED_AT_RECEPTION,
} from "./orderLinks.js";
import {
  PAID_AT_RECEPTION,
  receptionHolder,
  receptionHolds,
  receptionRefusal,
} from "./receptionOrders.js";
import { BILL_DISCOUNT_NAME, cleanManualDiscount, manualOf } from "./manualDiscounts.js";
import { doctorLabel } from "../../../shared/labOnly.js";

export const BILL_COLUMNS = `id, bill_no, series, fy, bill_type, original_bill_id, patient_id, visit_id,
  appointment_id,
  bill_date::text AS bill_date, status, scheme_code, scheme_label, payer_name,
  scheme_ref_enc, referral_no_enc, referral_doc_id, ${billPatientAgeSql("bills")} AS patient_age, pay_later,
  actual_amount, discount_amount, tax_amount, patient_payable, claim_amount,
  adjustment_amount, round_off, paid_amount, claim_status, version,
  finalised_by, finalised_at, cancelled_by, cancelled_at, cancel_reason, created_at, saved_at,
  manual_discount_kind, manual_discount_value, manual_discount_reason,
  manual_discount_by, manual_discount_at, consultant_id, replaced_by_bill_id,
  edit_started_at, edit_started_by, revision_no, revised_at, membership_card_id`;

const SPEC = { table: "bills", noun: "bill", columns: BILL_COLUMNS };

const LINE_COLUMNS = `id, bill_id, visit_id, line_no, service_item_id, source, lab_order_id,
  doctor_id, is_live, repeat_request_id, credited_line_id, group_code, subgroup_code, item_code, bill_code,
  bill_name, quantity, base_rate, rate, listed_actual, actual_amount, listed_discount, discount,
  payable_discount, bill_discount, tax_code, sac_hsn, tax_rate_pct, taxable, cgst, sgst,
  payment_rule_id, payment_rule, patient_payable, claim_amount, adjustment_amount,
  agreed_rate, agreed_by, agreed_at, created_by, manual_discount_kind, manual_discount_value, manual_discount_reason,
  manual_discount_by, manual_discount_at, package_item_id, membership_benefit`;

export const LINE_SOURCES = ["visit", "lab_order", "added", "lab_case", "ordered"];

export const TEXT_MAX = 1000;
export const NUMBER_TEXT_MAX = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rupees = (amount) => (amount / 100).toFixed(2);

const ZERO_TOTALS = {
  actual: 0,
  discount: 0,
  tax: 0,
  payable: 0,
  claim: 0,
  adjustment: 0,
  round_off: 0,
};

function cleanUuid(value, label) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(text)) throw httpError(400, `Choose a valid ${label}`);
  return text.toLowerCase();
}

function cleanItemId(value) {
  const id = readNumber(value, "Choose a valid item");
  if (id === undefined || !Number.isInteger(id) || id <= 0 || id > INT_MAX) {
    throw httpError(400, "Choose a valid item");
  }
  return id;
}

export function cleanReason(value, message) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw httpError(400, message);
  if (text.length > TEXT_MAX)
    throw httpError(400, `${message} — keep it under ${TEXT_MAX} letters`);
  return text;
}

function optionalReason(value, message) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? cleanReason(text, message) : null;
}

function cleanCodeText(value) {
  const code = typeof value === "string" ? value.trim() : "";
  if (!code || /\s/.test(code)) throw httpError(400, "Enter a discount code");
  return code;
}

function cleanCategoryCode(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw httpError(400, "Category must be a category code");
  return value.trim().toLowerCase() || null;
}

function cleanNumberText(value, label) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") {
    throw httpError(400, `${label} must be text`);
  }
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > NUMBER_TEXT_MAX) throw httpError(400, `${label} is too long`);
  return text;
}

function sealNumber(value, label) {
  return encryptAadhaar(cleanNumberText(value, label));
}

const sameCode = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export const maskTail = (stored) => {
  const full = decryptAadhaarFull(stored);
  if (!full) return null;
  const text = String(full).replace(/[^0-9A-Za-z]+/g, "");
  return text.length <= 4 ? text : `XXXX${text.slice(-4)}`;
};

export const billLabel = (bill) =>
  bill?.bill_no ? `bill ${bill.bill_no}` : "this visit's draft bill";

function shapeLine(row) {
  return {
    id: row.id,
    bill_id: row.bill_id,
    line_no: row.line_no,
    service_item_id: row.service_item_id,
    source: row.source,
    lab_order_id: row.lab_order_id,
    doctor_id: row.doctor_id,
    is_live: row.is_live,
    repeat_request_id: row.repeat_request_id,
    credited_line_id: row.credited_line_id,
    membership_benefit: row.membership_benefit ?? null,
    group_code: row.group_code,
    group_name: row.group_name ?? null,
    item_kind: row.item_kind ?? null,
    subgroup_code: row.subgroup_code,
    item_code: row.item_code,
    bill_code: row.bill_code,
    bill_name: row.bill_name,
    quantity: Number(row.quantity),
    allow_quantity: row.allow_quantity ?? false,
    max_quantity: row.max_quantity === null ? null : Number(row.max_quantity),
    rate: paise(row.rate),
    actual: paise(row.actual_amount),
    discount: paise(row.discount),
    taxable: paise(row.taxable),
    cgst: paise(row.cgst),
    sgst: paise(row.sgst),
    tax: paise(row.cgst) + paise(row.sgst),
    payment_rule_id: row.payment_rule_id,
    payment_rule: row.payment_rule,
    patient_payable: paise(row.patient_payable),
    claim: paise(row.claim_amount),
    adjustment: paise(row.adjustment_amount),
    order_state: row.order_state ?? null,
    after_consult: row.after_consult ?? null,
    team_note: row.team_note ?? null,
    removed_doctor: row.removed_doctor ?? null,
    price_per_patient: row.price_per_patient ?? false,
    is_outsourced: row.is_outsourced ?? false,
    no_charge: row.no_charge ?? false,
    agreed_rate:
      row.agreed_rate === null || row.agreed_rate === undefined ? null : paise(row.agreed_rate),
    agreed_by: row.agreed_by ?? null,
    agreed_by_name: row.agreed_by_name ?? null,
    agreed_at: row.agreed_at ?? null,
    added_by: row.created_by ?? null,
    added_by_name: row.created_by_name ?? null,
    manual_discount: shapeManual(row, row.manual_discount_by_name),
    package_item_id: row.package_item_id ?? null,
    package_name: row.package_name ?? null,
  };
}

function shapeManual(row, byName = null) {
  if (!row.manual_discount_kind) return null;
  return {
    kind: row.manual_discount_kind,
    value: Number(row.manual_discount_value),
    reason: row.manual_discount_reason ?? null,
    by: row.manual_discount_by ?? null,
    by_name: byName,
    at: row.manual_discount_at ?? null,
  };
}

function shapeBill(row, lines = [], extra = {}) {
  return {
    id: row.id,
    bill_no: row.bill_no,
    series: row.series,
    fy: row.fy,
    bill_type: row.bill_type,
    original_bill_id: row.original_bill_id,
    status: row.status,
    patient_id: row.patient_id,
    visit_id: row.visit_id,
    appointment_id: row.appointment_id,
    bill_date: row.bill_date,
    category: row.scheme_code,
    category_label: row.scheme_label,
    payer_name: row.payer_name,
    scheme_ref: maskTail(row.scheme_ref_enc),
    referral_no: maskTail(row.referral_no_enc),
    referral_doc_id: row.referral_doc_id,
    patient_age: row.patient_age,
    pay_later: row.pay_later,
    claim_status: row.claim_status,
    version: row.version,
    saved: row.saved_at != null,
    saved_at: row.saved_at,
    totals: {
      actual: paise(row.actual_amount),
      discount: paise(row.discount_amount),
      tax: paise(row.tax_amount),
      payable: paise(row.patient_payable),
      claim: paise(row.claim_amount),
      adjustment: paise(row.adjustment_amount),
      round_off: paise(row.round_off),
      paid: paise(row.paid_amount),
    },
    finalised_at: row.finalised_at,
    cancelled_at: row.cancelled_at,
    cancel_reason: row.cancel_reason,
    replaced_by_bill_id: row.replaced_by_bill_id ?? null,
    revision_no: row.revision_no ?? 0,
    membership_card_id: row.membership_card_id ?? null,
    revised_at: row.revised_at ?? null,
    editing: isEditing(row)
      ? { started_at: row.edit_started_at, started_by: row.edit_started_by }
      : null,
    editable: row.status === "draft" || isEditing(row),
    lines: lines.map(shapeLine),
    manual_discount: shapeManual(row),
    ...extra,
  };
}

const VISIT_FACTS_SQL = `
  SELECT v.id, v.patient_id, v.visit_date::text AS visit_date, v.appointment_id,
         v.assigned_doctor_id, a.visit_type, a.doctor_id AS appointment_doctor_id
    FROM giniflow_visits v
    LEFT JOIN appointments a ON a.id = v.appointment_id
   WHERE v.id = $1`;

async function visitFacts(client, visitId, { locked = false } = {}) {
  const { rows } = await client.query(
    locked && !visitIsHeld(client, visitId)
      ? `${VISIT_FACTS_SQL} FOR NO KEY UPDATE OF v`
      : VISIT_FACTS_SQL,
    [visitId],
  );
  if (!rows.length) throw httpError(404, "That visit no longer exists");
  return rows[0];
}

const RESOLUTION_PATIENT_SQL = `
  SELECT id, dob::text AS dob, age, sex, scheme_code, scheme_ref FROM patients WHERE id = $1`;

const RESOLUTION_PAIR_SQL = `
  SELECT (SELECT to_jsonb(p) FROM (${RESOLUTION_PATIENT_SQL}) p) AS patient,
         (SELECT to_jsonb(a)
            FROM (SELECT id, patient_id, patient_category, visit_type
                    FROM appointments WHERE id = $2) a) AS appointment`;

async function resolutionPair(client, patientId, appointmentId) {
  if (!appointmentId) {
    const { rows } = await client.query(RESOLUTION_PATIENT_SQL, [patientId]);
    return { patient: rows[0] ?? null, appointment: null };
  }
  const { rows } = await client.query(RESOLUTION_PAIR_SQL, [patientId, appointmentId]);
  return rows[0];
}

async function resolutionFor(client, { patientId, appointmentId, date }) {
  const pair = await resolutionPair(client, patientId, appointmentId);
  return resolveCategoryFor({ ...pair, date }, client);
}

function chosenCategory(resolution) {
  if (!resolution.category || resolution.needs_sub_category) {
    return { code: null, label: null, payer: null };
  }
  return {
    code: resolution.category.code,
    label: resolution.category.display_label,
    payer: resolution.category.payer_name ?? resolution.parent?.payer_name ?? null,
  };
}

async function startingCategory(client, resolution) {
  const sub = startingCghsSub(resolution.category?.code, resolution.age);
  if (!sub) return chosenCategory(resolution);
  try {
    await assertBillable(client, sub);
  } catch {
    return chosenCategory(resolution);
  }
  const rules = await categoryRules(client, sub);
  return { code: rules.code, label: rules.display_label, payer: rules.payer_name };
}

export async function categoryRules(client, code) {
  if (!code) {
    return {
      code: null,
      display_label: null,
      requires_referral: false,
      requires_referral_doc: false,
      allow_pay_later: null,
      payer_name: null,
    };
  }
  const { rows } = await client.query(
    `SELECT s.code,
            CASE WHEN p.code IS NULL THEN s.label ELSE p.label || ' › ' || s.label END
              AS display_label,
            s.requires_referral OR COALESCE(p.requires_referral, FALSE) AS requires_referral,
            s.requires_referral_doc OR COALESCE(p.requires_referral_doc, FALSE)
              AS requires_referral_doc,
            COALESCE(s.allow_pay_later, p.allow_pay_later) AS allow_pay_later,
            COALESCE(NULLIF(btrim(s.payer_name), ''), NULLIF(btrim(p.payer_name), '')) AS payer_name
       FROM patient_schemes s LEFT JOIN patient_schemes p ON p.code = s.parent_code
      WHERE s.code = $1`,
    [code],
  );
  if (!rows.length) throw httpError(404, "That category doesn't exist");
  return rows[0];
}

export async function liveLines(client, billId, { all = false } = {}) {
  const { rows } = await client.query(
    `SELECT ${LINE_COLUMNS.split(/,\s*/)
      .map((column) => `l.${column}`)
      .join(", ")},
            COALESCE(i.allow_quantity, FALSE) AS allow_quantity, i.max_quantity,
            COALESCE(i.price_per_patient, FALSE) AS price_per_patient,
            COALESCE(i.is_outsourced, FALSE) AS is_outsourced,
            COALESCE(i.no_charge, FALSE) AS no_charge,
            CASE WHEN i.kind = 'consultation' AND rd.is_active IS FALSE
                 THEN json_build_object('id', rd.id, 'name', rd.name) END AS removed_doctor,
            setter.name AS agreed_by_name, adder.name AS created_by_name,
            discounter.name AS manual_discount_by_name,
            sg.name AS group_name, i.kind AS item_kind, pk.name AS package_name
       FROM bill_lines l LEFT JOIN service_items i ON i.id = l.service_item_id
       LEFT JOIN service_items pk ON pk.id = l.package_item_id
       LEFT JOIN service_subgroups ssg ON ssg.id = i.subgroup_id
       LEFT JOIN service_groups sg ON sg.id = ssg.group_id
       LEFT JOIN doctors rd ON rd.id = COALESCE(i.doctor_id, l.doctor_id)
       LEFT JOIN doctors setter ON setter.id = l.agreed_by
       LEFT JOIN doctors adder ON adder.id = l.created_by
       LEFT JOIN doctors discounter ON discounter.id = l.manual_discount_by
      WHERE l.bill_id = $1 AND (l.is_live OR $2)
      ORDER BY l.line_no, l.created_at, l.id`,
    [billId, all],
  );
  return rows;
}

const lineDetails = (client, billId) =>
  Promise.all([
    orderStatesOn(client, billId),
    testsAfterConsult(client, billId),
    teamNotesOnBill(client, billId),
  ]);

async function linesWithDetails(client, billId, options) {
  if (!isClient(client)) {
    const [lines, details] = await Promise.all([
      liveLines(client, billId, options),
      lineDetails(client, billId),
    ]);
    return [lines, ...details];
  }
  const lines = await liveLines(client, billId, options);
  if (!lines.length) return [lines, new Map(), new Map(), new Map()];
  return [lines, ...(await lineDetails(client, billId))];
}

async function shownLines(client, billId, options) {
  const [lines, states, later, notes] = await linesWithDetails(client, billId, options);
  return lines.map((line) => ({
    ...line,
    order_state: states.get(line.id) ?? null,
    after_consult: later.get(line.id) ?? null,
    team_note: notes.get(line.id) ?? null,
  }));
}

export async function billCodes(client, billId) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (lower(d.code)) d.code
       FROM bill_line_discounts d JOIN bill_lines l ON l.id = d.bill_line_id
      WHERE l.bill_id = $1 AND l.is_live AND d.code IS NOT NULL
      ORDER BY lower(d.code)`,
    [billId],
  );
  return rows.map((row) => row.code);
}

const LINE_VALUES = (line, lineNo) => ({
  line_no: lineNo,
  doctor_id: line.doctor_id,
  group_code: line.group_code,
  subgroup_code: line.subgroup_code,
  item_code: line.item_code,
  bill_code: line.bill_code,
  bill_name: line.bill_name,
  quantity: line.quantity,
  base_rate: rupees(line.base_price),
  rate: rupees(line.rate),
  listed_actual: rupees(line.listed_actual),
  actual_amount: rupees(line.actual),
  listed_discount: rupees(line.listed_discount),
  discount: rupees(line.discount),
  payable_discount: rupees(line.payable_discount),
  bill_discount: rupees(line.bill_discount),
  tax_code: line.tax_code,
  sac_hsn: line.sac_hsn,
  tax_rate_pct: line.tax_code === null ? null : line.tax_rate,
  taxable: rupees(line.taxable),
  cgst: rupees(line.cgst),
  sgst: rupees(line.sgst),
  payment_rule_id: line.payment_rule_id,
  payment_rule: line.payment_rule_text,
  patient_payable: rupees(line.patient_payable),
  claim_amount: rupees(line.claim),
  adjustment_amount: rupees(line.adjustment),
  package_item_id: line.package_item_id ?? null,
  membership_benefit: line.membership_benefit ?? null,
});

async function saveLines(client, saved, ctx, billManualBy = null) {
  if (!saved.length) return;
  const actor = ctx?.actorId ?? null;
  const appliedBy = (step, manualBy) =>
    step.method !== "manual"
      ? actor
      : ((step.name === BILL_DISCOUNT_NAME ? billManualBy : manualBy) ?? actor);
  const keys = Object.keys(LINE_VALUES(saved[0].line, 1));
  const records = saved.map(({ id, lineNo, line }) => ({ id, ...LINE_VALUES(line, lineNo) }));
  await client.query(
    `UPDATE bill_lines l SET ${keys.map((key) => `${key} = r.${key}`).join(", ")},
        updated_at = NOW(), updated_by = $2
       FROM jsonb_populate_recordset(NULL::bill_lines, $1::jsonb) r
      WHERE l.id = r.id`,
    [JSON.stringify(records), actor],
  );
  await client.query(`DELETE FROM bill_line_discounts WHERE bill_line_id = ANY($1::uuid[])`, [
    saved.map(({ id }) => id),
  ]);
  const steps = saved.flatMap(({ id, line, manualBy }) =>
    [...line.discounts, ...line.bill_discounts.map((step) => ({ ...step, taken_from: "bill" }))]
      .filter((step) => step.amount)
      .map((step) => ({
        bill_line_id: id,
        rule_id: step.rule_id,
        code: step.code ?? null,
        method: step.method,
        taken_from: step.taken_from,
        amount: rupees(step.amount),
        applied_by: appliedBy(step, manualBy),
      })),
  );
  if (!steps.length) return;
  await client.query(
    `INSERT INTO bill_line_discounts
       (bill_line_id, rule_id, code, method, taken_from, amount, applied_by, created_by, updated_by)
     SELECT r.bill_line_id, r.rule_id, r.code, r.method, r.taken_from, r.amount, r.applied_by, $2, $2
       FROM jsonb_populate_recordset(NULL::bill_line_discounts, $1::jsonb) WITH ORDINALITY r
      ORDER BY r.ordinality`,
    [JSON.stringify(steps), actor],
  );
}

export const TAKEN_ABOVE_BILL = "taken_above_bill";

export async function takenOn(client, billId) {
  const { rows } = await client.query(
    `SELECT GREATEST(b.paid_amount, COALESCE(SUM(p.amount), 0)) AS taken
       FROM bills b LEFT JOIN payments p ON p.bill_id = b.id
      WHERE b.id = $1 GROUP BY b.paid_amount`,
    [billId],
  );
  return paise(rows[0].taken);
}

async function saveTotals(client, bill, totals, ctx) {
  const taken = await takenOn(client, bill.id);
  if (totals.payable < taken && isEditing(bill)) {
    throw httpError(
      409,
      `₹${rupees(taken)} has already been collected on ${billLabel(bill)}, so its own total can't go below that (this change makes it ₹${rupees(totals.payable)}). Give the difference back as a credit note instead`,
      {
        code: TAKEN_ABOVE_BILL,
        bill_id: bill.id,
        collected: taken,
        wanted_payable: totals.payable,
      },
    );
  }
  if (bill.claim_status === "cleared" && totals.claim === 0) {
    throw httpError(
      409,
      `The payer has already paid the claim on ${billLabel(bill)}, so it must keep at least one claimed line`,
    );
  }
  if (totals.payable < taken) {
    throw httpError(
      409,
      `₹${rupees(taken)} has already been taken on ${billLabel(bill)}, which is more than the ₹${rupees(totals.payable)} it now comes to, and refunds are not available yet`,
      { code: TAKEN_ABOVE_BILL, bill_id: bill.id },
    );
  }
  const { rows } = await client.query(
    `UPDATE bills
        SET actual_amount = $2, discount_amount = $3, tax_amount = $4, patient_payable = $5,
            claim_amount = $6, adjustment_amount = $7, round_off = $8,
            claim_status = CASE
              WHEN status <> 'final' OR claim_status = 'cleared' THEN claim_status
              WHEN $6::numeric > 0 THEN 'pending'
              ELSE 'none' END,
            version = version + 1, updated_at = NOW(), updated_by = $9
      WHERE id = $1
      RETURNING ${BILL_COLUMNS}`,
    [
      bill.id,
      rupees(totals.actual),
      rupees(totals.discount),
      rupees(totals.tax),
      rupees(totals.payable),
      rupees(totals.claim),
      rupees(totals.adjustment),
      rupees(totals.round_off),
      ctx?.actorId ?? null,
    ],
  );
  return rows[0];
}

const homeRemovalReady = columnReady("bills", "home_code_removed_at");

async function markHomeCode(client, billId, removedBy) {
  if (!(await homeRemovalReady())) {
    throw httpError(
      409,
      "Removing the home-collection discount needs a database update first. Ask an administrator to run its migration.",
    );
  }
  await client.query(
    `UPDATE bills SET home_code_removed_at = CASE WHEN $2 THEN NOW() END,
            home_code_removed_by = CASE WHEN $2 THEN $3::int END
      WHERE id = $1`,
    [billId, removedBy !== undefined, removedBy ?? null],
  );
}

async function homeCodeRemoved(db, billId) {
  if (!billId) return false;
  const { rows } = await db.query(
    `SELECT to_jsonb(b)->>'home_code_removed_at' AS removed_at FROM bills b WHERE b.id = $1`,
    [billId],
  );
  return !!rows[0]?.removed_at;
}

async function homeCodeNewToEdit(db, bill) {
  if (!isEditing(bill)) return false;
  const { rows } = await db.query(
    `SELECT NOT EXISTS (
              SELECT 1 FROM bills b, jsonb_array_elements(b.edit_snapshot->'discounts') d
               WHERE b.id = $1 AND lower(d->>'code') = lower($2)
            ) AS missing`,
    [bill.id, HOME_COLLECTION_CODE],
  );
  return rows[0].missing;
}

const homeCodeOff = async (db, bill) =>
  (await homeCodeRemoved(db, bill.id)) || (await homeCodeNewToEdit(db, bill));

const fixedFor = (line, frozen, membership) => {
  const benefit = membership?.cover.get(line.id);
  if (benefit) return { fixedRate: 0, fixedSource: "membership", membershipBenefit: benefit };
  if (frozen?.has(line.id)) return { fixedRate: frozen.get(line.id), fixedSource: "frozen" };
  return {};
};

const pricingInput = (
  bill,
  lines,
  codes,
  ctx,
  { removed = false, frozen = null, membership = null } = {},
) => ({
  patientId: bill.patient_id,
  ...(bill.visit_id ? { visitId: bill.visit_id, homeCodeRemoved: removed } : {}),
  ...(bill.appointment_id ? { appointmentId: bill.appointment_id } : {}),
  category: bill.scheme_code,
  date: bill.bill_date,
  role: ctx?.role,
  codes,
  lines: lines.map((line) => ({
    item: line.service_item_id,
    quantity: Number(line.quantity),
    doctorId: line.doctor_id,
    kept: true,
    agreedRate: line.agreed_rate,
    manualDiscount: manualOf(line),
    ...fixedFor(line, frozen, membership),
  })),
  manualDiscount: manualOf(bill),
  membership: membership?.context ?? null,
});

async function frozenRates(client, bill) {
  if (!isEditing(bill)) return null;
  const { rows } = await client.query(
    `SELECT line->>'id' AS id, (line->>'rate')::numeric AS rate
       FROM bills b, jsonb_array_elements(b.edit_snapshot->'lines') line
      WHERE b.id = $1 AND b.edit_snapshot->'bill'->>'scheme_code' IS NOT DISTINCT FROM $2`,
    [bill.id, bill.scheme_code],
  );
  return new Map(rows.map((row) => [row.id, paise(row.rate)]));
}

const roundToRupee = (amount) => Math.floor((amount + 50) / 100) * 100;

async function creditedLineTotals(client, bill) {
  if (!isEditing(bill)) return null;
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(actual_amount), 0) AS actual, COALESCE(SUM(discount), 0) AS discount,
            COALESCE(SUM(cgst + sgst), 0) AS tax, COALESCE(SUM(patient_payable), 0) AS payable,
            COALESCE(SUM(claim_amount), 0) AS claim,
            COALESCE(SUM(adjustment_amount), 0) AS adjustment
       FROM bill_lines WHERE bill_id = $1 AND NOT is_live`,
    [bill.id],
  );
  return Object.fromEntries(Object.entries(rows[0]).map(([key, value]) => [key, paise(value)]));
}

function withCreditedLines(totals, credited) {
  if (!credited) return totals;
  const linePayable = (totals.patient_payable ?? 0) + credited.payable;
  const payable = roundToRupee(linePayable);
  return {
    ...totals,
    actual: totals.actual + credited.actual,
    discount: totals.discount + credited.discount,
    tax: totals.tax + credited.tax,
    patient_payable: linePayable,
    claim: totals.claim + credited.claim,
    adjustment: totals.adjustment + credited.adjustment,
    round_off: payable - linePayable,
    payable,
  };
}

export async function reprice(client, bill, codes, ctx) {
  const lines = await liveLines(client, bill.id);
  const credited = await creditedLineTotals(client, bill);
  if (!lines.length) {
    const totals = withCreditedLines({ ...ZERO_TOTALS, patient_payable: 0 }, credited);
    return { priced: null, lines: [], bill: await saveTotals(client, bill, totals, ctx) };
  }
  const removed = await homeCodeOff(client, bill);
  const frozen = await frozenRates(client, bill);
  const membership = await membershipPricing(client, bill, lines);
  const priced = await priceBill(
    pricingInput(bill, lines, codes, ctx, { removed, frozen, membership }),
    client,
  );
  priced.lines.forEach(assertBillLineBalances);
  const { rows: highest } = await client.query(
    `SELECT COALESCE(MAX(line_no), 0) AS top FROM bill_lines WHERE bill_id = $1`,
    [bill.id],
  );
  await client.query(`UPDATE bill_lines SET line_no = line_no + $2 WHERE bill_id = $1`, [
    bill.id,
    Number(highest[0].top),
  ]);
  await saveLines(
    client,
    priced.lines.map((line, index) => ({
      id: lines[index].id,
      lineNo: index + 1,
      line,
      manualBy: lines[index].manual_discount_by ?? null,
    })),
    ctx,
    bill.manual_discount_by ?? null,
  );
  const auto = priced.applied_codes.find((entry) => entry.auto);
  if (auto && !codes.some((code) => sameCode(code, auto.code))) {
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "update",
      before: { codes },
      after: {
        codes: [...codes, auto.code],
        reason: "Home collection discount applied automatically",
      },
      ...auditFields(ctx),
    });
  }
  const saved = await saveTotals(client, bill, withCreditedLines(priced.totals, credited), ctx);
  await priceOrdersFromBill(client, bill.id, ctx);
  return { priced, lines, bill: saved };
}

async function billDiscounts(client, billId) {
  const { rows } = await client.query(
    `SELECT d.code, d.method, COALESCE(r.name, d.code, 'Manual discount') AS name, SUM(d.amount) AS amount
       FROM bill_line_discounts d
       JOIN bill_lines l ON l.id = d.bill_line_id
       LEFT JOIN discount_rules r ON r.id = d.rule_id
      WHERE l.bill_id = $1 AND l.is_live
      GROUP BY d.code, d.method, COALESCE(r.name, d.code, 'Manual discount')
      ORDER BY d.method, COALESCE(r.name, d.code, 'Manual discount')`,
    [billId],
  );
  return rows.map((row) => ({
    code: row.code,
    method: row.method,
    name: row.name,
    amount: paise(row.amount),
  }));
}

const showsEveryLine = (row) => row.status !== "draft";

async function billManualOf(client, row) {
  if (!row.manual_discount_kind) return null;
  const { rows } = await client.query(`SELECT name FROM doctors WHERE id = $1`, [
    row.manual_discount_by,
  ]);
  return shapeManual(row, rows[0]?.name ?? null);
}

async function billPatient(db, patientId) {
  const { rows } = await db.query(
    `SELECT name, file_no AS "fileNo", ${patientAgeSql("patients")} AS age, sex FROM patients WHERE id = $1`,
    [patientId],
  );
  return rows[0] ?? null;
}

async function billHeader(db, row) {
  const { rows } = await db.query(
    `SELECT to_jsonb(b)->>'home_code_removed_at' AS removed_at,
            p.id AS patient_id, p.name, p.file_no AS "fileNo", ${patientAgeSql("p")} AS age, p.sex
       FROM bills b LEFT JOIN patients p ON p.id = $2
      WHERE b.id = $1`,
    [row.id, row.patient_id],
  );
  const { removed_at: removedAt, patient_id: patientId, ...patient } = rows[0] ?? {};
  return { homeRemoved: !!removedAt, patient: patientId ? patient : null };
}

async function linesKnownFirst(client, row, { noLiveLines = false } = {}) {
  if (showsEveryLine(row)) return null;
  if (noLiveLines) return [];
  return isClient(client) ? shownLines(client, row.id, { all: false }) : null;
}

export async function withLines(client, row, extra = {}, { withCodes = false, ...known } = {}) {
  const first = await linesKnownFirst(client, row, known);
  const empty = first?.length === 0;
  const [lines, discounts, codes, manualDiscount, consultant, header] = await Promise.all([
    first ?? shownLines(client, row.id, { all: showsEveryLine(row) }),
    empty ? [] : billDiscounts(client, row.id),
    withCodes && !empty ? billCodes(client, row.id) : [],
    billManualOf(client, row),
    billConsultantOf(client, row.id),
    billHeader(client, row),
  ]);
  return shapeBill(row, lines, {
    discounts,
    ...(withCodes ? { codes } : {}),
    manual_discount: manualDiscount,
    consultant,
    home_code_removed: header.homeRemoved,
    patient: header.patient,
    ...extra,
  });
}

export const isEditing = (bill) => bill.status === "final" && Boolean(bill.edit_started_at);

export function assertEditable(bill) {
  if (isEditing(bill)) return bill;
  if (bill.status === "final") {
    throw httpError(409, `${billLabel(bill)} is already final — choose Edit bill to change it`, {
      code: "bill_final",
    });
  }
  return assertDraft(bill);
}

function assertDraft(bill) {
  if (bill.status === "draft") return bill;
  throw httpError(
    409,
    bill.status === "final"
      ? `${billLabel(bill)} is already final, so it can't be changed`
      : `${billLabel(bill)} was cancelled, so it can't be changed`,
  );
}

export async function lockBill(client, billId, heldVisitId = null) {
  const id = cleanUuid(billId, "bill");
  if (!heldVisitId || !visitIsHeld(client, heldVisitId)) await lockVisitOfBill(client, id);
  return lockRow(client, SPEC, id);
}

export async function lockVisitBills(client, visitId) {
  await lockVisit(client, visitId);
  if (visitBillsAreLocked(client, visitId)) return;
  await client.query(`SELECT id FROM bills WHERE visit_id = $1 ORDER BY id FOR UPDATE`, [visitId]);
  rememberVisitBillsLocked(client, visitId);
}

const shownAfterSave = (client, row) =>
  afterCommit(client, (db) => withLines(db, row, {}, { withCodes: true }));

export async function holdConsultation(client, visitId) {
  await lockVisit(client, visitId);
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    `billing-consultation:${visitId}`,
  ]);
}

const isOpenDraft = (bill) => bill.status === "draft" && bill.bill_type === "invoice";

async function lockedBillsOfVisit(client, visitId) {
  const { rows } = await client.query(
    `SELECT ${BILL_COLUMNS} FROM bills WHERE visit_id = $1 ORDER BY id FOR UPDATE`,
    [visitId],
  );
  rememberVisitBillsLocked(client, visitId);
  return rows;
}

export async function openDraftIn(client, visitId, ctx) {
  return (await draftOfVisit(client, visitId, ctx)).bill;
}

async function draftOfVisit(client, visitId, ctx, known = null) {
  const visit = known ?? (await visitFacts(client, visitId, { locked: true }));
  return { visit, bill: await draftFor(client, visit, ctx) };
}

async function draftFor(client, visit, ctx) {
  const visitId = visit.id;
  const open = (await lockedBillsOfVisit(client, visitId)).find(isOpenDraft);
  if (open) return open;
  const resolution = await resolutionFor(client, {
    patientId: visit.patient_id,
    appointmentId: visit.appointment_id,
    date: visit.visit_date,
  });
  const category = await startingCategory(client, resolution);
  await client.query("SAVEPOINT billing_draft");
  try {
    const { rows } = await client.query(
      `INSERT INTO bills (patient_id, visit_id, appointment_id, bill_date, scheme_code,
                          scheme_label, payer_name, patient_age, created_by, updated_by, saved_at)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $9,
               CASE WHEN $10::boolean THEN NULL ELSE NOW() END)
       RETURNING ${BILL_COLUMNS}`,
      [
        visit.patient_id,
        visit.id,
        visit.appointment_id,
        visit.visit_date,
        category.code,
        category.label,
        category.payer,
        resolution.age,
        ctx?.actorId ?? null,
        Boolean(ctx?.unsavedDraft),
      ],
    );
    await client.query("RELEASE SAVEPOINT billing_draft");
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: rows[0].id,
      action: "create",
      after: rows[0],
      ...auditFields(ctx),
    });
    return rows[0];
  } catch (error) {
    if (error.code !== "23505") throw error;
    await client.query("ROLLBACK TO SAVEPOINT billing_draft");
    const { rows } = await client.query(
      `SELECT ${BILL_COLUMNS} FROM bills
        WHERE visit_id = $1 AND status = 'draft' AND bill_type = 'invoice' FOR UPDATE`,
      [visitId],
    );
    if (!rows.length) throw error;
    return rows[0];
  }
}

export async function priceUnsavedDraft(client, visitId, lines, ctx) {
  const visit = await visitFacts(client, visitId);
  const resolution = await resolutionFor(client, {
    patientId: visit.patient_id,
    appointmentId: visit.appointment_id,
    date: visit.visit_date,
  });
  const category = await startingCategory(client, resolution);
  const bill = {
    patient_id: visit.patient_id,
    visit_id: visitId,
    appointment_id: visit.appointment_id,
    scheme_code: category.code,
    bill_date: visit.visit_date,
  };
  return priceBill(pricingInput(bill, lines, [], ctx), client);
}

export async function repriceBillIn(client, billId, ctx) {
  await lockVisitOfBill(client, billId);
  const { rows } = await client.query(
    `SELECT ${BILL_COLUMNS} FROM bills WHERE id = $1 FOR UPDATE`,
    [billId],
  );
  if (!rows.length) throw httpError(404, "That bill no longer exists");
  return reprice(client, rows[0], await billCodes(client, billId), ctx);
}

const removedDoctorOfVisit = (client, visit) =>
  removedDoctor(visit.appointment_doctor_id ?? visit.assigned_doctor_id, client);

async function keepFirstSnapshot(client, bill) {
  if (!bill.saved_at) return;
  const { rows } = await client.query(`SELECT saved_snapshot FROM bills WHERE id = $1`, [bill.id]);
  if (!rows[0].saved_snapshot) await markDraftSaved(client, bill.id);
}

async function catchUpPrices(client, bill, ctx) {
  const lines = await liveLines(client, bill.id);
  if (!lines.length) return { bill, changes: null, noLiveLines: true };
  const codes = await billCodes(client, bill.id);
  let priced;
  try {
    priced = await priceBill(
      pricingInput(bill, lines, codes, ctx, { removed: await homeCodeRemoved(client, bill.id) }),
      client,
    );
  } catch (error) {
    if (error.status) return { bill, changes: null };
    throw error;
  }
  const changes = await priceChanges(client, bill, lines, priced);
  if (!changes) return { bill, changes: null };
  const taken = await takenOn(client, bill.id);
  if (changes.after.payable < taken) {
    return {
      bill,
      changes: {
        ...changes,
        blocked: takenAboveText(taken, changes.after.payable),
      },
    };
  }
  const saved = await reprice(client, bill, codes, ctx);
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: bill.id,
    action: "update",
    before: bill,
    after: { ...saved.bill, reason: "Prices changed in Settings", price_changes: changes },
    ...auditFields(ctx),
  });
  return { bill: saved.bill, changes };
}

export async function openDraft(visitId, ctx, db = pool) {
  return inTransaction((client) => openDraftOn(client, visitId, ctx), db);
}

export const lockedVisitFacts = (client, visitId) =>
  visitFacts(client, cleanUuid(visitId, "visit"), { locked: true });

const pricesCaughtUp = (opened, ctx) =>
  ctx?.skipPriceCatchUp ||
  (ctx?.versionBeforeFill !== undefined && opened.version > (ctx.versionBeforeFill ?? 0));

async function categoryPrompt(client, bill) {
  if (bill.scheme_code) return { needs_category: false, suggestions: [] };
  const resolution = await resolutionFor(client, {
    patientId: bill.patient_id,
    appointmentId: bill.appointment_id,
    date: bill.bill_date,
  });
  return { needs_category: resolution.needs_sub_category, suggestions: resolution.suggestions };
}

export async function openDraftOn(client, visitId, ctx, knownVisit = null) {
  const id = cleanUuid(visitId, "visit");
  const { visit, bill: opened } = await draftOfVisit(client, id, ctx, knownVisit);
  const { bill, changes, noLiveLines } = pricesCaughtUp(opened, ctx)
    ? { bill: opened, changes: null }
    : await catchUpPrices(client, opened, ctx);
  await keepFirstSnapshot(client, bill);
  const { needs_category, suggestions } = await categoryPrompt(client, bill);
  const removed_doctor = (await addsConsultation(client))
    ? await removedDoctorOfVisit(client, visit)
    : null;
  const shaped = await withLines(
    client,
    bill,
    { price_changes: changes, removed_doctor },
    { withCodes: true, noLiveLines },
  );
  return { ...shaped, needs_category, suggestions };
}

async function claimClearedOn(db, rows) {
  const ids = rows.filter((row) => row.claim_status === "cleared").map((row) => row.id);
  if (!ids.length) return new Map();
  const { rows: found } = await db.query(
    `SELECT b.id, s.received_on::text AS received_on
       FROM bills b JOIN claim_settlements s ON s.id = b.claim_settlement_id
      WHERE b.id = ANY($1::uuid[]) AND s.voided_at IS NULL`,
    [ids],
  );
  return new Map(found.map((row) => [row.id, row.received_on]));
}

export async function readBill(billId, db = pool) {
  const id = cleanUuid(billId, "bill");
  const { rows } = await db.query(`SELECT ${BILL_COLUMNS} FROM bills WHERE id = $1`, [id]);
  if (!rows.length) throw httpError(404, "That bill no longer exists");
  const [clearedOn, lines, codes, discounts, credits, consultant, patient] = await Promise.all([
    claimClearedOn(db, rows),
    shownLines(db, id, { all: showsEveryLine(rows[0]) }),
    billCodes(db, id),
    billDiscounts(db, id),
    billCredits(db, rows[0]),
    billConsultantOf(db, id),
    billPatient(db, rows[0].patient_id),
  ]);
  return shapeBill(rows[0], lines, {
    codes,
    discounts,
    claim_cleared_on: clearedOn.get(rows[0].id) ?? null,
    credits,
    consultant,
    patient,
  });
}

const PATIENT_BILLS_MAX = 30;

async function shapeListedBills(db, rows) {
  const clearedOn = await claimClearedOn(db, rows);
  const bills = [];
  for (const row of rows) {
    const [lines, credits, consultant] = await Promise.all([
      shownLines(db, row.id, { all: showsEveryLine(row) }),
      billCredits(db, row),
      billConsultantOf(db, row.id),
    ]);
    bills.push(
      shapeBill(row, lines, {
        claim_cleared_on: clearedOn.get(row.id) ?? null,
        credits,
        consultant,
      }),
    );
  }
  return bills;
}

export async function listVisitBills(visitId, db = pool) {
  const id = cleanUuid(visitId, "visit");
  const { rows } = await db.query(
    `SELECT ${BILL_COLUMNS} FROM bills WHERE visit_id = $1 ORDER BY created_at, id`,
    [id],
  );
  return shapeListedBills(db, rows);
}

export async function listPatientBills(patientId, db = pool) {
  const { rows } = await db.query(
    `SELECT ${BILL_COLUMNS} FROM bills
      WHERE patient_id = $1 AND bill_type = 'invoice'
        AND (status <> 'draft' OR saved_at IS NOT NULL OR paid_amount > 0)
      ORDER BY bill_date DESC, created_at DESC, id
      LIMIT ${PATIENT_BILLS_MAX}`,
    [patientId],
  );
  return shapeListedBills(db, rows);
}

async function itemRow(client, itemId) {
  const { rows } = await client.query(
    `SELECT id, name, kind, visit_type, follow_up_within_days, is_active, allow_quantity,
            max_quantity, price_per_patient, no_charge, test_catalog_id, base_price
       FROM service_items WHERE id = $1`,
    [itemId],
  );
  return rows[0] ?? null;
}

function usableItem(item) {
  if (!item) throw httpError(404, "That item doesn't exist");
  if (!item.is_active) throw httpError(409, `${item.name} is deactivated`);
  return item;
}

async function itemFor(client, itemId) {
  return usableItem(await itemRow(client, itemId));
}

const ALREADY_BILLED = "already_billed";

async function approvalFor(
  client,
  bill,
  item,
  repeatRequestId,
  ctx,
  held,
  { locked = false, billAgain = false } = {},
) {
  if (!locked) await lockVisitBills(client, bill.visit_id);
  const line = await liveLineFor(client, {
    visitId: bill.visit_id,
    serviceItemId: item.id,
  });
  if (!line && !held) return null;
  const wanted = { visitId: bill.visit_id, serviceItemId: item.id };
  let approval = repeatRequestId
    ? { id: repeatRequestId }
    : await repeatApprovalFor(client, wanted);
  if (!approval && billAgain) {
    approval = await confirmRepeatAtCounter(client, { ...wanted, billId: bill.id }, ctx);
  }
  if (!approval) {
    if (!line) throw receptionRefusal(held, item);
    throw httpError(
      409,
      `Already billed on ${billLabel(line)} — confirm to bill ${item.name} again`,
      {
        code: ALREADY_BILLED,
        bill_id: line.bill_id,
        bill_no: line.bill_no,
        service_item_id: item.id,
      },
    );
  }
  await useRepeatApproval(approval.id, wanted, ctx, client);
  return approval.id;
}

const VISIT_LABELS = { New: "New Patient", "Follow Up": "Follow Up" };

async function refuseOtherConsultation(client, bill, item) {
  if (item.kind !== "consultation" || !item.visit_type || item.follow_up_within_days != null)
    return;
  const wanted = await visitConsultationType(bill.visit_id, client);
  if (!wanted || wanted === item.visit_type) return;
  throw httpError(409, `This is a ${VISIT_LABELS[wanted]} visit — add the ${wanted} consultation`);
}

async function refuseRemovedConsultant(client, bill, itemId, doctorId) {
  const { rows } = await client.query(
    `SELECT d.id, d.name, i.name AS item
       FROM service_items i
       LEFT JOIN appointments a ON a.id = $3
       JOIN doctors d ON d.id = COALESCE(i.doctor_id, $2::int, a.doctor_id)
      WHERE i.id = $1 AND i.kind = 'consultation' AND d.is_active IS FALSE`,
    [itemId, doctorId, bill.appointment_id ?? null],
  );
  if (rows.length) throw refuseRemoved(rows[0], `${rows[0].item} can't be billed`);
}

function refuseRemovedLines(lines) {
  const line = lines.find((entry) => entry.removed_doctor);
  if (!line) return;
  throw refuseRemoved(
    line.removed_doctor,
    `${line.bill_name} can't be billed; remove it from this bill first`,
  );
}

function cleanAgreedRate(value) {
  if (value === undefined || value === null || value === "") return null;
  const rate = readNumber(value, "The patient's price must be an amount");
  if (rate === undefined || rate < 0) {
    throw httpError(400, "The patient's price must be an amount of ₹0 or more");
  }
  if (rate > MONEY_MAX) {
    throw httpError(400, `The patient's price is too large (at most ₹${MONEY_MAX})`);
  }
  if (Number(rate.toFixed(2)) !== rate) {
    throw httpError(400, "The patient's price can have at most 2 decimals (paise)");
  }
  return rate;
}

function refuseMissingPrice(saved, lineId) {
  const index = saved.lines.findIndex((line) => line.id === lineId);
  const priced = saved.priced?.lines?.[index];
  if (priced?.price_missing) {
    throw httpError(400, `Enter this patient's price for ${priced.item_name}`, {
      code: "price_needed",
    });
  }
}

const isAdmin = (ctx) => hasCapability(ctx?.role, CAPABILITIES.ADMIN);

export function mayChangeOrderedLine(line, ctx) {
  return line.source !== "ordered" || line.created_by === ctx?.actorId || isAdmin(ctx);
}

function mayChangePrice(line, ctx) {
  return line.agreed_by === null || line.agreed_by === ctx?.actorId || isAdmin(ctx);
}

const cleanCustomLineName = (value) => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text ? text.slice(0, 120) : null;
};

async function insertLineIn(client, bill, input, ctx, { locked = false, lineNo = null } = {}) {
  assertEditable(bill);
  const itemId = cleanItemId(input?.item_id ?? input?.item);
  const doctorId = wholeNumber(input?.doctor_id, "Doctor", { min: 1 }) ?? null;
  const found = await itemRow(client, itemId);
  if (found?.kind === "consultation") await refuseRemovedConsultant(client, bill, itemId, doctorId);
  const quantity = wholeNumber(input?.quantity, "Quantity", { min: 1 }) ?? 1;
  const source = input?.source ?? "added";
  if (!LINE_SOURCES.includes(source)) throw httpError(400, "That line source isn't known");
  const labOrderId = input?.lab_order_id ? cleanUuid(input.lab_order_id, "test order") : null;
  if ((source === "lab_order") !== Boolean(labOrderId)) {
    throw httpError(400, "A test-order line must name its order, and no other line may");
  }
  const item = usableItem(found);
  const freeReason = optionalReason(input?.free_reason, "The reason for a free consultation");
  if (freeReason && item.kind !== "consultation") {
    throw httpError(400, "Only a consultation can be added free");
  }
  const agreedRate = cleanAgreedRate(input?.agreed_rate);
  if (agreedRate !== null && !takesPatientPrice(item)) {
    throw httpError(
      400,
      `${item.name} has a fixed price; it can't be given a price for this patient`,
    );
  }
  await refuseOtherConsultation(client, bill, item);
  const held = await receptionHolder(client, bill, item, labOrderId, { locked });
  const customName = source === "ordered" ? cleanCustomLineName(input?.bill_name) : null;
  if (customName) {
    const { rows: same } = await client.query(
      `SELECT 1 FROM bill_lines
        WHERE visit_id = $1 AND service_item_id = $2 AND is_live AND lower(bill_name) = lower($3)
        LIMIT 1`,
      [bill.visit_id, item.id, customName],
    );
    if (same.length) {
      throw httpError(409, `${customName} is already ordered for this patient`);
    }
  } else if (
    source === "ordered" &&
    (await liveLineFor(client, { visitId: bill.visit_id, serviceItemId: item.id }))
  ) {
    throw httpError(
      409,
      `${item.name} is already ordered for this patient — change its quantity, or remove it and add it again`,
    );
  }
  const repeatRequestId = customName
    ? null
    : await approvalFor(
        client,
        bill,
        item,
        input?.repeat_request_id ? cleanUuid(input.repeat_request_id, "approval") : null,
        ctx,
        held,
        { locked, billAgain: input?.bill_again === true },
      );
  const linkedOrderId =
    source === "added" && !labOrderId ? await orderToLink(client, bill, item, { locked }) : null;
  const seat = lineNo ?? (await nextLineNo(client, bill.id));
  const { rows } = await client.query(
    `INSERT INTO bill_lines (bill_id, visit_id, line_no, service_item_id, source, lab_order_id,
                             doctor_id, repeat_request_id, bill_name, quantity, created_by, updated_by,
                             agreed_rate, agreed_by, agreed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12,
             CASE WHEN $12::numeric IS NULL OR $14::boolean THEN NULL
                  ELSE COALESCE($13::int, $11::int) END,
             CASE WHEN $12::numeric IS NULL THEN NULL ELSE NOW() END)
     RETURNING ${LINE_COLUMNS}`,
    [
      bill.id,
      bill.visit_id,
      seat,
      item.id,
      linkedOrderId ? "lab_order" : source,
      labOrderId ?? linkedOrderId,
      doctorId,
      repeatRequestId,
      customName ?? item.name,
      quantity,
      ctx?.actorId ?? null,
      agreedRate,
      input?.agreed_by ?? null,
      input?.price_from_healthray === true,
    ],
  );
  const line = freeReason ? await makeLineFree(client, rows[0], freeReason, ctx) : rows[0];
  return { line, linkedOrderId, repeatRequestId };
}

export async function packagePartsToAdd(client, input) {
  if ((input?.source ?? "added") !== "added" || input?.lab_order_id) return [];
  const { rows } = await client.query(
    `SELECT pp.part_item_id AS id
       FROM service_item_package_parts pp
       JOIN service_items p ON p.id = pp.package_item_id AND p.is_active
      WHERE pp.package_item_id = $1
      ORDER BY pp.part_item_id`,
    [cleanItemId(input?.item_id ?? input?.item)],
  );
  return rows.length > 1 ? rows.map((row) => row.id) : [];
}

async function insertItemLinesIn(client, bill, input, ctx, { locked = false, lineNo = null } = {}) {
  const parts = await packagePartsToAdd(client, input);
  if (!parts.length) return [await insertLineIn(client, bill, input, ctx, { locked, lineNo })];
  const rounds = wholeNumber(input?.quantity, "Quantity", { min: 1 }) ?? 1;
  const inserted = [];
  for (let round = 0; round < rounds; round += 1) {
    for (const partId of parts) {
      const seat = lineNo === null ? null : lineNo + inserted.length;
      inserted.push(
        await insertLineIn(
          client,
          bill,
          {
            item_id: partId,
            source: "added",
            doctor_id: input?.doctor_id,
            bill_again: input?.bill_again,
          },
          ctx,
          { locked, lineNo: seat },
        ),
      );
    }
  }
  return inserted;
}

async function nextLineNo(client, billId) {
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(line_no), 0) + 1 AS next FROM bill_lines WHERE bill_id = $1`,
    [billId],
  );
  return Number(rows[0].next);
}

const lineCreated = (bill, line) => ({
  entity: "bill_lines",
  entityId: line.id,
  action: "create",
  after: { ...line, bill_no: bill.bill_no },
});

const auditLineCreated = (client, bill, line, ctx) =>
  writeAudit(client, { ...lineCreated(bill, line), ...auditFields(ctx) });

export async function addLineIn(client, bill, input, ctx, { priceLater = false } = {}) {
  const inserted = await insertItemLinesIn(client, bill, input, ctx);
  const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
  for (const { line } of inserted) {
    if (!priceLater) refuseMissingPrice(saved, line.id);
    await auditLineCreated(client, bill, line, ctx);
  }
  if (inserted.some((row) => row.linkedOrderId)) await resettleTestOrders(client, saved.bill, ctx);
  return {
    bill: saved.bill,
    line_id: inserted[0].line.id,
    priced: saved.priced,
    used_approval_id: inserted.find((row) => row.repeatRequestId)?.repeatRequestId ?? null,
  };
}

const ONE_BY_ONE = Symbol("one by one");

async function addEachToDraft(client, visitId, inputs, ctx) {
  const added = [];
  const skipped = [];
  for (const [index, input] of inputs.entries()) {
    try {
      await inTransaction(async (inner) => {
        const bill = await openDraftIn(inner, visitId, ctx);
        await addLineIn(inner, bill, input, ctx);
      }, client);
      added.push(index);
    } catch (error) {
      if (error.code === "40P01") throw error;
      skipped.push({ index, message: error.message });
    }
  }
  return { added, skipped };
}

export async function addLinesToDraftIn(client, visitId, inputs, ctx) {
  if (inputs.length < 2) return addEachToDraft(client, visitId, inputs, ctx);
  try {
    return await inTransaction(async (outer) => {
      const bill = await openDraftIn(outer, visitId, ctx);
      await lockVisitOrders(outer, visitId);
      let nextSeat = await nextLineNo(outer, bill.id);
      const inserted = [];
      const skipped = [];
      for (const [index, input] of inputs.entries()) {
        try {
          const seat = { locked: true, lineNo: nextSeat };
          const rows = await inTransaction(
            (inner) => insertItemLinesIn(inner, bill, input, ctx, seat),
            outer,
          );
          nextSeat += rows.length;
          inserted.push(...rows.map((row) => ({ index, ...row })));
        } catch (error) {
          if (error.code === "40P01") throw error;
          skipped.push({ index, message: error.message });
        }
      }
      if (!inserted.length) return { added: [], skipped };
      const saved = await reprice(outer, bill, await billCodes(outer, bill.id), ctx);
      for (const { line } of inserted) {
        try {
          refuseMissingPrice(saved, line.id);
        } catch {
          throw ONE_BY_ONE;
        }
      }
      await writeAuditMany(
        outer,
        inserted.map(({ line }) => lineCreated(bill, line)),
        auditFields(ctx),
      );
      if (inserted.some((row) => row.linkedOrderId)) {
        await resettleTestOrders(outer, saved.bill, ctx);
      }
      return { added: [...new Set(inserted.map((row) => row.index))], skipped };
    }, client);
  } catch (error) {
    if (error !== ONE_BY_ONE) throw error;
    return addEachToDraft(client, visitId, inputs, ctx);
  }
}

export async function addLine(billId, input, ctx, db = pool) {
  let usedApprovalId = null;
  const bill = await inTransaction(async (client) => {
    const { rows: owner } = await client.query(`SELECT visit_id FROM bills WHERE id = $1`, [
      cleanUuid(billId, "bill"),
    ]);
    if (owner[0]?.visit_id) await lockVisitBills(client, owner[0].visit_id);
    const locked = await lockBill(client, billId, owner[0]?.visit_id);
    const saved = await addLineIn(client, locked, input, ctx);
    usedApprovalId = saved.used_approval_id;
    return shownAfterSave(client, saved.bill);
  }, db);
  await announceUsed(usedApprovalId, db);
  return bill;
}

export async function lineOf(client, bill, lineId) {
  const { rows } = await client.query(
    `SELECT ${LINE_COLUMNS} FROM bill_lines WHERE id = $1 AND bill_id = $2 AND is_live FOR UPDATE`,
    [cleanUuid(lineId, "line"), bill.id],
  );
  if (!rows.length) {
    throw httpError(404, "That line is no longer on this bill", { code: "line_gone" });
  }
  return rows[0];
}

export async function resettleTestOrders(client, bill, ctx) {
  const money = await moneyOn(client, bill.id);
  if (!money.held && !money.on_credit) return;
  if ((await orderStatesOn(client, bill.id)).size) return;
  const shares = await orderShares(client, bill);
  const uncovered = [...shares].filter(([, share]) => !share.settled).map(([orderId]) => orderId);
  if (uncovered.length) await releaseTestOrders(client, bill, ctx, uncovered);
  await settleTestOrders(client, bill, ctx);
}

async function lastLineOfOrder(client, line) {
  if (!line.lab_order_id) return false;
  const { rows } = await client.query(
    `SELECT 1 FROM bill_lines
      WHERE bill_id = $1 AND lab_order_id = $2 AND is_live AND id <> $3 LIMIT 1`,
    [line.bill_id, line.lab_order_id, line.id],
  );
  return !rows.length;
}

export async function changeQuantity(billId, lineId, input, ctx, db = pool) {
  const quantity = wholeNumber(input?.quantity, "Quantity", { min: 1 });
  if (quantity === undefined) throw httpError(400, "Quantity must be a whole number, 1 or more");
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const before = await lineOf(client, bill, lineId);
    if (!mayChangeOrderedLine(before, ctx)) {
      throw httpError(
        403,
        `${before.bill_name} was ordered for this patient; only whoever ordered it or an admin can change it`,
      );
    }
    const item = await itemFor(client, before.service_item_id);
    if (quantity !== 1 && !item.allow_quantity) {
      throw httpError(400, `${item.name} is billed one at a time; its quantity must be 1`);
    }
    if (item.max_quantity !== null && quantity > item.max_quantity) {
      throw httpError(400, `${item.name} can be billed at most ${item.max_quantity} on one line`);
    }
    const credited = await creditedOf(client, before.id);
    if (quantity < credited.quantity) {
      throw httpError(
        409,
        `${credited.quantity} of ${before.bill_name} was refunded on credit note ${credited.noteNo}, so the quantity can't go below ${credited.quantity}`,
        { code: "line_credited" },
      );
    }
    await client.query(
      `UPDATE bill_lines SET quantity = $2, listed_actual = ROUND($2 * rate, 2),
          updated_at = NOW(), updated_by = $3
        WHERE id = $1`,
      [before.id, quantity, ctx?.actorId ?? null],
    );
    const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: before.id,
      action: "update",
      before,
      after: { ...before, quantity },
      ...auditFields(ctx),
    });
    return shownAfterSave(client, saved.bill);
  }, db);
}

async function creditedOf(client, lineId) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(c.quantity), 0)::numeric AS quantity, MIN(n.bill_no) AS note_no
       FROM bill_lines c JOIN bills n ON n.id = c.bill_id
      WHERE c.credited_line_id = $1`,
    [lineId],
  );
  return { quantity: Number(rows[0].quantity), noteNo: rows[0].note_no };
}

export async function dropLineIn(client, bill, before, after, ctx) {
  const credited = await creditedOf(client, before.id);
  if (credited.noteNo) {
    throw httpError(
      409,
      `${before.bill_name} was refunded on credit note ${credited.noteNo}, so it can't be removed from the bill`,
      { code: "line_credited" },
    );
  }
  if (await lastLineOfOrder(client, before)) {
    await releaseTestOrders(client, bill, ctx, [before.lab_order_id]);
  }
  await client.query(`DELETE FROM bill_line_discounts WHERE bill_line_id = $1`, [before.id]);
  await client.query(`DELETE FROM bill_lines WHERE id = $1`, [before.id]);
  await writeAudit(client, {
    entity: "bill_lines",
    entityId: before.id,
    action: "delete",
    before,
    after,
    ...auditFields(ctx),
  });
}

export const REPLACED_DEFAULT_CONSULTATION = "Replaced by the consultant's own consultation";

export async function swapAutoConsultationIn(client, visitId, item, ctx) {
  const { rows } = await client.query(
    `SELECT l.id, l.bill_id FROM bill_lines l
       JOIN bills b ON b.id = l.bill_id AND b.status = 'draft' AND b.bill_type = 'invoice'
       JOIN service_items i ON i.id = l.service_item_id
      WHERE l.visit_id = $1 AND l.is_live AND l.source = 'visit'
        AND i.kind = 'consultation' AND i.doctor_id IS NULL
        AND l.agreed_rate IS NULL AND l.service_item_id <> $2
        AND NOT EXISTS (SELECT 1 FROM bills f WHERE f.visit_id = $1
                          AND f.bill_type = 'invoice' AND f.status = 'final')
      LIMIT 1`,
    [visitId, item.id],
  );
  if (!rows.length) return null;
  const bill = assertDraft(await lockBill(client, rows[0].bill_id));
  const before = await lineOf(client, bill, rows[0].id);
  await dropLineIn(
    client,
    bill,
    before,
    { removed: true, reason: REPLACED_DEFAULT_CONSULTATION },
    ctx,
  );
  return addLineIn(
    client,
    bill,
    { item_id: item.id, source: "visit", doctor_id: item.doctor_id ?? item.chosen_doctor_id },
    ctx,
  );
}

function refuseOrderedLineRemoval(line, reason, ctx) {
  if (!mayChangeOrderedLine(line, ctx)) {
    throw httpError(
      403,
      `${line.bill_name} was ordered for this patient; only whoever ordered it or an admin can remove it`,
    );
  }
  if (line.source === "ordered" && !reason) {
    throw httpError(400, "Say why this ordered service is being removed");
  }
}

export async function removeLine(billId, lineId, input, ctx, db = pool) {
  const reason = optionalReason(input?.reason, "The reason for removing this line");
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const before = await lineOf(client, bill, lineId);
    refuseOrderedLineRemoval(before, reason, ctx);
    if (bill.status === "draft" && (await liveOrderTestsOfLine(client, before)).length) {
      throw httpError(
        409,
        `${before.bill_name} was ordered by the doctor — cancel it on the order to remove it from the bill`,
        { code: "ordered_test" },
      );
    }
    await dropLineIn(client, bill, before, { removed: true, reason }, ctx);
    const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    return shownAfterSave(client, saved.bill);
  }, db);
}

export async function dropOrderFromDraftsIn(client, orderId, reason, ctx) {
  const { rows } = await client.query(
    `SELECT DISTINCT l.bill_id FROM bill_lines l
       JOIN bills b ON b.id = l.bill_id
      WHERE l.lab_order_id = $1 AND l.is_live AND b.status = 'draft'
        AND b.bill_type = 'invoice' AND b.paid_amount = 0
      ORDER BY l.bill_id`,
    [orderId],
  );
  for (const { bill_id: billId } of rows) {
    const bill = assertDraft(await lockBill(client, billId));
    const { rows: lines } = await client.query(
      `SELECT id FROM bill_lines WHERE bill_id = $1 AND lab_order_id = $2 AND is_live ORDER BY id`,
      [bill.id, orderId],
    );
    for (const line of lines) {
      const before = await lineOf(client, bill, line.id);
      await dropLineIn(client, bill, before, { removed: true, reason }, ctx);
    }
    const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
  }
  return rows.length;
}

export const PAID_AT_RECEPTION_REASON = "Paid at reception";

async function receptionLinesOn(client, bill) {
  const flagged = await orderStatesOn(client, bill.id);
  const lines = await liveLines(client, bill.id);
  const { rows: tests } = await client.query(
    `SELECT id, test_catalog_id FROM service_items
      WHERE id = ANY($1::int[]) AND kind = 'test' AND test_catalog_id IS NOT NULL`,
    [lines.filter((line) => !line.lab_order_id).map((line) => line.service_item_id)],
  );
  const catalogOf = new Map(tests.map((row) => [row.id, row.test_catalog_id]));
  const going = [];
  for (const line of lines) {
    if (line.repeat_request_id) continue;
    const catalogId = line.lab_order_id ? null : catalogOf.get(line.service_item_id);
    const held =
      flagged.has(line.id) ||
      (catalogId &&
        (await receptionHolds(client, { visitId: bill.visit_id, billId: bill.id, catalogId })));
    if (held) going.push(line);
  }
  return going;
}

const RECEPTION_DRAFT_SQL = `
  SELECT b.id FROM bills b
   WHERE b.visit_id = $1 AND b.status = 'draft' AND b.bill_type = 'invoice'
     AND EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id AND l.is_live)
     AND EXISTS (SELECT 1 FROM giniflow_lab_orders o
                  WHERE o.visit_id = $1 AND o.sample_status <> 'cancelled'
                    AND ${SETTLED_AT_RECEPTION})`;

async function clearReceptionIn(client, visitId, ctx) {
  await lockVisitBills(client, visitId);
  const { rows } = await client.query(
    `SELECT ${BILL_COLUMNS} FROM bills
      WHERE visit_id = $1 AND status = 'draft' AND bill_type = 'invoice' FOR UPDATE`,
    [visitId],
  );
  if (!rows.length) return [];
  let bill = rows[0];
  await lockVisitOrders(client, visitId);
  const removed = [];
  for (const line of await receptionLinesOn(client, bill)) {
    try {
      await inTransaction(async (inner) => {
        const before = await lineOf(inner, bill, line.id);
        await dropLineIn(
          inner,
          bill,
          before,
          { removed: true, reason: PAID_AT_RECEPTION_REASON },
          ctx,
        );
      }, client);
      removed.push(line.bill_name);
    } catch (error) {
      if (!error.status) throw error;
    }
  }
  if (!removed.length) return removed;
  bill = (await reprice(client, bill, await billCodes(client, bill.id), ctx)).bill;
  await resettleTestOrders(client, bill, ctx);
  return removed;
}

export async function clearReceptionLines(visitId, ctx, db = pool) {
  try {
    const id = cleanUuid(visitId, "visit");
    const { rows } = await db.query(RECEPTION_DRAFT_SQL, [id]);
    if (!rows.length) return [];
    return await inTransaction((client) => clearReceptionIn(client, id, ctx), db);
  } catch (error) {
    console.error(`[billing] reception-paid lines left on visit ${visitId}: ${error.message}`);
    return [];
  }
}

export async function clearReceptionLinesOfBill(billId, ctx, db = pool) {
  const id = typeof billId === "string" ? billId.trim().toLowerCase() : "";
  if (!UUID.test(id)) return [];
  const { rows } = await db.query(
    `SELECT visit_id FROM bills WHERE id = $1 AND status = 'draft' AND bill_type = 'invoice'`,
    [id],
  );
  return rows[0]?.visit_id ? clearReceptionLines(rows[0].visit_id, ctx, db) : [];
}

const MANUAL_COLUMNS = ["kind", "value", "reason", "by", "at"];

const manualSnapshot = (row) =>
  Object.fromEntries(MANUAL_COLUMNS.map((key) => [key, row[`manual_discount_${key}`] ?? null]));

function readManualInput(input, label) {
  const raw = input?.value;
  if (raw === null || raw === undefined || raw === "" || Number(raw) === 0) return null;
  return cleanManualDiscount({ kind: input?.kind, value: raw }, label);
}

const SET_MANUAL = `manual_discount_kind = $2, manual_discount_value = $3,
  manual_discount_reason = $4, manual_discount_by = $5,
  manual_discount_at = CASE WHEN $2::text IS NULL THEN NULL ELSE NOW() END`;

const manualValues = (discount, reason, ctx) =>
  discount
    ? [discount.kind, discount.value, reason, ctx?.actorId ?? null]
    : [null, null, null, null];

const FREE_DISCOUNT = { kind: "percent", value: 100 };

async function makeLineFree(client, line, reason, ctx) {
  const { rows } = await client.query(
    `UPDATE bill_lines SET ${SET_MANUAL} WHERE id = $1 RETURNING ${LINE_COLUMNS}`,
    [line.id, ...manualValues(FREE_DISCOUNT, reason, ctx)],
  );
  return rows[0];
}

export async function setLineDiscount(billId, lineId, input, ctx, db = pool) {
  const reason = optionalReason(input?.reason, "The reason for this discount");
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const before = await lineOf(client, bill, lineId);
    const discount = readManualInput(input, `${before.bill_name}'s discount`);
    const { rows } = await client.query(
      `UPDATE bill_lines SET ${SET_MANUAL}, updated_at = NOW(), updated_by = $6
        WHERE id = $1 RETURNING ${LINE_COLUMNS}`,
      [before.id, ...manualValues(discount, reason, ctx), ctx?.actorId ?? null],
    );
    const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    const after = (await liveLines(client, bill.id)).find((line) => line.id === before.id);
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: before.id,
      action: "update",
      before: { manual_discount: manualSnapshot(before), bill_discount: before.bill_discount },
      after: {
        manual_discount: manualSnapshot(rows[0]),
        bill_discount: after?.bill_discount ?? null,
        role: ctx?.role ?? null,
      },
      ...auditFields(ctx),
    });
    return shownAfterSave(client, saved.bill);
  }, db);
}

async function packageLinesOf(client, bill, packageItemId) {
  const id = cleanItemId(packageItemId);
  const { rows } = await client.query(
    `SELECT ${LINE_COLUMNS} FROM bill_lines
      WHERE bill_id = $1 AND is_live AND package_item_id = $2
      ORDER BY line_no FOR UPDATE`,
    [bill.id, id],
  );
  if (!rows.length) {
    throw httpError(404, "That package is no longer on this bill", { code: "line_gone" });
  }
  return rows;
}

export async function removePackage(billId, packageItemId, input, ctx, db = pool) {
  const reason = optionalReason(input?.reason, "The reason for removing this package");
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const lines = await packageLinesOf(client, bill, packageItemId);
    const locked = lines.find((line) => !mayChangeOrderedLine(line, ctx));
    if (locked) {
      throw httpError(
        403,
        `${locked.bill_name} was ordered for this patient; only whoever ordered it or an admin can remove it`,
      );
    }
    if (lines.some((line) => line.source === "ordered") && !reason) {
      throw httpError(400, "Say why this ordered service is being removed");
    }
    for (const line of lines) {
      await dropLineIn(client, bill, line, { removed: true, reason, package: true }, ctx);
    }
    const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    return shownAfterSave(client, saved.bill);
  }, db);
}

const packageShares = (discount, lines) => {
  if (!discount || discount.kind !== "flat") return lines.map(() => discount);
  const listed = lines.map((line) => paise(line.rate) * Number(line.quantity));
  const parts = new Map(
    allocate(
      paise(discount.value),
      lines.map((_, index) => index),
      listed,
    ).map(({ index, share }) => [index, share]),
  );
  return lines.map((_, index) =>
    parts.get(index) ? { ...discount, value: (parts.get(index) / 100).toFixed(2) } : null,
  );
};

export async function setPackageDiscount(billId, packageItemId, input, ctx, db = pool) {
  const reason = optionalReason(input?.reason, "The reason for this discount");
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const lines = await packageLinesOf(client, bill, packageItemId);
    const discount = readManualInput(input, "The package's discount");
    const shares = packageShares(discount, lines);
    for (const [index, before] of lines.entries()) {
      const { rows } = await client.query(
        `UPDATE bill_lines SET ${SET_MANUAL}, updated_at = NOW(), updated_by = $6
          WHERE id = $1 RETURNING ${LINE_COLUMNS}`,
        [before.id, ...manualValues(shares[index], reason, ctx), ctx?.actorId ?? null],
      );
      await writeAudit(client, {
        entity: "bill_lines",
        entityId: before.id,
        action: "update",
        before: { manual_discount: manualSnapshot(before) },
        after: {
          manual_discount: manualSnapshot(rows[0]),
          package_discount: discount,
          role: ctx?.role ?? null,
        },
        ...auditFields(ctx),
      });
    }
    const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    return shownAfterSave(client, saved.bill);
  }, db);
}

export async function setBillDiscount(billId, input, ctx, db = pool) {
  const reason = optionalReason(input?.reason, "The reason for this discount");
  const discount = readManualInput(input, "The bill's discount");
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const { rows } = await client.query(
      `UPDATE bills SET ${SET_MANUAL}, updated_at = NOW(), updated_by = $6
        WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
      [bill.id, ...manualValues(discount, reason, ctx), ctx?.actorId ?? null],
    );
    const saved = await reprice(client, rows[0], await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "update",
      before: {
        manual_discount: manualSnapshot(bill),
        discount_amount: bill.discount_amount,
        patient_payable: bill.patient_payable,
      },
      after: {
        manual_discount: manualSnapshot(rows[0]),
        discount_amount: saved.bill.discount_amount,
        patient_payable: saved.bill.patient_payable,
        role: ctx?.role ?? null,
      },
      ...auditFields(ctx),
    });
    return shownAfterSave(client, saved.bill);
  }, db);
}

export async function setMembershipCard(billId, input, ctx, db = pool) {
  const wanted = input?.card_id ?? null;
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    if (bill.bill_type !== "invoice") throw httpError(409, "A membership card goes on a bill");
    const card = wanted === null ? null : await assertCardUsable(client, wanted);
    if ((card?.id ?? null) === (bill.membership_card_id ?? null)) {
      return withLines(client, bill, { codes: await billCodes(client, bill.id) });
    }
    const { rows } = await client.query(
      `UPDATE bills SET membership_card_id = $2, updated_at = NOW(), updated_by = $3
        WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
      [bill.id, card?.id ?? null, ctx?.actorId ?? null],
    );
    const saved = await reprice(client, rows[0], await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "update",
      before: { membership_card_id: bill.membership_card_id ?? null },
      after: {
        membership_card_id: card?.id ?? null,
        card_no: card?.card_no ?? null,
        holder_patient_id: card?.holder.id ?? null,
        patient_payable: saved.bill.patient_payable,
      },
      ...auditFields(ctx),
    });
    return shownAfterSave(client, saved.bill);
  }, db);
}

export async function setLinePrice(billId, lineId, input, ctx, db = pool) {
  const rate = cleanAgreedRate(input?.agreed_rate);
  if (rate === null) throw httpError(400, "Enter this patient's price");
  const reason = cleanReason(input?.reason, "Say why the price is being changed");
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const before = await lineOf(client, bill, lineId);
    const item = await itemFor(client, before.service_item_id);
    if (!takesPatientPrice(item)) {
      throw httpError(
        400,
        `${item.name} has a fixed price; it can't be given a price for this patient`,
      );
    }
    if (!mayChangePrice(before, ctx)) {
      throw httpError(
        403,
        `Only whoever set ${before.bill_name}'s price or an admin can change it`,
      );
    }
    await client.query(
      `UPDATE bill_lines SET agreed_rate = $2, agreed_by = $3, agreed_at = NOW(),
          updated_at = NOW(), updated_by = $3
        WHERE id = $1`,
      [before.id, rate, ctx?.actorId ?? null],
    );
    const saved = await reprice(client, bill, await billCodes(client, bill.id), ctx);
    await resettleTestOrders(client, saved.bill, ctx);
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: before.id,
      action: "update",
      before: { agreed_rate: before.agreed_rate, agreed_by: before.agreed_by },
      after: {
        agreed_rate: rate,
        agreed_by: ctx?.actorId ?? null,
        reason,
        role: ctx?.role ?? null,
      },
      ...auditFields(ctx),
    });
    return shownAfterSave(client, saved.bill);
  }, db);
}

function refusedCode(priced, code) {
  const refused = priced.refused_codes.find((entry) => sameCode(entry.code, code));
  return httpError(409, refused?.message ?? `The code ${code} can't be used on this bill`, {
    reason: refused?.reason ?? "no_effect",
  });
}

export async function addCode(billId, input, ctx, db = pool) {
  const code = cleanCodeText(input?.code ?? input);
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const codes = await billCodes(client, bill.id);
    if (codes.some((entered) => sameCode(entered, code))) {
      throw httpError(409, `The code ${code} is already on this bill`);
    }
    if (sameCode(code, HOME_COLLECTION_CODE) && (await homeCodeRemoved(client, bill.id))) {
      await markHomeCode(client, bill.id);
    }
    const saved = await reprice(client, bill, [...codes, code], ctx);
    if (!saved.priced) throw httpError(409, "Add an item before entering a discount code");
    const applied = saved.priced.applied_codes.find((entry) => sameCode(entry.code, code));
    if (!applied) throw refusedCode(saved.priced, code);
    if (!applied.amount) {
      throw httpError(
        409,
        `The code ${code} takes nothing off this bill as it stands, so it can't be kept — add the items it pays for first`,
        { reason: "no_effect" },
      );
    }
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "update",
      before: { codes },
      after: { codes: [...codes, code] },
      ...auditFields(ctx),
    });
    return shownAfterSave(client, saved.bill);
  }, db);
}

const MAX_SUGGESTED_CODES = 5;
const MAX_CODES_TRIED = 40;

export async function bestCodes({ date, onBill, price }, db = pool) {
  const { rows: rules } = await db.query(
    `SELECT code FROM discount_rules
      WHERE is_active AND method = 'code' AND code IS NOT NULL
        AND (valid_from IS NULL OR valid_from <= COALESCE($1::date, (now() AT TIME ZONE 'Asia/Kolkata')::date))
        AND (valid_to IS NULL OR valid_to >= COALESCE($1::date, (now() AT TIME ZONE 'Asia/Kolkata')::date))
        AND NOT (lower(code) = ANY($2::text[]))
        AND lower(code) <> lower($3)
      ORDER BY priority, lower(name), id
      LIMIT ${MAX_CODES_TRIED}`,
    [date, onBill.map((code) => code.toLowerCase()), HOME_COLLECTION_CODE],
  );
  if (!rules.length) return { codes: [] };
  const reads = sharedReads(db);
  const base = await price(onBill, reads);
  const found = [];
  for (const { code } of rules) {
    const priced = await price([...onBill, code], reads).catch(() => null);
    if (!priced) continue;
    const applied = priced.applied_codes.find((entry) => sameCode(entry.code, code));
    const saves = base.totals.payable - priced.totals.payable;
    if (applied?.amount > 0 && saves > 0) {
      found.push({ code, rule_id: applied.rule_id, name: applied.name, saves });
    }
  }
  const best = found.sort((a, b) => b.saves - a.saves).slice(0, MAX_SUGGESTED_CODES);
  return { codes: await withReasons(db, best) };
}

export async function suggestCodes(billId, ctx, db = pool) {
  const id = cleanUuid(billId, "bill");
  const { rows } = await db.query(`SELECT ${BILL_COLUMNS} FROM bills WHERE id = $1`, [id]);
  if (!rows.length) throw httpError(404, "That bill no longer exists");
  const bill = rows[0];
  if (bill.status !== "draft" && !isEditing(bill)) return { codes: [] };
  const [lines, onBill, removed] = await Promise.all([
    liveLines(db, id),
    billCodes(db, id),
    homeCodeOff(db, bill),
  ]);
  if (!lines.length) return { codes: [] };
  return bestCodes(
    {
      date: bill.bill_date,
      onBill,
      price: (codes, reads) => priceBill(pricingInput(bill, lines, codes, ctx, { removed }), reads),
    },
    db,
  );
}

async function withReasons(db, codes) {
  if (!codes.length) return codes;
  const { rows } = await db.query(
    `SELECT d.id, d.min_age, d.max_age, d.gender, d.visit_types, d.requires_all_items,
            (SELECT array_agg(CASE WHEN p.code IS NULL THEN s.label ELSE p.label || ' › ' || s.label END)
               FROM patient_schemes s LEFT JOIN patient_schemes p ON p.code = s.parent_code
              WHERE s.code = ANY(d.scheme_codes)) AS categories,
            (SELECT array_agg(i.name ORDER BY i.name) FROM service_items i
              WHERE i.id = ANY(d.service_item_ids)) AS items,
            (SELECT array_agg(g.name ORDER BY g.name) FROM service_groups g
              WHERE g.id = ANY(d.group_ids)) AS groups,
            (SELECT array_agg(g.name ORDER BY g.name) FROM service_subgroups g
              WHERE g.id = ANY(d.subgroup_ids)) AS subgroups
       FROM discount_rules d WHERE d.id = ANY($1::int[])`,
    [codes.map((entry) => entry.rule_id)],
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return codes.map((entry) => ({ ...entry, because: reasonsOf(byId.get(entry.rule_id)) }));
}

const listed = (names, most = 2) =>
  names.length > most
    ? `${names.slice(0, most).join(", ")} +${names.length - most}`
    : names.join(", ");

function reasonsOf(rule) {
  if (!rule) return [];
  const age =
    rule.min_age !== null && rule.max_age !== null
      ? `Age ${rule.min_age}–${rule.max_age}`
      : rule.min_age !== null
        ? `Age ${rule.min_age}+`
        : rule.max_age !== null
          ? `Age up to ${rule.max_age}`
          : null;
  const services = [...(rule.items || []), ...(rule.subgroups || []), ...(rule.groups || [])];
  return [
    rule.categories?.length && listed(rule.categories),
    age,
    rule.gender && `${rule.gender[0].toUpperCase()}${rule.gender.slice(1).toLowerCase()} patients`,
    rule.visit_types?.length && `${rule.visit_types.join(" / ")} visit`,
    services.length && `${rule.requires_all_items ? "Package: " : "On "}${listed(services)}`,
  ].filter(Boolean);
}

export async function removeCode(billId, input, ctx, db = pool) {
  const code = cleanCodeText(input?.code ?? input);
  return inTransaction(async (client) => {
    const bill = assertEditable(await lockBill(client, billId));
    const codes = await billCodes(client, bill.id);
    if (!codes.some((entered) => sameCode(entered, code))) {
      throw httpError(404, `The code ${code} isn't on this bill`);
    }
    const kept = codes.filter((entered) => !sameCode(entered, code));
    const home = sameCode(code, HOME_COLLECTION_CODE);
    if (home) await markHomeCode(client, bill.id, ctx?.actorId ?? null);
    const saved = await reprice(client, bill, kept, ctx);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "update",
      before: { codes },
      after: {
        codes: kept,
        ...(home ? { reason: "Home collection discount removed from this bill" } : {}),
      },
      ...auditFields(ctx),
    });
    return shownAfterSave(client, saved.bill);
  }, db);
}

async function checkReferralDoc(client, bill, documentId) {
  const id = wholeNumber(documentId, "Referral scan", { min: 1 });
  if (id === undefined) return null;
  const { rows } = await client.query(`SELECT id, patient_id FROM documents WHERE id = $1`, [id]);
  if (!rows.length) throw httpError(404, "That referral scan doesn't exist");
  if (rows[0].patient_id !== bill.patient_id) {
    throw httpError(409, "That referral scan belongs to another patient");
  }
  return id;
}

const SUB_CATEGORIES = `
  (SELECT json_agg(json_build_object(
            'category', json_build_object(
              'code', c.code,
              'label', c.label,
              'display_label', s.label || ' › ' || c.label,
              'parent_code', c.parent_code,
              'payer_name', c.payer_name),
            'rule', NULL,
            'reason', 'choose_sub_category')
          ORDER BY c.sort_order, c.label, c.code)
     FROM patient_schemes c WHERE c.parent_code = s.code AND c.is_active)`;

async function assertBillable(client, code) {
  if (!code) return;
  const { rows } = await client.query(
    `SELECT s.is_active AND COALESCE(p.is_active, TRUE) AS billable,
            CASE WHEN p.code IS NULL THEN s.label ELSE p.label || ' › ' || s.label END
              AS display_label,
            ${SUB_CATEGORIES} AS sub_categories
       FROM patient_schemes s LEFT JOIN patient_schemes p ON p.code = s.parent_code
      WHERE s.code = $1`,
    [code],
  );
  if (!rows.length) throw httpError(404, "That category doesn't exist");
  const { billable, display_label: label, sub_categories: subs } = rows[0];
  if (!billable) throw httpError(409, `${label} is retired`);
  if (subs) {
    throw httpError(
      409,
      `${label} has sub-categories, so the bill can't be made under it: choose one of ${subs
        .map((entry) => entry.category.display_label)
        .join(", ")}`,
      { needs_sub_category: true, suggestions: subs },
    );
  }
}

export async function rememberOnProfile(client, patientId, schemeCode, ctx, { replacing } = {}) {
  const { rows } = await client.query(`SELECT scheme_code FROM patients WHERE id = $1 FOR UPDATE`, [
    patientId,
  ]);
  if (!rows.length) return false;
  if (replacing !== undefined && rows[0].scheme_code !== replacing) return false;
  const appointments = await carrySchemeToUpcoming(patientId, schemeCode, client);
  const changed = rows[0].scheme_code !== schemeCode;
  if (!changed && !appointments) return false;
  if (changed) {
    await client.query(`UPDATE patients SET scheme_code = $2, updated_at = NOW() WHERE id = $1`, [
      patientId,
      schemeCode,
    ]);
  }
  await writeAudit(client, {
    entity: "patients",
    entityId: patientId,
    action: "update",
    before: { scheme_code: rows[0].scheme_code },
    after: {
      scheme_code: schemeCode,
      reason: "Saved from the billing counter",
      appointments_updated: appointments,
    },
    ...auditFields(ctx),
  });
  return true;
}

async function assertCategoryCanChange(client, bill) {
  if (!isEditing(bill)) return;
  if (bill.claim_status === "cleared") {
    throw httpError(
      409,
      `${bill.payer_name || "The payer"} has already paid the claim on ${billLabel(bill)}, so its category can't be changed. Undo the claim payment in the CGHS register first`,
      { code: "claim_cleared" },
    );
  }
  const { rows } = await client.query(
    `SELECT bill_no FROM bills
      WHERE original_bill_id = $1 AND bill_type = 'credit_note' AND status <> 'cancelled' LIMIT 1`,
    [bill.id],
  );
  if (rows.length) {
    throw httpError(
      409,
      `${billLabel(bill)} already has credit note ${rows[0].bill_no}, so its category can't be changed`,
      { code: "bill_credited" },
    );
  }
}

async function repriceForCategory(client, bill, ctx) {
  const codes = await billCodes(client, bill.id);
  try {
    return await reprice(client, bill, codes, ctx);
  } catch (error) {
    if (error.code !== TAKEN_ABOVE_BILL || !isEditing(bill)) throw error;
    const { display_label: label } = await categoryRules(client, bill.scheme_code);
    throw httpError(
      409,
      `₹${rupees(error.collected)} has already been collected on ${billLabel(bill)}, but under ${label ?? "General"} it comes to ₹${rupees(error.wanted_payable)}. Refund this bill first, then make a new bill under ${label ?? "General"}`,
      { code: TAKEN_ABOVE_BILL, bill_id: bill.id },
    );
  }
}

export async function setCategory(billId, input, ctx, db = pool) {
  return inTransaction(async (client) => {
    const before = assertEditable(await lockBill(client, billId));
    const editing = isEditing(before);
    const values = {};
    if (hasField(input, "category")) {
      values.scheme_code = cleanCategoryCode(input.category);
      await assertBillable(client, values.scheme_code);
    }
    if (hasField(input, "scheme_ref")) {
      values.scheme_ref_enc = sealNumber(input.scheme_ref, "Card number");
    }
    if (hasField(input, "referral_no")) {
      values.referral_no_enc = sealNumber(input.referral_no, "Referral number");
    }
    if (hasField(input, "referral_doc_id")) {
      values.referral_doc_id = await checkReferralDoc(client, before, input.referral_doc_id);
    }
    if (hasField(input, "referral_no") && !hasField(input, "category")) {
      const followed = cghsSubForReferral(before.scheme_code, Boolean(values.referral_no_enc));
      if (followed && followed !== before.scheme_code) {
        await assertBillable(client, followed);
        values.scheme_code = followed;
      }
    }
    if (!Object.keys(values).length) throw httpError(400, "Nothing to change on this bill");
    if (hasField(values, "scheme_code") && values.scheme_code !== before.scheme_code) {
      await assertCategoryCanChange(client, before);
    }
    const keys = Object.keys(values);
    const { rows } = await client.query(
      `UPDATE bills SET ${keys.map((key, i) => `${key} = $${i + 2}`).join(", ")},
          updated_at = NOW(), updated_by = $${keys.length + 2}
        WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
      [before.id, ...keys.map((key) => values[key]), ctx?.actorId ?? null],
    );
    const saved = await repriceForCategory(client, rows[0], ctx);
    const category = await categoryRules(client, saved.bill.scheme_code);
    const { rows: named } = await client.query(
      `UPDATE bills SET scheme_label = $2, payer_name = $3, updated_at = NOW()
        WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
      [before.id, category.display_label, category.payer_name],
    );
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: before.id,
      action: "update",
      before,
      after: named[0],
      ...auditFields(ctx),
    });
    const remembered =
      hasField(input, "category") && !editing
        ? await rememberOnProfile(client, before.patient_id, values.scheme_code, ctx)
        : false;
    return withLines(client, named[0], {
      codes: await billCodes(client, before.id),
      profile_saved: remembered,
    });
  }, db);
}

const TESTS_ONLY_REASON = "Tests only — Lab";

async function consultationLinesOn(client, billId) {
  const { rows } = await client.query(
    `SELECT l.id, COALESCE(l.doctor_id, i.doctor_id) AS doctor_id
       FROM bill_lines l JOIN service_items i ON i.id = l.service_item_id
      WHERE l.bill_id = $1 AND l.is_live AND i.kind = 'consultation'
      ORDER BY l.line_no`,
    [billId],
  );
  return rows;
}

async function consultationVisitTypeFor(client, bill) {
  const booked = await visitConsultationType(bill.visit_id, client);
  if (booked) return booked;
  const { rows } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM appointments a
                     WHERE a.patient_id = $1 AND a.appointment_date < $2::date
                       AND a.status IN ('completed', 'seen')) AS returning`,
    [bill.patient_id, bill.bill_date],
  );
  return rows[0].returning ? "Follow Up" : "New";
}

async function consultationItemFor(client, doctorId, visitType, bill) {
  const window = await followUpWindowItem(
    { patientId: bill.patient_id, visitDate: bill.bill_date, doctorId },
    client,
  );
  if (window) return window;
  const { rows } = await client.query(
    `SELECT id, name FROM service_items
      WHERE kind = 'consultation' AND is_active AND visit_type = $1
        AND follow_up_within_days IS NULL
        AND (doctor_id = $2 OR doctor_id IS NULL)
      ORDER BY doctor_id IS NULL, id LIMIT 1`,
    [visitType, doctorId],
  );
  return rows[0] ?? null;
}

async function swapConsultationIn(client, bill, to, ctx) {
  const lines = await consultationLinesOn(client, bill.id);
  const going = to.tests_only ? lines : lines.filter((line) => line.doctor_id !== to.id);
  const adds = !to.tests_only && going.length === lines.length;
  const visitType = adds ? await consultationVisitTypeFor(client, bill) : null;
  const item = adds ? await consultationItemFor(client, to.id, visitType, bill) : null;
  if (adds && !item) {
    throw httpError(
      409,
      `${to.name} has no ${visitType} consultation fee yet — add it in Settings → Services first`,
    );
  }
  const reason = to.tests_only
    ? TESTS_ONLY_REASON
    : `Consultant changed to ${doctorLabel(to.name)}`;
  for (const { id } of going) {
    const line = await lineOf(client, bill, id);
    refuseOrderedLineRemoval(line, reason, ctx);
    await dropLineIn(client, bill, line, { removed: true, reason }, ctx);
  }
  if (item) {
    await addLineIn(client, bill, { item_id: item.id, source: "visit", doctor_id: to.id }, ctx);
  } else if (going.length) {
    await reprice(client, bill, await billCodes(client, bill.id), ctx);
  }
}

async function swapPaidConsultationIn(client, bill, to, ctx) {
  try {
    await swapConsultationIn(client, bill, to, ctx);
  } catch (error) {
    if (error.code !== TAKEN_ABOVE_BILL || !isEditing(bill)) throw error;
    const under = to.tests_only ? "without the consultation" : `under ${to.name}`;
    throw httpError(
      409,
      `₹${rupees(error.collected)} has already been collected on ${billLabel(bill)}, but ${under} it comes to ₹${rupees(error.wanted_payable)}. Discard this edit and refund the consultation first, then bill it again`,
      { code: TAKEN_ABOVE_BILL, bill_id: bill.id },
    );
  }
}

export async function setConsultant(billId, input, ctx, db = pool) {
  return inTransaction(async (client) => {
    const before = assertEditable(await lockBill(client, billId));
    const { rows: chosen } = await client.query(
      `SELECT id, name, (id = ${HOSPITAL_ADMIN_ID_SQL}) AS tests_only FROM doctors
        WHERE id = $1 AND role = 'consultant' AND COALESCE(is_active, TRUE)`,
      [Number(input?.consultant_id) || null],
    );
    if (!chosen.length) throw httpError(400, "Choose a consultant for this bill");
    const to = chosen[0];
    if (before.visit_id) await holdConsultation(client, before.visit_id);
    await swapPaidConsultationIn(client, before, to, ctx);
    const { rows } = await client.query(
      `UPDATE bills SET consultant_id = $2, updated_at = NOW(), updated_by = $3
        WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
      [before.id, to.id, ctx?.actorId ?? null],
    );
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: before.id,
      action: "update",
      before,
      after: rows[0],
      ...auditFields(ctx),
    });
    return withLines(client, rows[0], { codes: await billCodes(client, before.id) });
  }, db);
}

export async function consultantsOnBill(client, billId) {
  const { rows } = await client.query(
    `SELECT d.id, COALESCE(d.short_name, d.name) AS name, COALESCE(d.is_chief, FALSE) AS is_chief
       FROM bill_lines l
       JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'consultation'
       JOIN doctors d ON d.id = COALESCE(l.doctor_id, i.doctor_id)
      WHERE l.bill_id = $1 AND l.is_live
      ORDER BY COALESCE(d.is_chief, FALSE) DESC, l.created_at DESC, l.line_no DESC`,
    [billId],
  );
  return rows;
}

export async function consultantFromLines(client, billId, ctx) {
  const before = assertEditable(await lockBill(client, billId));
  const [first] = await consultantsOnBill(client, before.id);
  if (!first && (await consultationLinesOn(client, before.id)).length) return null;
  const { rows } = await client.query(
    `WITH cleared AS (SELECT (to_jsonb(b) - 'consultant_id') AS bill FROM bills b WHERE b.id = $1)
     UPDATE bills SET updated_at = NOW(), updated_by = $3,
            consultant_id = COALESCE($2::int, CASE WHEN status = 'final' THEN
              (SELECT ${BILL_CONSULTANT_SQL("free")}
                 FROM cleared, jsonb_populate_record(NULL::bills, cleared.bill) free) END)
      WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
    [before.id, first?.id ?? null, ctx?.actorId ?? null],
  );
  if (rows[0].consultant_id !== before.consultant_id)
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: before.id,
      action: "update",
      before,
      after: rows[0],
      ...auditFields(ctx),
    });
  return withLines(client, rows[0], { codes: await billCodes(client, before.id) });
}

async function assertCategoryChosen(client, bill) {
  const resolution = await resolutionFor(client, {
    patientId: bill.patient_id,
    appointmentId: bill.appointment_id,
    date: bill.bill_date,
  });
  if (!resolution.needs_sub_category) return;
  if (bill.scheme_code && bill.scheme_code !== resolution.category?.code) return;
  const choices = resolution.suggestions.map((s) => s.category.display_label).join(", ");
  throw httpError(
    409,
    `${resolution.category.display_label} has sub-categories, so choose one before this bill can be made final: ${choices}`,
    { needs_sub_category: true, suggestions: resolution.suggestions },
  );
}

async function recheckCodes(client, bill, codes, ctx) {
  if (!codes.length) return;
  await client.query(
    `SELECT id FROM discount_rules WHERE lower(code) = ANY($1::text[]) ORDER BY id FOR UPDATE`,
    [codes.map((code) => code.toLowerCase())],
  );
  const { rows } = await client.query(`SELECT sex FROM patients WHERE id = $1`, [bill.patient_id]);
  const context = {
    category: bill.scheme_code,
    patient: {
      id: bill.patient_id,
      age: bill.patient_age,
      gender: normalizeGender(rows[0]?.sex),
    },
    date: bill.bill_date,
    role: ctx?.role,
    codesOnBill: 0,
  };
  for (const code of codes) {
    const result = await checkCode(code, null, context, client);
    if (!result.ok) throw httpError(409, result.message, { reason: result.reason, code });
  }
}

export function assertCategoryPapers(category, bill) {
  if (category.requires_referral && !bill.referral_no_enc) {
    throw httpError(409, `${category.display_label} needs the referral number on the bill`);
  }
  if (category.requires_referral_doc && !bill.referral_doc_id) {
    throw httpError(409, `${category.display_label} needs the referral letter attached`);
  }
}

export async function finaliseBill(billId, input, ctx, db = pool) {
  const version = wholeNumber(input?.version, "Version", { min: 0 });
  if (version === undefined) throw httpError(400, "Send the bill's version so nothing is lost");
  const payLater = input?.pay_later === true;
  return inTransaction(async (client) => {
    const bill = assertDraft(await lockBill(client, billId));
    if (bill.version !== version) {
      throw httpError(409, "This bill changed while you were working on it — open it again", {
        version: bill.version,
      });
    }
    const lines = await liveLines(client, bill.id);
    if (!lines.length) throw httpError(409, "This bill has no items on it yet");
    refuseRemovedLines(lines);
    await assertCategoryChosen(client, bill);
    const codes = await billCodes(client, bill.id);
    await recheckCodes(client, bill, codes, ctx);
    const saved = await reprice(client, bill, codes, ctx);
    saved.priced.lines.forEach(assertBillLineBalances);
    const changes = await priceChanges(client, bill, lines, saved.priced);
    if (changes) {
      throw httpError(409, priceChangeText(changes), {
        code: "prices_changed",
        price_changes: changes,
      });
    }
    const unpriced = saved.priced.lines.find((line) => line.price_missing);
    if (unpriced) {
      throw httpError(
        409,
        `${unpriced.item_name} needs this patient's price before the bill can be made final`,
        { code: "price_needed" },
      );
    }
    await refuseReceptionMoney(client, saved.bill);
    const category = await categoryRules(client, saved.bill.scheme_code);
    assertCategoryPapers(category, saved.bill);
    const payable = saved.priced.totals.payable;
    const paid = await takenOn(client, bill.id);
    const settings = await getSettings(client);
    const allowed = category.allow_pay_later ?? settings.allow_pay_later;
    const later = payable > paid && payLater;
    if (payable !== paid && !(payable === 0) && !later) {
      throw httpError(
        409,
        `₹${rupees(payable - paid)} is still to be collected on this bill; take the payment or choose pay later`,
      );
    }
    if (later && !allowed) {
      throw httpError(
        409,
        "Pay later isn't allowed, so this bill must be paid before it is made final",
      );
    }
    if (later) await assertPayLaterRoom(client, bill.patient_id, payable - paid);
    const number = await nextNumber(client, seriesFor("bill"), saved.bill.bill_date, ctx);
    const claimStatus = saved.priced.totals.claim > 0 ? "pending" : "none";
    const gst = Boolean(settings.gst_enabled) || saved.priced.totals.tax > 0;
    const snapshot = (await issuedGstReady(client))
      ? [gst, gst ? settings.gstin : null, gst ? settings.legal_name : null]
      : [];
    const { rows } = await client.query(
      `UPDATE bills
          SET status = 'final', bill_no = $2, series = $3, fy = $4, claim_status = $5,
              pay_later = $6, finalised_by = $7, finalised_at = NOW(),
              consultant_id = ${BILL_CONSULTANT_SQL("bills")},
              ${snapshot.length ? "issued_gst = $8, issued_gstin = $9, issued_legal_name = $10," : ""}
              version = version + 1, updated_at = NOW(), updated_by = $7
        WHERE id = $1
        RETURNING ${BILL_COLUMNS}`,
      [
        bill.id,
        number.number,
        number.series,
        number.fy,
        claimStatus,
        later,
        ctx?.actorId ?? null,
        ...snapshot,
      ],
    );
    await syncMemberships(client, bill.id, ctx);
    await numberBillReceipts(client, rows[0], ctx);
    await settleTestOrders(client, rows[0], ctx);
    await syncLabSteps(client, rows[0].visit_id);
    await addBilledConsult(client, rows[0], ctx);
    await showToPaidDoctors(client, rows[0], ctx);
    if (later) await tickBillingStep(client, rows[0]);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "update",
      before: bill,
      after: rows[0],
      ...auditFields(ctx),
    });
    return withLines(client, rows[0], { codes: await billCodes(client, bill.id) });
  }, db);
}

export async function payAndFinalise(billId, input, ctx, db = pool) {
  return inTransaction(async (client) => {
    const paid = await takePayments(
      billId,
      { version: input?.version, payments: input?.payments },
      ctx,
      client,
    );
    const { rows } = await client.query(`SELECT version FROM bills WHERE id = $1`, [paid.bill_id]);
    return finaliseBill(
      paid.bill_id,
      { version: rows[0].version, pay_later: input?.pay_later === true },
      ctx,
      client,
    );
  }, db);
}

export async function clearHealthrayAndFinalise(billId, input, ctx, db = pool) {
  return inTransaction(async (client) => {
    const paid = await clearInHealthray(
      billId,
      { version: input?.version, paid: input?.paid, splits: input?.splits },
      ctx,
      client,
    );
    if (paid.status !== "draft") return paid;
    const { rows } = await client.query(`SELECT version FROM bills WHERE id = $1`, [paid.bill_id]);
    await finaliseBill(paid.bill_id, { version: rows[0].version }, ctx, client);
    return paid;
  }, db);
}

const HEALTHRAY_ASK = "Choose how the patient paid in HealthRay";

function cleanHealthraySplits(splits) {
  if (!Array.isArray(splits) || splits.length < 2) return null;
  if (splits.length > PAYMENTS_AT_ONCE) {
    throw httpError(400, `A HealthRay payment can be split at most ${PAYMENTS_AT_ONCE} ways`);
  }
  return splits.map((split) => {
    const amount = paise(cleanMoney(split?.amount, "Each part of the split"));
    if (amount <= 0) throw httpError(400, "Each part of the split must be more than ₹0");
    return {
      ...cleanPaidMode(
        { mode: split?.paid_via, reference: split?.reference, upi_app: split?.upi_app },
        HEALTHRAY_ASK,
      ),
      amount,
    };
  });
}

export function clearHealthrayAtDesk(billId, input, ctx, db = pool) {
  const splits = cleanHealthraySplits(input?.splits);
  if (splits) {
    return clearHealthrayAndFinalise(billId, { version: input?.version, splits }, ctx, db);
  }
  const paid = cleanPaidMode(
    { mode: input?.paid_via, reference: input?.reference, upi_app: input?.upi_app },
    HEALTHRAY_ASK,
  );
  return clearHealthrayAndFinalise(billId, { version: input?.version, paid }, ctx, db);
}

export async function cancelBill(billId, input, ctx, db = pool) {
  const reason = cleanReason(input?.reason, "Say why this bill is being cancelled");
  return inTransaction(async (client) => {
    const bill = await lockBill(client, billId);
    if (bill.status === "draft") {
      throw httpError(409, "That bill is still a draft, so remove its lines instead");
    }
    if (bill.bill_type === "credit_note") {
      throw httpError(409, "A credit note can't be cancelled — it stays with the bill it credits");
    }
    if (bill.status === "cancelled") throw httpError(409, "That bill is already cancelled");
    if (bill.claim_status === "cleared") throw httpError(409, "Already paid by CGHS");
    await assertNotEditing(client, bill.id, "cancelling it");
    const { rows: credits } = await client.query(
      `SELECT bill_no FROM bills WHERE original_bill_id = $1 AND status <> 'cancelled'
        ORDER BY created_at LIMIT 1`,
      [bill.id],
    );
    if (credits.length) {
      throw httpError(
        409,
        `${billLabel(bill)} has credit note ${credits[0].bill_no} against it, so it can't be cancelled — refund what is left on it instead`,
      );
    }
    const paid = await takenOn(client, bill.id);
    if (paid > 0) throw httpError(409, "Refunds are not available yet");
    await client.query(
      `UPDATE bill_lines SET is_live = FALSE, updated_at = NOW(), updated_by = $2
        WHERE bill_id = $1 AND is_live`,
      [bill.id, ctx?.actorId ?? null],
    );
    const { rows } = await client.query(
      `UPDATE bills
          SET status = 'cancelled', claim_status = 'none', cancel_reason = $2,
              cancelled_by = $3, cancelled_at = NOW(), version = version + 1,
              updated_at = NOW(), updated_by = $3
        WHERE id = $1
        RETURNING ${BILL_COLUMNS}`,
      [bill.id, reason, ctx?.actorId ?? null],
    );
    await syncMemberships(client, bill.id, ctx);
    await releaseTestOrders(client, bill, ctx);
    await writeAudit(client, {
      entity: SPEC.table,
      entityId: bill.id,
      action: "cancel",
      before: bill,
      after: rows[0],
      ...auditFields(ctx),
    });
    return withLines(client, rows[0]);
  }, db);
}

async function refusePendingRequest(client, bill) {
  const { rows } = await client.query(
    `SELECT id FROM billing_requests WHERE bill_id = $1 AND status = 'pending' LIMIT 1`,
    [bill.id],
  );
  if (rows.length) {
    throw httpError(
      409,
      "A desk request on this draft is waiting for an admin — wait for the answer before deleting it",
    );
  }
}

async function detachRequests(client, bill, ctx) {
  const { rows } = await client.query(
    `UPDATE billing_requests SET bill_id = NULL, updated_at = NOW(), updated_by = $2
      WHERE bill_id = $1
      RETURNING id`,
    [bill.id, ctx?.actorId ?? null],
  );
  for (const row of rows) {
    await writeAudit(client, {
      entity: "billing_requests",
      entityId: row.id,
      action: "update",
      before: { bill_id: bill.id },
      after: { bill_id: null, draft_deleted: true },
      ...auditFields(ctx),
    });
  }
}

async function lockDraftOfVisit(client, id) {
  const { rows: found } = await client.query(`SELECT visit_id FROM bills WHERE id = $1`, [id]);
  if (!found.length) throw httpError(404, "That bill no longer exists");
  const visitId = found[0].visit_id;
  if (visitId) {
    await holdConsultation(client, visitId);
    await client.query(`SELECT id FROM giniflow_visits WHERE id = $1 FOR NO KEY UPDATE`, [visitId]);
    await lockVisitBills(client, visitId);
  }
  const bill = assertDraft(await lockBill(client, id));
  if (bill.bill_type !== "invoice") throw httpError(409, "Only a draft bill can be deleted");
  return bill;
}

async function deleteDraftIn(client, bill, after, ctx) {
  const { rows: ordered } = await client.query(
    `SELECT bill_name FROM bill_lines WHERE bill_id = $1 AND is_live AND source = 'ordered' LIMIT 1`,
    [bill.id],
  );
  if (ordered.length) {
    throw httpError(
      409,
      `${ordered[0].bill_name} was ordered for this patient, so this draft can't be deleted; whoever ordered it or an admin must remove it first`,
    );
  }
  if ((await takenOn(client, bill.id)) > 0) {
    throw httpError(409, "Money was taken on this draft — finalise it or refund it first");
  }
  await refusePendingRequest(client, bill);
  const released = await releaseTestOrders(client, bill, ctx);
  const { rows: lines } = await client.query(
    `SELECT ${LINE_COLUMNS} FROM bill_lines WHERE bill_id = $1 ORDER BY line_no, id FOR UPDATE`,
    [bill.id],
  );
  const lineIds = lines.map((line) => line.id);
  await client.query(`DELETE FROM bill_line_discounts WHERE bill_line_id = ANY($1::uuid[])`, [
    lineIds,
  ]);
  await client.query(`DELETE FROM bill_lines WHERE bill_id = $1`, [bill.id]);
  for (const line of lines) {
    await writeAudit(client, {
      entity: "bill_lines",
      entityId: line.id,
      action: "delete",
      before: line,
      after: { removed: true, ...after },
      ...auditFields(ctx),
    });
  }
  await resettleTestOrders(client, bill, ctx);
  await detachRequests(client, bill, ctx);
  await client.query(`DELETE FROM bills WHERE id = $1`, [bill.id]);
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: bill.id,
    action: "delete",
    before: bill,
    after: { deleted: true, ...after, lines: lines.length },
    ...auditFields(ctx),
  });
  return {
    deleted: true,
    bill_id: bill.id,
    visit_id: bill.visit_id,
    removed: lines.map((line) => line.bill_name),
    released: released.length,
  };
}

export async function deleteDraft(billId, input, ctx, db = pool) {
  const reason = optionalReason(input?.reason, "The reason for deleting this draft");
  const id = cleanUuid(billId, "bill");
  return inTransaction(async (client) => {
    const bill = await lockDraftOfVisit(client, id);
    return deleteDraftIn(client, bill, { reason }, ctx);
  }, db);
}

export async function saveDraft(billId, ctx, db = pool) {
  return inTransaction(async (client) => {
    const bill = assertDraft(await lockBill(client, billId));
    await markDraftSaved(client, bill.id, ctx);
    const { rows } = await client.query(`SELECT ${BILL_COLUMNS} FROM bills WHERE id = $1`, [
      bill.id,
    ]);
    return withLines(client, rows[0], { codes: await billCodes(client, bill.id) });
  }, db);
}

const snapshotKey = (line) =>
  [line.service_item_id, line.source, line.lab_order_id ?? "", line.doctor_id ?? ""].join("|");

const DISCARDED = { discarded: true, reason: "Discarded without saving" };

const SAVED_MANUAL = ["kind", "value", "reason", "by"].map((key) => `manual_discount_${key}`);

const savedManual = (saved) =>
  SAVED_MANUAL.map((column) =>
    column === "manual_discount_value" && saved?.[column] != null
      ? Number(saved[column])
      : (saved?.[column] ?? null),
  );

const sameManual = (line, saved) =>
  JSON.stringify(savedManual(line)) === JSON.stringify(savedManual(saved));

async function restoreManual(client, table, id, saved, ctx) {
  const [kind, value, reason, by] = savedManual(saved);
  await client.query(
    `UPDATE ${table} SET manual_discount_kind = $2, manual_discount_value = $3,
        manual_discount_reason = $4, manual_discount_by = $5,
        manual_discount_at = CASE WHEN $2::text IS NULL THEN NULL ELSE NOW() END,
        updated_at = NOW(), updated_by = $6
      WHERE id = $1`,
    [id, kind, value, reason, by, ctx?.actorId ?? null],
  );
}

async function restoreSavedIn(client, bill, ctx) {
  const { rows: stored } = await client.query(`SELECT saved_snapshot FROM bills WHERE id = $1`, [
    bill.id,
  ]);
  const snapshot = stored[0].saved_snapshot;
  if (!snapshot) return bill;
  await refusePendingRequest(client, bill);
  const wanted = [...snapshot.lines];
  for (const line of await liveLines(client, bill.id)) {
    if (line.source === "ordered") continue;
    const at = wanted.findIndex((kept) => snapshotKey(kept) === snapshotKey(line));
    if (at === -1) {
      await dropLineIn(client, bill, line, { removed: true, ...DISCARDED }, ctx);
      continue;
    }
    const [kept] = wanted.splice(at, 1);
    if (!sameManual(line, kept)) await restoreManual(client, "bill_lines", line.id, kept, ctx);
    if (Number(line.quantity) !== kept.quantity) {
      await client.query(
        `UPDATE bill_lines SET quantity = $2, listed_actual = ROUND($2 * rate, 2),
            updated_at = NOW(), updated_by = $3
          WHERE id = $1`,
        [line.id, kept.quantity, ctx?.actorId ?? null],
      );
    }
    const keptRate = kept.agreed_rate ?? null;
    const lineRate = line.agreed_rate === null ? null : Number(line.agreed_rate);
    if (keptRate !== lineRate) {
      await client.query(
        `UPDATE bill_lines SET agreed_rate = $2,
            agreed_by = CASE WHEN $2::numeric IS NULL THEN NULL ELSE $4::int END,
            agreed_at = CASE WHEN $2::numeric IS NULL THEN NULL ELSE agreed_at END,
            updated_at = NOW(), updated_by = $3
          WHERE id = $1`,
        [line.id, keptRate, ctx?.actorId ?? null, kept.agreed_by ?? null],
      );
    }
  }
  const { header } = snapshot;
  const { rows: restored } = await client.query(
    `UPDATE bills SET scheme_code = $2, scheme_label = $3, payer_name = $4, scheme_ref_enc = $5,
        referral_no_enc = $6, referral_doc_id = $7, updated_at = NOW(), updated_by = $8
      WHERE id = $1 RETURNING ${BILL_COLUMNS}`,
    [
      bill.id,
      header.scheme_code,
      header.scheme_label,
      header.payer_name,
      header.scheme_ref_enc,
      header.referral_no_enc,
      header.referral_doc_id,
      ctx?.actorId ?? null,
    ],
  );
  if (!sameManual(restored[0], header)) {
    await restoreManual(client, "bills", bill.id, header, ctx);
  }
  let current = (await client.query(`SELECT ${BILL_COLUMNS} FROM bills WHERE id = $1`, [bill.id]))
    .rows[0];
  for (const line of wanted) {
    const added = await addLineIn(
      client,
      current,
      {
        item_id: line.service_item_id,
        quantity: line.quantity,
        source: line.source,
        lab_order_id: line.lab_order_id,
        doctor_id: line.doctor_id,
        agreed_rate: line.agreed_rate ?? null,
        agreed_by: line.agreed_by ?? null,
      },
      ctx,
    ).catch((error) => {
      if (error.code === PAID_AT_RECEPTION) return null;
      throw error;
    });
    if (added) {
      current = added.bill;
      if (line.manual_discount_kind) {
        await restoreManual(client, "bill_lines", added.line_id, line, ctx);
      }
    }
  }
  const saved = await reprice(client, current, snapshot.codes, ctx);
  await resettleTestOrders(client, saved.bill, ctx);
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: bill.id,
    action: "update",
    before: bill,
    after: { ...saved.bill, ...DISCARDED },
    ...auditFields(ctx),
  });
  return saved.bill;
}

export async function discardDraft(billId, ctx, db = pool) {
  const id = cleanUuid(billId, "bill");
  return inTransaction(async (client) => {
    const bill = await lockDraftOfVisit(client, id);
    if (!bill.saved_at) return deleteDraftIn(client, bill, DISCARDED, ctx);
    const restored = await restoreSavedIn(client, bill, ctx);
    return withLines(client, restored, { codes: await billCodes(client, bill.id) });
  }, db);
}
