import { patientAgeSql } from "../patientAgeSql.js";
import pool from "../../config/db.js";
import { ROLES } from "../../../shared/permissions.js";
import { writeAudit } from "./audit.js";
import {
  checkRefund,
  cleanRefundMode,
  creditNoteIn,
  FLOOR_CANCEL_WAITING,
  previewCredit,
  readCreditNote,
} from "./creditNotes.js";
import { createItem } from "./serviceItems.js";
import { TEST_MATCHES_SQL } from "./testMatch.js";
import { httpError, inTransaction } from "./transaction.js";
import {
  auditFields,
  cleanDate,
  cleanName,
  cleanMoney,
  hasField,
  INT_MAX,
  lockRow,
  readNumber,
} from "./common.js";
import { publishBillingRequest } from "../giniflow/realtimeBus.js";
import { endVisitAfterRefund } from "./refundVisitExit.js";
import { restoreDepositLegs } from "./payments.js";
import { paise, rupeesFromPaise } from "../../../shared/labPayment.js";
import { creditOf, optionalMoney, OWED_SQL } from "./payLaterCredit.js";
import { urgentCancelReasonLabel } from "../../../shared/testCancelReasons.js";
import { receptionHolds } from "./receptionOrders.js";
import {
  NOTE_REQUIRED_REFUND_REASON,
  REFUND_REASONS,
  REFUND_REASON_VALUES,
  refundReasonLabel,
  refundReasonText,
} from "../../../shared/refundReasons.js";
import { formatDate } from "../../../shared/dateFormat.js";

const COLUMNS = [
  "id",
  "kind",
  "status",
  "reason",
  "reason_code",
  "proposed_name",
  "proposed_group",
  "patient_id",
  "visit_id",
  "bill_id",
  "service_item_id",
  "created_item_id",
  "requested_by",
  "requested_at",
  "decided_by",
  "decided_at",
  "decision_note",
  "refund_lines",
  "requested_mode",
  "approved_mode",
  "mode_reason",
  "credit_note_id",
  "amount",
  "cancel_target",
  "cancel_reason_code",
  "paid_amount",
  "charge_type",
  "charge_value",
  "charge_amount",
];

const SPEC = {
  table: "billing_requests",
  noun: "request",
  columns: `${COLUMNS.join(", ")},
    ${optionalMoney("billing_requests", "approved_amount")} AS approved_amount`,
};

export const KINDS = {
  new_item: "new item",
  repeat_item: "repeat",
  refund: "refund",
  deposit_refund: "deposit refund",
  test_cancel: "test cancellation",
  report_release: "report release",
  credit_limit: "pay later limit",
};

export const SEPARATE_TAB_KINDS_SQL = "r.kind NOT IN ('test_cancel', 'report_release')";
const PRICE_FIELDS = ["base_price", "price", "rate", "amount", "mrp", "discount"];
export const TEXT_MAX = 1000;
const LIST_LIMIT = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanUuid(value, label) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(text)) throw httpError(400, `Choose a valid ${label}`);
  return text.toLowerCase();
}

function cleanOptionalUuid(value, label) {
  if (value === undefined || value === null || value === "") return null;
  return cleanUuid(value, label);
}

function cleanWholeId(value, label) {
  const message = `Choose a valid ${label}`;
  const id = readNumber(value, message);
  if (id === undefined || !Number.isInteger(id) || id <= 0 || id > INT_MAX) {
    throw httpError(400, message);
  }
  return id;
}

const cleanItemId = (value) => cleanWholeId(value, "item");

function cleanText(value, label, { required }) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) {
    if (required) throw httpError(400, label);
    return null;
  }
  if (text.length > TEXT_MAX) throw httpError(400, `${label} — keep it under ${TEXT_MAX} letters`);
  return text;
}

const cleanReason = (value) =>
  cleanText(value, "Say why this is needed, so the admin can answer", { required: true });

const cleanNote = (value, required) =>
  cleanText(value, "Write a note saying why, so the desk knows", { required });

function refusePrice(input) {
  const named = PRICE_FIELDS.filter((key) => hasField(input, key));
  if (!named.length) return;
  throw httpError(
    400,
    `A request can't carry a price (${named.join(", ")}) — the admin sets the price when the item is created`,
  );
}

function actorOf(ctx, doing) {
  const id = ctx?.actorId ?? null;
  if (!id) throw httpError(401, `Sign in again to ${doing}`);
  return id;
}

const person = (id, name) => (id === null || id === undefined ? null : { id, name });

const shape = (row) =>
  row && {
    id: row.id,
    kind: row.kind,
    status: row.status,
    reason: row.reason,
    proposed_name: row.proposed_name,
    proposed_group: row.proposed_group,
    visit_id: row.visit_id,
    bill_id: row.bill_id,
    bill_no: row.bill_no ?? null,
    patient: row.patient_id
      ? {
          id: row.patient_id,
          name: row.patient_name ?? null,
          file_no: row.patient_file_no ?? null,
          age: row.patient_age ?? null,
          sex: row.patient_sex ?? null,
        }
      : null,
    item: row.service_item_id
      ? { id: row.service_item_id, code: row.item_code ?? null, name: row.item_name ?? null }
      : null,
    created_item: row.created_item_id
      ? {
          id: row.created_item_id,
          code: row.created_item_code ?? null,
          name: row.created_item_name ?? null,
        }
      : null,
    requested_by: person(row.requested_by, row.requested_by_name ?? null),
    requested_at: row.requested_at,
    decided_by: person(row.decided_by, row.decided_by_name ?? null),
    decided_at: row.decided_at ?? null,
    decision_note: row.decision_note ?? null,
    visit_date: row.visit_date ?? null,
    usable: Boolean(row.usable),
    used_on: row.used_line_id
      ? { line_id: row.used_line_id, bill_id: row.used_bill_id, bill_no: row.used_bill_no ?? null }
      : null,
    refund:
      row.kind === "refund"
        ? {
            lines: row.refund_lines,
            reason_code: row.reason_code ?? null,
            reason_label: row.reason_code ? refundReasonLabel(row.reason_code) : null,
            requested_mode: row.requested_mode,
            approved_mode: row.approved_mode ?? null,
            mode_reason: row.mode_reason ?? null,
            credit_note: row.credit_note_id
              ? {
                  id: row.credit_note_id,
                  bill_no: row.credit_note_no ?? null,
                  payable: paise(row.credit_note_payable),
                  refunded: paise(row.credit_note_refunded),
                }
              : null,
          }
        : null,
    deposit_refund:
      row.kind === "deposit_refund"
        ? {
            amount: paise(row.amount),
            requested_mode: row.requested_mode,
            approved_mode: row.approved_mode ?? null,
            mode_reason: row.mode_reason ?? null,
            balance: paise(row.deposit_balance ?? 0),
          }
        : null,
    credit_limit:
      row.kind === "credit_limit"
        ? {
            asked: paise(row.amount),
            approved: row.approved_amount === null ? null : paise(row.approved_amount),
            standard: row.pay_later_limit === null ? null : paise(row.pay_later_limit),
            owed: paise(row.pay_later_owed ?? 0),
          }
        : null,
    test_cancel:
      row.kind === "test_cancel"
        ? {
            target: row.cancel_target,
            reason_code: row.cancel_reason_code,
            reason_label: urgentCancelReasonLabel(row.cancel_reason_code),
            paid: row.paid_amount === null ? null : paise(row.paid_amount),
            charge_type: row.charge_type ?? null,
            charge_value: row.charge_value === null ? null : Number(row.charge_value),
            charge: row.charge_amount === null ? null : paise(row.charge_amount),
            credit_note: row.credit_note_id
              ? {
                  id: row.credit_note_id,
                  bill_no: row.credit_note_no ?? null,
                  payable: paise(row.credit_note_payable),
                  refunded: paise(row.credit_note_refunded),
                }
              : null,
          }
        : null,
  };

const LIST_SQL = `
  SELECT ${COLUMNS.map((c) => `r.${c}`).join(", ")},
         ${optionalMoney("r", "approved_amount")} AS approved_amount,
         p.name AS patient_name, p.file_no AS patient_file_no, ${patientAgeSql("p")} AS patient_age,
         p.sex AS patient_sex,
         i.code AS item_code, i.name AS item_name,
         ci.code AS created_item_code, ci.name AS created_item_name,
         b.bill_no, cn.bill_no AS credit_note_no, cn.patient_payable AS credit_note_payable,
         cn.paid_amount AS credit_note_refunded,
         rq.name AS requested_by_name, dq.name AS decided_by_name,
         l.id AS used_line_id, l.bill_id AS used_bill_id, ub.bill_no AS used_bill_no,
         v.visit_date::text AS visit_date,
         (SELECT da.balance FROM deposit_accounts da WHERE da.patient_id = r.patient_id)
           AS deposit_balance,
         CASE WHEN r.kind = 'credit_limit' THEN ${OWED_SQL("r.patient_id")} END AS pay_later_owed,
         (SELECT ${optionalMoney("bs", "pay_later_limit")} FROM billing_settings bs) AS pay_later_limit,
         (r.kind IN ('new_item', 'repeat_item') AND r.status = 'approved'
          AND l.id IS NULL)
           AS usable
    FROM billing_requests r
    LEFT JOIN patients p ON p.id = r.patient_id
    LEFT JOIN giniflow_visits v ON v.id = r.visit_id
    LEFT JOIN service_items i ON i.id = r.service_item_id
    LEFT JOIN service_items ci ON ci.id = r.created_item_id
    LEFT JOIN bills b ON b.id = r.bill_id
    LEFT JOIN bills cn ON cn.id = r.credit_note_id
    LEFT JOIN doctors rq ON rq.id = r.requested_by
    LEFT JOIN doctors dq ON dq.id = r.decided_by
    LEFT JOIN bill_lines l ON l.repeat_request_id = r.id
    LEFT JOIN bills ub ON ub.id = l.bill_id`;

function cleanLimit(value) {
  const limit = readNumber(value, "Limit must be a whole number");
  if (limit === undefined) return LIST_LIMIT;
  if (!Number.isInteger(limit) || limit <= 0) throw httpError(400, "Limit must be a whole number");
  return Math.min(limit, LIST_LIMIT);
}

export const STATUSES = ["pending", "approved", "rejected", "used", "withdrawn"];

function cleanStatuses(value) {
  if (value === undefined || value === null || value === "") return null;
  const wanted = Array.isArray(value) ? value : [value];
  const unknown = wanted.filter((s) => !STATUSES.includes(s));
  if (unknown.length) {
    throw httpError(400, `Status must be from: ${STATUSES.join(", ")}`);
  }
  return wanted;
}

export async function listRequests(filters = {}, db = pool) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };
  const statuses = cleanStatuses(filters.status);
  if (statuses) add("r.status = ANY(?)", statuses);
  if (filters.requestedBy !== undefined && filters.requestedBy !== null) {
    add("r.requested_by = ?", cleanWholeId(filters.requestedBy, "user"));
  }
  if (filters.visitId) add("r.visit_id = ?", cleanUuid(filters.visitId, "visit"));
  if (filters.billId) add("r.bill_id = ?", cleanUuid(filters.billId, "bill"));
  if (filters.kind) {
    if (!KINDS[filters.kind]) {
      throw httpError(400, `Kind must be one of: ${Object.keys(KINDS).join(", ")}`);
    }
    add("r.kind = ?", filters.kind);
  } else {
    where.push(SEPARATE_TAB_KINDS_SQL);
  }
  params.push(cleanLimit(filters.limit));
  const { rows } = await db.query(
    `${LIST_SQL}
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY r.requested_at ${filters.newestFirst ? "DESC" : "ASC"}, r.id
     LIMIT $${params.length}`,
    params,
  );
  return withRefundPreviews(rows.map(shape), db);
}

export async function refundPreviewOf(request, db) {
  try {
    const preview = await previewCredit(
      request.bill_id,
      { lines: request.refund.lines, mode: request.refund.requested_mode },
      db,
    );
    return { preview, preview_error: null };
  } catch (error) {
    if (!Number.isInteger(error?.status) || error.status >= 500) throw error;
    return { preview: null, preview_error: error.message };
  }
}

export const SEARCH_KINDS = ["refund", "deposit_refund", "new_item", "repeat_item", "credit_limit"];
const SEARCH_LIMIT = 20;
const SEARCH_LIMIT_MAX = 100;
const SEARCH_TEXT_MAX = 100;
const ASKED_DAY_SQL = "(r.requested_at AT TIME ZONE 'Asia/Kolkata')::date";

function cleanSearchPage(value, fallback, max) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw httpError(400, "Page and limit must be whole numbers");
  return Math.min(n, max);
}

export function askedDayFilters(filters, add) {
  const from = cleanDate(filters.from, "From");
  const to = cleanDate(filters.to, "To");
  if (from && to && from > to) throw httpError(400, "From must be on or before To");
  if (from) add(`${ASKED_DAY_SQL} >= ?::date`, from);
  if (to) add(`${ASKED_DAY_SQL} <= ?::date`, to);
  return { from, to };
}

export async function olderWaitingCount(db, kindSql, { from, to }) {
  if (!from && !to) return 0;
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM billing_requests r
      WHERE r.status = 'pending' AND ${kindSql}
        AND NOT (${ASKED_DAY_SQL} BETWEEN COALESCE($1::date, '-infinity'::date)
                                     AND COALESCE($2::date, 'infinity'::date))`,
    [from, to],
  );
  return rows[0].n;
}

export async function searchRequests(filters = {}, db = pool) {
  const where = [SEPARATE_TAB_KINDS_SQL];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };
  if (filters.status) {
    if (!STATUSES.includes(filters.status)) {
      throw httpError(400, `Status must be from: ${STATUSES.join(", ")}`);
    }
    add("r.status = ?", filters.status);
  }
  if (filters.kind) {
    if (!SEARCH_KINDS.includes(filters.kind)) {
      throw httpError(400, `Kind must be one of: ${SEARCH_KINDS.join(", ")}`);
    }
    add("r.kind = ?", filters.kind);
  }
  const range = askedDayFilters(filters, add);
  const q = typeof filters.q === "string" ? filters.q.trim() : "";
  if (q.length > SEARCH_TEXT_MAX) {
    throw httpError(400, `Keep the search under ${SEARCH_TEXT_MAX} letters`);
  }
  if (q.length >= 2) {
    add(
      `(p.name ILIKE ? OR p.file_no ILIKE ? OR b.bill_no ILIKE ? OR i.name ILIKE ?
        OR r.proposed_name ILIKE ?)`,
      `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
    );
  }
  const limit = cleanSearchPage(filters.limit, SEARCH_LIMIT, SEARCH_LIMIT_MAX);
  const page = cleanSearchPage(filters.page, 1, 100000);
  const filtered = `${LIST_SQL} WHERE ${where.join(" AND ")}`;
  const { rows: counted } = await db.query(
    `SELECT COUNT(*)::int AS n FROM (${filtered}) found`,
    params,
  );
  const dated = filtered.replace("SELECT ", `SELECT ${ASKED_DAY_SQL}::text AS asked_day, `);
  const { rows } = await db.query(
    `SELECT found.* FROM (${dated}) found
     ORDER BY found.asked_day DESC,
              CASE WHEN found.status = 'pending' THEN 0 ELSE 1 END,
              CASE WHEN found.status = 'pending' THEN found.requested_at END ASC,
              found.requested_at DESC, found.id
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, (page - 1) * limit],
  );
  const shaped = await withRefundPreviews(
    rows.map((row) => ({ ...shape(row), day: row.asked_day })),
    db,
  );
  const { rows: days } = await db.query(
    `SELECT found.asked_day AS day, COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE found.status = 'pending')::int AS waiting
       FROM (${dated}) found
      WHERE found.asked_day = ANY($${params.length + 1}::text[])
      GROUP BY 1 ORDER BY 1 DESC`,
    [...params, [...new Set(rows.map((row) => row.asked_day))]],
  );
  return {
    rows: shaped,
    days,
    total: counted[0].n,
    page,
    limit,
    olderWaiting: await olderWaitingCount(db, SEPARATE_TAB_KINDS_SQL, range),
  };
}

async function withRefundPreviews(requests, db) {
  const shown = [];
  for (const request of requests) {
    if (request?.kind !== "refund" || request.status !== "pending") {
      shown.push(request);
      continue;
    }
    shown.push({
      ...request,
      refund: { ...request.refund, ...(await refundPreviewOf(request, db)) },
    });
  }
  return shown;
}

export async function listPendingRequests(db = pool) {
  return listRequests({ status: "pending" }, db);
}

export const visitRepeatRequests = (visitId, db = pool) =>
  listRequests({ visitId, kind: "repeat_item" }, db);

export async function listMyRequests(filters = {}, ctx, db = pool) {
  return listRequests(
    { ...filters, requestedBy: actorOf(ctx, "see your requests"), newestFirst: true },
    db,
  );
}

export async function announceRequest(action, requestId, db = pool) {
  if (!requestId || joinedToCaller(db)) return;
  try {
    announce(action, await getRequest(requestId, db), db);
  } catch (e) {
    console.warn("[billing requests] live update not sent:", action, requestId, e?.message);
  }
}

export const announceUsed = (requestId, db = pool) => announceRequest("used", requestId, db);

export async function readRequestIn(db, id) {
  const { rows } = await db.query(`${LIST_SQL} WHERE r.id = $1`, [id]);
  return rows.length ? shape(rows[0]) : null;
}

export const lockRequest = (client, id) => lockRow(client, SPEC, cleanUuid(id, "request"));

export async function getRequest(id, db = pool) {
  const { rows } = await db.query(`${LIST_SQL} WHERE r.id = $1`, [cleanUuid(id, "request")]);
  if (!rows.length) throw httpError(404, "That request no longer exists");
  return (await withRefundPreviews([shape(rows[0])], db))[0];
}

async function readVisit(client, visitId) {
  const { rows } = await client.query(
    `SELECT id, patient_id FROM giniflow_visits WHERE id = $1 FOR SHARE`,
    [visitId],
  );
  if (!rows.length) throw httpError(404, "That visit no longer exists");
  return rows[0];
}

async function readBill(client, billId, visitId) {
  if (!billId) return null;
  const { rows } = await client.query(
    `SELECT id, visit_id, status, bill_no FROM bills WHERE id = $1 FOR SHARE`,
    [billId],
  );
  if (!rows.length) throw httpError(404, "That bill no longer exists");
  if (visitId && rows[0].visit_id !== visitId) {
    throw httpError(409, "That bill belongs to another visit");
  }
  return rows[0];
}

async function readItem(client, itemId) {
  const { rows } = await client.query(
    `SELECT id, code, name, is_active FROM service_items WHERE id = $1 FOR SHARE`,
    [itemId],
  );
  if (!rows.length) throw httpError(404, "That item doesn't exist");
  return rows[0];
}

export async function liveLineFor(client, { visitId, serviceItemId }) {
  const { rows } = await client.query(
    `SELECT l.id, l.bill_id, l.bill_name, b.bill_no, b.status AS bill_status
       FROM bill_lines l JOIN bills b ON b.id = l.bill_id
      WHERE l.visit_id = $1 AND l.service_item_id = $2 AND l.is_live
      ORDER BY l.created_at, l.id
      LIMIT 1`,
    [visitId, serviceItemId],
  );
  return rows[0] ?? null;
}

export async function alreadyChargedFor(client, { visitId, serviceItemId }) {
  const line = await liveLineFor(client, { visitId, serviceItemId });
  if (line) return line;
  const { rows } = await client.query(`SELECT test_catalog_id FROM service_items WHERE id = $1`, [
    serviceItemId,
  ]);
  const held = await receptionHolds(client, { visitId, catalogId: rows[0]?.test_catalog_id });
  return held ? { bill_id: null, paid_at_reception: true, lab_order_id: held.lab_order_id } : null;
}

export async function repeatApprovalFor(client, { visitId, serviceItemId }) {
  const { rows } = await client.query(
    `SELECT r.id, r.reason, r.decided_at
       FROM billing_requests r
       LEFT JOIN bill_lines l ON l.repeat_request_id = r.id
      WHERE r.kind = 'repeat_item' AND r.status = 'approved'
        AND r.visit_id = $1 AND r.service_item_id = $2 AND l.id IS NULL
      ORDER BY r.decided_at, r.id
      LIMIT 1`,
    [visitId, serviceItemId],
  );
  return rows[0] ?? null;
}

const billLabel = (bill) => (bill?.bill_no ? `bill ${bill.bill_no}` : "this visit's draft bill");

export async function insertRequest(client, values, ctx) {
  const keys = Object.keys(values);
  const { rows } = await client.query(
    `INSERT INTO billing_requests (${keys.join(", ")}, created_by, updated_by)
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}, $${keys.length + 1}, $${keys.length + 1})
     RETURNING id`,
    [...keys.map((k) => values[k]), ctx?.actorId ?? null],
  );
  return rows[0].id;
}

export async function finishCreate(client, id, ctx) {
  const { rows } = await client.query(`${LIST_SQL} WHERE r.id = $1`, [id]);
  const request = shape(rows[0]);
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: id,
    action: "create",
    after: request,
    ...auditFields(ctx),
  });
  return request;
}

export const requestEvent = (action, request) => ({
  kind: "billing_request",
  action,
  date: request.visit_date ?? null,
  requestId: request.id,
  requestKind: request.kind,
  status: request.status,
  visitId: request.visit_id,
  billId: request.bill_id,
  itemId: request.item?.id ?? null,
  createdItemId: request.created_item?.id ?? null,
});

const joinedToCaller = (db) => typeof db?.release === "function";

function announce(action, request, db) {
  if (joinedToCaller(db)) return;
  try {
    publishBillingRequest(requestEvent(action, request)).catch((e) =>
      console.warn("[billing requests] live update not sent:", action, request?.id, e?.message),
    );
  } catch (e) {
    console.warn("[billing requests] live update not sent:", action, request?.id, e?.message);
  }
}

export async function createNewItemRequest(input, ctx, db = pool) {
  refusePrice(input);
  const actorId = actorOf(ctx, "send a request");
  const values = {
    kind: "new_item",
    proposed_name: cleanName(input?.proposed_name),
    proposed_group: cleanText(input?.proposed_group, "Group hint", { required: false }),
    reason: cleanReason(input?.reason),
    visit_id: cleanOptionalUuid(input?.visit_id, "visit"),
    bill_id: cleanOptionalUuid(input?.bill_id, "bill"),
    patient_id: null,
    requested_by: actorId,
  };
  const request = await inTransaction(async (client) => {
    if (values.visit_id) values.patient_id = (await readVisit(client, values.visit_id)).patient_id;
    await readBill(client, values.bill_id, values.visit_id);
    const id = await insertRequest(client, values, ctx);
    return finishCreate(client, id, ctx);
  }, db);
  announce("created", request, db);
  return request;
}

export async function createRepeatRequest(input, ctx, db = pool) {
  refusePrice(input);
  const actorId = actorOf(ctx, "send a request");
  const serviceItemId = cleanItemId(input?.service_item_id);
  const visitId = cleanUuid(input?.visit_id, "visit");
  const billId = cleanOptionalUuid(input?.bill_id, "bill");
  const reason = cleanReason(input?.reason);
  const request = await inTransaction(async (client) => {
    const visit = await readVisit(client, visitId);
    const bill = await readBill(client, billId, visitId);
    const item = await readItem(client, serviceItemId);
    const line = await alreadyChargedFor(client, { visitId, serviceItemId });
    if (!line) {
      throw httpError(
        409,
        `That item isn't on this visit's bill yet, so it doesn't need an approval — add ${item.name} to the bill as usual`,
      );
    }
    const waiting = await client.query(
      `SELECT id FROM billing_requests
        WHERE kind = 'repeat_item' AND status = 'pending'
          AND visit_id = $1 AND service_item_id = $2
        LIMIT 1`,
      [visitId, serviceItemId],
    );
    if (waiting.rows.length) {
      throw httpError(409, `${item.name} is already waiting for an admin's answer on this visit`);
    }
    const approval = await repeatApprovalFor(client, { visitId, serviceItemId });
    if (approval) {
      throw httpError(
        409,
        `An admin has already approved billing ${item.name} again on this visit — add it to the bill`,
      );
    }
    const id = await insertRequest(
      client,
      {
        kind: "repeat_item",
        service_item_id: serviceItemId,
        patient_id: visit.patient_id,
        visit_id: visitId,
        bill_id: bill ? bill.id : line.bill_id,
        reason,
        requested_by: actorId,
      },
      ctx,
    );
    return finishCreate(client, id, ctx);
  }, db);
  announce("created", request, db);
  return request;
}

const BILLED_AGAIN_AT_COUNTER = "Billed again at the counter after the already-billed warning";

export async function confirmRepeatAtCounter(client, { visitId, serviceItemId, billId }, ctx) {
  const actorId = actorOf(ctx, "bill an item again");
  const { rows: waiting } = await client.query(
    `SELECT id FROM billing_requests
      WHERE kind = 'repeat_item' AND status = 'pending'
        AND visit_id = $1 AND service_item_id = $2
      ORDER BY requested_at, id
      LIMIT 1`,
    [visitId, serviceItemId],
  );
  let id = waiting[0]?.id;
  if (!id) {
    const visit = await readVisit(client, visitId);
    id = await insertRequest(
      client,
      {
        kind: "repeat_item",
        service_item_id: serviceItemId,
        patient_id: visit.patient_id,
        visit_id: visitId,
        bill_id: billId,
        reason: BILLED_AGAIN_AT_COUNTER,
        requested_by: actorId,
      },
      ctx,
    );
    await finishCreate(client, id, ctx);
  }
  const before = await lockRow(client, SPEC, id);
  checkPending(before);
  const after = await decide(
    client,
    id,
    { status: "approved", note: BILLED_AGAIN_AT_COUNTER },
    ctx,
  );
  await audit(client, { id, action: "approve", before, after, ctx });
  return { id };
}

const CANCELLED_REPEATS_SQL = `
  WITH live AS (
    SELECT t.test_name, o.created_at
      FROM giniflow_lab_orders o
      JOIN giniflow_lab_order_tests t ON t.lab_order_id = o.id
     WHERE o.visit_id = $1 AND o.urgency = 'today'
       AND o.sample_status <> 'cancelled' AND t.status <> 'cancelled'),
  matched AS (${TEST_MATCHES_SQL("ARRAY(SELECT test_name FROM live)")})
  SELECT r.id
    FROM billing_requests r
    JOIN bills b ON b.id = r.bill_id
    JOIN service_items si ON si.id = r.service_item_id
   WHERE r.visit_id = $1 AND r.kind = 'repeat_item' AND r.status IN ('pending', 'approved')
     AND NOT EXISTS (SELECT 1 FROM bill_lines l WHERE l.repeat_request_id = r.id)
     AND NOT EXISTS (SELECT 1 FROM live v JOIN matched m ON m.test_name = v.test_name
                      WHERE m.catalog_id = si.test_catalog_id AND v.created_at > b.finalised_at)
   FOR UPDATE OF r`;

export async function withdrawCancelledRepeats(client, visitId, ctx) {
  const { rows } = await client.query(CANCELLED_REPEATS_SQL, [visitId]);
  for (const { id } of rows) {
    const before = await lockRow(client, SPEC, id);
    const after = await decide(
      client,
      id,
      { status: "withdrawn", note: "The test ordered again was cancelled" },
      ctx,
    );
    await audit(client, { id, action: "cancel", before, after, ctx });
  }
  return rows.map((row) => row.id);
}

export async function raiseOrderRepeat(
  client,
  { visitId, serviceItemId, labOrderId, billId, reason },
  ctx,
) {
  const { rows: open } = await client.query(
    `SELECT r.id FROM billing_requests r
      WHERE r.kind = 'repeat_item' AND r.visit_id = $1 AND r.service_item_id = $2
        AND ((r.status IN ('pending', 'approved')
              AND NOT EXISTS (SELECT 1 FROM bill_lines l WHERE l.repeat_request_id = r.id))
          OR (r.status = 'rejected'
              AND r.requested_at >= (SELECT o.created_at FROM giniflow_lab_orders o
                                      WHERE o.id::text = $3::text)))
      LIMIT 1`,
    [visitId, serviceItemId, labOrderId ?? null],
  );
  if (open.length) return null;
  const visit = await readVisit(client, visitId);
  const id = await insertRequest(
    client,
    {
      kind: "repeat_item",
      service_item_id: serviceItemId,
      patient_id: visit.patient_id,
      visit_id: visitId,
      bill_id: billId,
      reason,
      requested_by: ctx?.actorId ?? null,
    },
    ctx,
  );
  return finishCreate(client, id, ctx);
}

async function refundWaiting(client, billId) {
  const { rows } = await client.query(
    `SELECT id FROM billing_requests WHERE kind = 'refund' AND status = 'pending' AND bill_id = $1
      LIMIT 1`,
    [billId],
  );
  return rows[0] ?? null;
}

const refundWaitingError = (bill) =>
  httpError(409, `A refund on ${billLabel(bill)} is already waiting for an admin's answer`, {
    code: "refund_waiting",
  });

export function cleanRefundReason(input) {
  const code = typeof input?.reason_code === "string" ? input.reason_code.trim() : "";
  if (!code) throw httpError(400, "Choose why the money is going back");
  if (!REFUND_REASON_VALUES.includes(code)) {
    throw httpError(
      400,
      `The reason must be one of: ${REFUND_REASONS.map((r) => r.label).join(", ")}`,
    );
  }
  const note = cleanText(input?.note ?? input?.reason, "The note", { required: false });
  if (code === NOTE_REQUIRED_REFUND_REASON && !note) {
    throw httpError(400, "Write the reason when you choose Other");
  }
  return { code, note, reason: refundReasonText(code, note) };
}

export async function createRefundRequest(input, ctx, db = pool) {
  refusePrice(input);
  const actorId = ctx?.system ? null : actorOf(ctx, "ask for a refund");
  const billId = cleanUuid(input?.bill_id, "bill");
  const { code: reasonCode, reason } = cleanRefundReason(input);
  const requestedMode = cleanRefundMode(input?.requested_mode);
  const request = await inTransaction(async (client) => {
    const checked = await checkRefund(client, billId, input);
    const bill = checked.bill;
    if (await refundWaiting(client, bill.id)) throw refundWaitingError(bill);
    await client.query("SAVEPOINT billing_refund_request");
    let id;
    try {
      id = await insertRequest(
        client,
        {
          kind: "refund",
          patient_id: bill.patient_id,
          visit_id: bill.visit_id,
          bill_id: bill.id,
          refund_lines: JSON.stringify(checked.refund_lines),
          requested_mode: requestedMode,
          reason,
          reason_code: reasonCode,
          requested_by: actorId,
        },
        ctx,
      );
    } catch (error) {
      if (error.code !== "23505") throw error;
      await client.query("ROLLBACK TO SAVEPOINT billing_refund_request");
      throw refundWaitingError(bill);
    }
    await client.query("RELEASE SAVEPOINT billing_refund_request");
    return finishCreate(client, id, ctx);
  }, db);
  announce("created", request, db);
  return request;
}

const REFUNDABLE_LINES_SQL = `
  SELECT l.id, l.bill_id
    FROM bill_lines l JOIN bills b ON b.id = l.bill_id
   WHERE b.bill_type = 'invoice' AND b.status = 'final'
     AND (l.id = ANY($1::uuid[])
          OR (l.lab_order_id = $2::uuid AND ($3::int[] IS NULL OR l.service_item_id = ANY($3::int[]))))
     AND l.quantity > COALESCE((SELECT SUM(x.quantity) FROM bill_lines x
                                 WHERE x.credited_line_id = l.id), 0)
   ORDER BY l.line_no, l.id`;

export async function requestLineRefund(input, ctx, db = pool) {
  const lineIds = Array.isArray(input?.line_ids)
    ? input.line_ids.map((id) => cleanUuid(id, "line"))
    : [];
  const orderId = cleanOptionalUuid(input?.lab_order_id, "test order");
  const itemIds = Array.isArray(input?.service_item_ids)
    ? input.service_item_ids.map(cleanItemId)
    : null;
  if (!lineIds.length && !orderId) {
    throw httpError(400, "Name the bill lines or the test order to refund");
  }
  const { rows } = await db.query(REFUNDABLE_LINES_SQL, [lineIds, orderId, itemIds]);
  if (!rows.length) {
    throw httpError(409, "Nothing on a final bill is left to refund for that", {
      code: "nothing_to_refund",
    });
  }
  const billIds = [...new Set(rows.map((row) => row.bill_id))];
  if (billIds.length > 1) {
    throw httpError(409, "Those lines are on different bills — ask for each bill's refund", {
      code: "several_bills",
      bill_id: billIds,
    });
  }
  return createRefundRequest(
    {
      bill_id: billIds[0],
      lines: rows.map((row) => ({
        line_id: row.id,
        ...(input?.quantities?.[row.id] ? { quantity: input.quantities[row.id] } : {}),
      })),
      reason_code: input?.reason_code,
      note: input?.note,
      requested_mode: input?.requested_mode,
    },
    ctx,
    db,
  );
}

const rupeesText = (amount) =>
  `₹${(amount / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function raisedMessage(billNo, preview) {
  const { due } = preview.refund;
  if (due > 0) {
    return `Refund request raised for ${rupeesText(due)} on bill ${billNo} — waiting for admin approval`;
  }
  return `Refund request raised on bill ${billNo} — ${rupeesText(preview.totals.payable)} comes off what is still owed, waiting for admin approval`;
}

async function waitingOn(client, bill, lineIds) {
  const { rows } = await client.query(
    `SELECT id, refund_lines FROM billing_requests
      WHERE kind = 'refund' AND status = 'pending' AND bill_id = $1
      LIMIT 1`,
    [bill.bill_id],
  );
  if (!rows.length) return null;
  const asked = new Set((rows[0].refund_lines || []).map((line) => line.line_id));
  const leftOut = lineIds.filter((id) => !asked.has(id) || bill.quantities?.[id]);
  const included = !leftOut.length;
  return {
    leftOut,
    status: included ? "included" : "waiting",
    request_id: rows[0].id,
    bill_id: bill.bill_id,
    bill_no: bill.bill_no,
    message: included
      ? `This test is already in the refund request waiting on bill ${bill.bill_no}`
      : `A refund request on bill ${bill.bill_no} is already waiting — ask the admin to include this test`,
  };
}

async function approveCancelRefund(client, requestId, note, ctx) {
  const before = await lockRow(client, SPEC, requestId);
  await approveRefund(client, before, {}, note, ctx);
  const { rows } = await client.query(`${LIST_SQL} WHERE r.id = $1`, [requestId]);
  await audit(client, { id: requestId, action: "approve", before, after: shape(rows[0]), ctx });
}

function approvedMessage(billNo, preview) {
  const { due } = preview.refund;
  return due > 0
    ? `${rupeesText(due)} on bill ${billNo} is ready to pay back at reception`
    : `${rupeesText(preview.totals.payable)} comes off what is still owed on bill ${billNo}`;
}

export async function refundCancelledTest(
  { lines, reasonCode, note, approve = false },
  ctx,
  client,
) {
  const byBill = new Map();
  for (const line of lines || []) {
    const bill = byBill.get(line.bill_id) ?? { bill_id: line.bill_id, bill_no: line.bill_no };
    bill.line_ids = [...(bill.line_ids ?? []), line.line_id];
    if (line.quantity) bill.quantities = { ...bill.quantities, [line.line_id]: line.quantity };
    byBill.set(line.bill_id, bill);
  }
  const outcomes = [];
  const leftWaiting = async (waiting) => {
    const { leftOut, ...outcome } = waiting;
    for (const lineId of leftOut) {
      await writeAudit(client, {
        entity: "bill_lines",
        entityId: lineId,
        action: "update",
        after: {
          [FLOOR_CANCEL_WAITING]: waiting.request_id,
          refund_reason_code: reasonCode,
          refund_note: note ?? null,
        },
        ...auditFields(ctx),
      });
    }
    outcomes.push(outcome);
  };
  for (const bill of byBill.values()) {
    const waiting = await waitingOn(client, bill, bill.line_ids);
    if (waiting) {
      await leftWaiting(waiting);
      continue;
    }
    let request;
    try {
      request = await requestLineRefund(
        {
          line_ids: bill.line_ids,
          quantities: bill.quantities,
          reason_code: reasonCode,
          note,
        },
        ctx,
        client,
      );
    } catch (error) {
      if (error.code !== "refund_waiting") throw error;
      await leftWaiting(await waitingOn(client, bill, bill.line_ids));
      continue;
    }
    const preview = await previewCredit(
      request.bill_id,
      { lines: request.refund.lines, mode: request.refund.requested_mode },
      client,
    );
    if (approve) await approveCancelRefund(client, request.id, note, ctx);
    outcomes.push({
      status: approve ? "approved" : "raised",
      request_id: request.id,
      bill_id: request.bill_id,
      bill_no: request.bill_no,
      amount: preview.totals.payable,
      due: preview.refund.due,
      message: (approve ? approvedMessage : raisedMessage)(request.bill_no, preview),
    });
  }
  return outcomes;
}

function cleanModeChange(before, input) {
  const approvedMode = cleanRefundMode(input?.approved_mode ?? before.requested_mode);
  if (approvedMode === before.requested_mode) return { approvedMode, modeReason: null };
  const modeReason = cleanText(
    input?.mode_reason,
    "Say why the money goes back another way than the desk asked",
    { required: true },
  );
  return { approvedMode, modeReason };
}

async function approveRefund(client, before, input, note, ctx) {
  const { approvedMode, modeReason } = cleanModeChange(before, input);
  const made = await creditNoteIn(
    client,
    {
      billId: before.bill_id,
      lines: before.refund_lines,
      adminReason: note,
      requestId: before.id,
      releaseDoneTests: input?.release_done_tests === true,
    },
    ctx,
  );
  await client.query(
    `UPDATE billing_requests
        SET status = 'approved', decision_note = $2, approved_mode = $3, mode_reason = $4,
            credit_note_id = $5, decided_by = $6, decided_at = NOW(), updated_at = NOW(),
            updated_by = $6
      WHERE id = $1`,
    [before.id, note, approvedMode, modeReason, made.credit_note_id, ctx?.actorId ?? null],
  );
  const kept = await restoreDepositLegs(client, made.credit_note_id, ctx);
  return { ...made, kept_as_deposit: kept };
}

const DEPOSIT_PAY_MODES = ["cash", "card", "upi"];

async function approveDepositRefund(client, before, input, note, ctx) {
  if (before.requested_by && before.requested_by === ctx.actorId && ctx.role !== ROLES.ADMIN) {
    throw httpError(
      409,
      "A deposit refund needs a second person — someone other than the one who asked, or an admin, must approve it",
    );
  }
  const approvedMode = String(input?.approved_mode ?? before.requested_mode).toLowerCase();
  if (!DEPOSIT_PAY_MODES.includes(approvedMode)) {
    throw httpError(400, "A deposit is paid back by cash, card or UPI");
  }
  const modeReason =
    approvedMode === before.requested_mode
      ? null
      : cleanText(
          input?.mode_reason,
          "Say why the money goes back another way than the desk asked",
          {
            required: true,
          },
        );
  const { rows } = await client.query(
    `SELECT balance FROM deposit_accounts WHERE patient_id = $1 FOR UPDATE`,
    [before.patient_id],
  );
  if (paise(rows[0]?.balance ?? 0) < paise(before.amount)) {
    throw httpError(409, "The deposit no longer holds this amount, so it can't be paid back");
  }
  await client.query(
    `UPDATE billing_requests
        SET status = 'approved', decision_note = $2, approved_mode = $3, mode_reason = $4,
            decided_by = $5, decided_at = NOW(), updated_at = NOW(), updated_by = $5
      WHERE id = $1`,
    [before.id, note, approvedMode, modeReason, ctx.actorId],
  );
}

async function approveCreditLimit(client, before, input, note, ctx) {
  if (before.requested_by && before.requested_by === ctx.actorId && ctx.role !== ROLES.ADMIN) {
    throw httpError(
      409,
      "A higher limit needs a second person — someone other than the one who asked, or an admin, must approve it",
    );
  }
  const amount = cleanMoney(input?.approved_amount ?? Number(before.amount), "The new limit");
  const { standard } = await creditOf(client, before.patient_id);
  if (paise(amount) <= (standard ?? 0)) {
    throw httpError(
      400,
      `The new limit must be more than the usual ₹${rupeesFromPaise(standard ?? 0).toLocaleString("en-IN")} — reject the request instead`,
    );
  }
  await client.query(
    `UPDATE billing_requests
        SET status = 'approved', decision_note = $2, approved_amount = $3,
            decided_by = $4, decided_at = NOW(), updated_at = NOW(), updated_by = $4
      WHERE id = $1`,
    [before.id, note, amount, ctx.actorId],
  );
}

const DECIDED = {
  approved: "approved",
  rejected: "rejected",
  used: "approved and used",
  withdrawn: "withdrawn",
};

function refuseTestCancel(before) {
  if (before.kind === "report_release") {
    throw httpError(409, "Answer report releases from the Report release tab");
  }
  if (before.kind !== "test_cancel") return;
  throw httpError(409, "Answer test cancellations from the Test cancellations tab");
}

export function checkPending(before) {
  if (before.status === "pending") return;
  const when = before.decided_at ? ` on ${formatDate(before.decided_at)}` : "";
  throw httpError(409, `That request was already ${DECIDED[before.status]}${when}`);
}

async function decide(client, id, { status, note, createdItemId = null }, ctx) {
  const { rows } = await client.query(
    `UPDATE billing_requests
        SET status = $2, decision_note = $3, created_item_id = COALESCE($4, created_item_id),
            decided_by = $5, decided_at = NOW(), updated_at = NOW(), updated_by = $5
      WHERE id = $1
      RETURNING id`,
    [id, status, note, createdItemId, ctx?.actorId ?? null],
  );
  if (!rows.length) throw httpError(404, "That request no longer exists");
  const listed = await client.query(`${LIST_SQL} WHERE r.id = $1`, [id]);
  return shape(listed.rows[0]);
}

export async function audit(client, { id, action, before, after, ctx }) {
  await writeAudit(client, {
    entity: SPEC.table,
    entityId: id,
    action,
    before,
    after,
    ...auditFields(ctx),
  });
}

export async function approveRequest(id, input, ctx, db = pool) {
  const requestId = cleanUuid(id, "request");
  const actorId = actorOf(ctx, "answer a request");
  const note = cleanNote(input?.note, false);
  const request = await inTransaction(async (client) => {
    const before = await lockRow(client, SPEC, requestId);
    refuseTestCancel(before);
    checkPending(before);
    let createdItemId = null;
    if (before.kind === "deposit_refund" || before.kind === "credit_limit") {
      const answer = before.kind === "credit_limit" ? approveCreditLimit : approveDepositRefund;
      await answer(client, before, input, note, { ...ctx, actorId });
      const listed = await client.query(`${LIST_SQL} WHERE r.id = $1`, [requestId]);
      const after = shape(listed.rows[0]);
      await audit(client, { id: requestId, action: "approve", before, after, ctx });
      return after;
    }
    if (before.kind === "refund") {
      const made = await approveRefund(client, before, input, note, { ...ctx, actorId });
      const listed = await client.query(`${LIST_SQL} WHERE r.id = $1`, [requestId]);
      const after = shape(listed.rows[0]);
      await audit(client, { id: requestId, action: "approve", before, after, ctx });
      return {
        ...after,
        credit_note: await readCreditNote(made.credit_note_id, client),
        released_orders: made.released,
      };
    }
    if (before.kind === "new_item") {
      const item = await createItem(
        { name: before.proposed_name, ...(input?.item ?? {}) },
        { ...ctx, actorId },
        client,
      );
      createdItemId = item.id;
    } else {
      const line = await alreadyChargedFor(client, {
        visitId: before.visit_id,
        serviceItemId: before.service_item_id,
      });
      if (!line) {
        throw httpError(
          409,
          "That item is no longer on this visit's bill or paid at reception, so there is nothing to bill again",
        );
      }
    }
    const after = await decide(client, requestId, { status: "approved", note, createdItemId }, ctx);
    await audit(client, { id: requestId, action: "approve", before, after, ctx });
    return after;
  }, db);
  announce("approved", request, db);
  if (request.kind !== "refund" || joinedToCaller(db)) return request;
  return { ...request, visit_left: await endVisitAfterRefund(request, { ...ctx, actorId }, db) };
}

export async function withdrawRequestIn(client, id, note, ctx) {
  const before = await lockRow(client, SPEC, cleanUuid(id, "request"));
  checkPending(before);
  const after = await decide(client, before.id, { status: "withdrawn", note }, ctx);
  await audit(client, { id: before.id, action: "cancel", before, after, ctx });
  return after;
}

export async function rejectRequest(id, input, ctx, db = pool) {
  const requestId = cleanUuid(id, "request");
  actorOf(ctx, "answer a request");
  const note = cleanNote(input?.note, true);
  const request = await inTransaction(async (client) => {
    const before = await lockRow(client, SPEC, requestId);
    refuseTestCancel(before);
    checkPending(before);
    const after = await decide(client, requestId, { status: "rejected", note }, ctx);
    await audit(client, { id: requestId, action: "reject", before, after, ctx });
    return after;
  }, db);
  announce("rejected", request, db);
  return request;
}

export async function useRepeatApproval(id, { visitId, serviceItemId }, ctx, db = pool) {
  const requestId = cleanUuid(id, "approval");
  const wantedVisit = cleanUuid(visitId, "visit");
  const wantedItem = cleanItemId(serviceItemId);
  const used = await inTransaction(async (client) => {
    const before = await lockRow(client, SPEC, requestId);
    if (before.kind !== "repeat_item") {
      throw httpError(409, "That approval is for a new item, not for billing an item again");
    }
    if (before.status === "pending") {
      throw httpError(409, "An admin hasn't answered that request yet");
    }
    if (before.status === "rejected") {
      throw httpError(409, "That request was rejected, so the item can't be billed again");
    }
    if (before.status === "used") {
      const line = await client.query(
        `SELECT b.bill_no FROM bill_lines l LEFT JOIN bills b ON b.id = l.bill_id
          WHERE l.repeat_request_id = $1 LIMIT 1`,
        [requestId],
      );
      throw httpError(
        409,
        `That approval has already been used on ${billLabel(line.rows[0])} — one approval allows one extra line`,
      );
    }
    if (before.visit_id !== wantedVisit) {
      throw httpError(409, "That approval was given for another visit");
    }
    if (before.service_item_id !== wantedItem) {
      throw httpError(409, "That approval was given for another item");
    }
    const taken = await client.query(
      `SELECT id FROM bill_lines WHERE repeat_request_id = $1 LIMIT 1`,
      [requestId],
    );
    if (taken.rows.length) {
      throw httpError(
        409,
        "That approval has already been used — one approval allows one extra line",
      );
    }
    const { rowCount } = await client.query(
      `UPDATE billing_requests
          SET status = 'used', updated_at = NOW(), updated_by = $2
        WHERE id = $1 AND status = 'approved'`,
      [requestId, ctx?.actorId ?? null],
    );
    if (!rowCount) {
      throw httpError(
        409,
        "That approval has already been used — one approval allows one extra line",
      );
    }
    const listed = await client.query(`${LIST_SQL} WHERE r.id = $1`, [requestId]);
    const after = shape(listed.rows[0]);
    await audit(client, { id: requestId, action: "update", before, after, ctx });
    return after;
  }, db);
  announce("used", used, db);
  return used;
}
