import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import {
  BILLING_ROLES,
  COLLECTION_KINDS,
  COLLECTIONS_PAGE_SIZE,
  DEPOSIT_MODE,
  HEALTHRAY_MODE,
  PREPAID_MODE,
} from "../../../shared/billingVocab.js";
import { CAPABILITIES, hasAnyCapability } from "../../../shared/permissions.js";
import { TAKE_MODES } from "./cashShifts.js";
import { indiaToday } from "./categoryResolver.js";
import { likePattern } from "./common.js";
import { DUE_MONEY, DUE_OUTSTANDING, PENDING_DUES } from "./dues.js";
import { PAY_LATER_DUES, PAY_LATER_RECEIVED } from "./payLaterCredit.js";
import { IST } from "./reportsFilters.js";
import { cleanStaffFilters, endOf, startOf } from "./staffDashboard.js";
import { httpError } from "./transaction.js";

const OUTSIDE_SCRIBE = [HEALTHRAY_MODE, PREPAID_MODE].map((mode) => `'${mode}'`).join(", ");

const moneySql = (staff) => `
  SELECT 'hospital' AS source, m.id::text AS id, m.received_at,
         (m.received_at AT TIME ZONE '${IST}')::date::text AS day,
         m.mode, m.upi_app, m.reference, m.receipt_no, m.direction, m.amount,
         m.voided_at, m.voided_by, m.received_by, m.bill_id, b.bill_no,
         COALESCE(b.patient_id, m.deposit_patient_id) AS patient_id,
         ${PAY_LATER_RECEIVED} AS later
    FROM payments m
    LEFT JOIN bills b ON b.id = m.bill_id
   WHERE m.received_at >= ${startOf("$1")} AND m.received_at < ${endOf("$2")}
     AND m.mode NOT IN (${OUTSIDE_SCRIBE})${staff ? " AND m.received_by = $3" : ""}
  UNION ALL
  SELECT 'pharmacy', p.id::text, p.received_at,
         (p.received_at AT TIME ZONE '${IST}')::date::text,
         p.mode, p.upi_app, p.reference, p.receipt_no, p.direction, p.amount,
         NULL::timestamptz, NULL::int, p.received_by, p.bill_id, pb.bill_no,
         COALESCE(pb.patient_id, p.patient_id), FALSE
    FROM pharmacy_payments p
    LEFT JOIN pharmacy_bills pb ON pb.id = p.bill_id
   WHERE p.received_at >= ${startOf("$1")} AND p.received_at < ${endOf("$2")}${
     staff ? " AND p.received_by = $3" : ""
   }`;

const duesSql = (staff) => `
  SELECT CASE WHEN b.status = 'final' AND b.pay_later THEN 'credit' ELSE 'due' END AS source,
         b.id::text AS id, COALESCE(b.finalised_at, b.created_at) AS received_at,
         b.bill_date::text AS day, 'none' AS mode, NULL AS upi_app, NULL AS reference,
         NULL AS receipt_no, 'due' AS direction, ${DUE_OUTSTANDING} AS amount,
         NULL::timestamptz AS voided_at, NULL::int AS voided_by, COALESCE(b.finalised_by, b.created_by) AS received_by,
         b.id AS bill_id, b.bill_no, b.patient_id, FALSE AS later
    FROM bills b ${DUE_MONEY}
   WHERE ((${PAY_LATER_DUES}) OR (${PENDING_DUES})) AND b.bill_date BETWEEN $1::date AND $2::date${
     staff ? " AND COALESCE(b.finalised_by, b.created_by) = $3" : ""
   }`;

const groupKey = (row) => `${row.patient_id ?? "none"}-${row.day}`;

const baseParams = ({ from, to, staff }) => (staff ? [from, to, staff] : [from, to]);

const COUNTED = `m.voided_at IS NULL AND m.mode <> '${DEPOSIT_MODE}'`;
const sumWhere = (condition) =>
  `COALESCE(SUM(m.amount) FILTER (WHERE ${COUNTED} AND ${condition}), 0)`;

const DEPOSIT_TAKEN = `m.source = 'hospital' AND m.bill_id IS NULL AND m.direction = 'in'`;
const DEPOSIT_USED = `m.source = 'hospital' AND m.mode = '${DEPOSIT_MODE}' AND m.direction = 'in'`;
const KEPT_AS_DEPOSIT = `m.source = 'hospital' AND m.mode = '${DEPOSIT_MODE}' AND m.direction = 'out'`;

const FIGURES = [
  ...TAKE_MODES.map((mode) => [mode, sumWhere(`m.direction = 'in' AND m.mode = '${mode}'`)]),
  ["refunded", sumWhere("m.direction = 'out'")],
  [
    "from_deposit",
    `COALESCE(SUM(m.amount) FILTER (WHERE m.voided_at IS NULL AND m.direction = 'in'
                                      AND m.mode = '${DEPOSIT_MODE}'), 0)`,
  ],
  ["deposits_taken", sumWhere(DEPOSIT_TAKEN)],
  [
    "kept_as_deposit",
    `COALESCE(SUM(m.amount) FILTER (WHERE m.voided_at IS NULL AND ${KEPT_AS_DEPOSIT}), 0)`,
  ],
  ["due", "COALESCE(SUM(m.amount) FILTER (WHERE m.source = 'due'), 0)"],
  ["pay_later_credit", "COALESCE(SUM(m.amount) FILTER (WHERE m.source = 'credit'), 0)"],
  ["pay_later_received", sumWhere("m.later")],
];

const KIND_SQL = {
  ...Object.fromEntries(
    TAKE_MODES.map((mode) => [
      mode,
      `m.mode = '${mode}' AND m.direction = 'in' AND m.voided_at IS NULL`,
    ]),
  ),
  refund: `m.direction = 'out' AND ${COUNTED}`,
  due: "m.source = 'due'",
  pay_later: "m.source = 'credit' OR (m.later AND m.voided_at IS NULL)",
  deposit: `m.voided_at IS NULL AND ((${DEPOSIT_TAKEN}) OR (${DEPOSIT_USED}) OR (${KEPT_AS_DEPOSIT}))`,
  pharmacy: "m.source = 'pharmacy'",
  voided: "m.voided_at IS NOT NULL",
};

const figuresOf = (row, prefix = "") => {
  const figures = Object.fromEntries(FIGURES.map(([key]) => [key, paise(row[`${prefix}${key}`])]));
  const taken = TAKE_MODES.reduce((sum, mode) => sum + figures[mode], 0);
  return { ...figures, net: taken - figures.refunded };
};

const DEPOSIT_FIGURES = ["deposits_taken", "deposits_used", "kept_as_deposit"];

const blankTotals = () => ({
  taken: Object.fromEntries(TAKE_MODES.map((mode) => [mode, 0])),
  paid_back: Object.fromEntries(TAKE_MODES.map((mode) => [mode, 0])),
  refunded: 0,
  net: 0,
  due: 0,
  pay_later_credit: 0,
  pay_later_received: 0,
  deposits_taken: 0,
  deposits_used: 0,
  kept_as_deposit: 0,
});

function addMoney(totals, row) {
  const amount = paise(row.amount);
  if (row.direction === "in") {
    totals.taken[row.mode] += amount;
    totals.net += amount;
    if (row.later) totals.pay_later_received += amount;
    return;
  }
  totals.paid_back[row.mode] += amount;
  totals.refunded += amount;
  totals.net -= amount;
}

async function totalsFor(filters, db) {
  const params = baseParams(filters);
  const { rows } = await db.query(
    `WITH money AS (${moneySql(filters.staff)})
     SELECT m.received_by, u.name, m.mode, m.upi_app, m.direction, m.later,
            SUM(m.amount) AS amount, COUNT(*) AS n
       FROM money m LEFT JOIN doctors u ON u.id = m.received_by
      WHERE ${COUNTED}
      GROUP BY m.received_by, u.name, m.mode, m.upi_app, m.direction, m.later`,
    params,
  );
  const patients = await db.query(
    `WITH money AS (${moneySql(filters.staff)})
     SELECT m.received_by, GROUPING(m.received_by) AS rolled, COUNT(DISTINCT m.patient_id) AS n
       FROM money m WHERE ${COUNTED}
      GROUP BY GROUPING SETS ((m.received_by), ())`,
    params,
  );
  const dues = await db.query(
    `WITH due AS (${duesSql(filters.staff)})
     SELECT d.received_by, u.name, d.source, SUM(d.amount) AS amount
       FROM due d LEFT JOIN doctors u ON u.id = d.received_by
      GROUP BY d.received_by, u.name, d.source`,
    params,
  );
  const moves = await db.query(
    `WITH money AS (${moneySql(filters.staff)})
     SELECT m.received_by, u.name,
            COALESCE(SUM(m.amount) FILTER (WHERE ${DEPOSIT_TAKEN}), 0) AS deposits_taken,
            COALESCE(SUM(m.amount) FILTER (WHERE ${DEPOSIT_USED}), 0) AS deposits_used,
            COALESCE(SUM(m.amount) FILTER (WHERE ${KEPT_AS_DEPOSIT}), 0) AS kept_as_deposit
       FROM money m LEFT JOIN doctors u ON u.id = m.received_by
      WHERE ${KIND_SQL.deposit}
      GROUP BY m.received_by, u.name`,
    params,
  );
  const total = { ...blankTotals(), payments: 0, refunds: 0, patients: 0 };
  const apps = new Map();
  const people = new Map();
  const personOf = (row) => {
    const id = row.received_by ?? null;
    if (!people.has(id)) {
      people.set(id, { id, name: row.name ?? "Not recorded", patients: 0, ...blankTotals() });
    }
    return people.get(id);
  };
  for (const row of dues.rows) {
    const figure = row.source === "due" ? "due" : "pay_later_credit";
    total[figure] += paise(row.amount);
    personOf(row)[figure] += paise(row.amount);
  }
  for (const row of moves.rows) {
    for (const figure of DEPOSIT_FIGURES) {
      total[figure] += paise(row[figure]);
      personOf(row)[figure] += paise(row[figure]);
    }
  }
  for (const row of rows) {
    addMoney(total, row);
    addMoney(personOf(row), row);
    total[row.direction === "in" ? "payments" : "refunds"] += Number(row.n);
    if (row.mode === "upi") {
      const signed = row.direction === "in" ? paise(row.amount) : -paise(row.amount);
      apps.set(row.upi_app, (apps.get(row.upi_app) ?? 0) + signed);
    }
  }
  for (const row of patients.rows) {
    if (Number(row.rolled) === 1) total.patients = Number(row.n);
    else if (people.has(row.received_by)) people.get(row.received_by).patients = Number(row.n);
  }
  return {
    total: {
      ...total,
      upi_apps: [...apps].map(([app, amount]) => ({ app, amount })),
    },
    people: [...people.values()].sort((a, b) => b.net - a.net || a.name.localeCompare(b.name)),
  };
}

async function patientPage(filters, { q, kind, page, pageSize }, db) {
  const params = baseParams(filters);
  const bind = (value) => {
    params.push(value);
    return `$${params.length}`;
  };
  const having = [];
  if (kind) having.push(`BOOL_OR(${KIND_SQL[kind]})`);
  if (q) {
    const text = bind(likePattern(q));
    having.push(`(p.name ILIKE ${text} OR p.file_no ILIKE ${text} OR p.phone ILIKE ${text}
      OR BOOL_OR(m.receipt_no ILIKE ${text} OR m.bill_no ILIKE ${text} OR m.reference ILIKE ${text}))`);
  }
  const { rows } = await db.query(
    `WITH money AS (${moneySql(filters.staff)} UNION ALL ${duesSql(filters.staff)}),
     grouped AS (
       SELECT m.patient_id, m.day, p.name, p.file_no, MAX(m.received_at) AS last_at,
              ${FIGURES.map(([key, sql]) => `${sql} AS ${key}`).join(",\n              ")}
         FROM money m LEFT JOIN patients p ON p.id = m.patient_id
        GROUP BY m.patient_id, m.day, p.name, p.file_no, p.phone
        ${having.length ? `HAVING ${having.join(" AND ")}` : ""}
     ),
     summed AS (
       SELECT COUNT(*) AS found,
              ${FIGURES.map(([key]) => `COALESCE(SUM(${key}), 0) AS all_${key}`).join(", ")}
         FROM grouped
     ),
     shown AS (
       SELECT * FROM grouped ORDER BY day DESC, last_at DESC, patient_id
        LIMIT ${bind(pageSize)} OFFSET ${bind((page - 1) * pageSize)}
     )
     SELECT s.*, g.* FROM summed s LEFT JOIN shown g ON TRUE
      ORDER BY g.day DESC, g.last_at DESC, g.patient_id`,
    params,
  );
  return {
    found: Number(rows[0].found),
    totals: figuresOf(rows[0], "all_"),
    groups: rows
      .filter((row) => row.day)
      .map((row) => ({
        key: groupKey(row),
        patient_id: row.patient_id,
        day: row.day,
        name: row.name,
        file_no: row.file_no,
        ...figuresOf(row),
      })),
  };
}

async function receiptsFor(filters, groups, db) {
  const params = baseParams(filters);
  const at = params.length;
  params.push(
    groups.map((group) => group.patient_id),
    groups.map((group) => group.day),
  );
  const { rows } = await db.query(
    `WITH money AS (${moneySql(filters.staff)})
     SELECT m.*, u.name AS taken_by, v.name AS voided_by_name
       FROM money m
       JOIN UNNEST($${at + 1}::int[], $${at + 2}::text[]) AS w(patient_id, day)
         ON w.patient_id IS NOT DISTINCT FROM m.patient_id AND w.day = m.day
       LEFT JOIN doctors u ON u.id = m.received_by
       LEFT JOIN doctors v ON v.id = m.voided_by
      ORDER BY m.received_at, m.id`,
    params,
  );
  return rows;
}

async function duesFor(filters, groups, db) {
  const params = baseParams(filters);
  const at = params.length;
  params.push(
    groups.map((group) => group.patient_id),
    groups.map((group) => group.day),
  );
  const { rows } = await db.query(
    `WITH due AS (${duesSql(filters.staff)})
     SELECT d.source, d.bill_id, d.patient_id, d.day
       FROM due d
       JOIN UNNEST($${at + 1}::int[], $${at + 2}::text[]) AS w(patient_id, day)
         ON w.patient_id = d.patient_id AND w.day = d.day
      ORDER BY d.received_at, d.id`,
    params,
  );
  return rows;
}

const idsFrom = (rows, source) => [
  ...new Set(rows.filter((row) => row.source === source && row.bill_id).map((row) => row.bill_id)),
];

async function hospitalBills(ids, db) {
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT 'hospital' AS source, b.id, b.bill_no, b.bill_type, b.status, b.visit_id,
            b.bill_date::text AS bill_date, b.patient_payable AS payable, b.paid_amount AS paid,
            b.discount_amount AS discount, b.pay_later,
            COALESCE((SELECT json_agg(json_build_object('name', g.name, 'amount', g.amount)
                                      ORDER BY g.amount DESC, g.name)
                        FROM (SELECT COALESCE(d.code, r.name, 'Manual discount') AS name,
                                     SUM(d.amount) AS amount
                                FROM bill_line_discounts d
                                JOIN bill_lines l ON l.id = d.bill_line_id
                                LEFT JOIN discount_rules r ON r.id = d.rule_id
                               WHERE l.bill_id = b.id AND (l.is_live OR b.status <> 'draft')
                               GROUP BY 1) g), '[]') AS discounts,
            COALESCE((SELECT json_agg(json_build_object(
                        'name', l.bill_name, 'quantity', l.quantity, 'actual', l.actual_amount,
                        'discount', l.discount, 'payable', l.patient_payable) ORDER BY l.line_no)
                        FROM bill_lines l
                       WHERE l.bill_id = b.id AND (l.is_live OR b.status <> 'draft')), '[]') AS items
       FROM bills b WHERE b.id = ANY($1::uuid[])`,
    [ids],
  );
  return rows;
}

async function pharmacyBills(ids, db) {
  if (!ids.length) return [];
  const { rows } = await db.query(
    `SELECT 'pharmacy' AS source, b.id, b.bill_no, b.bill_type, b.status, NULL AS visit_id,
            b.bill_date::text AS bill_date, b.net_amount AS payable, b.paid_amount AS paid,
            b.discount_amount AS discount,
            CASE WHEN b.discount_amount > 0
                 THEN json_build_array(json_build_object('name', 'Pharmacy discount',
                                                         'amount', b.discount_amount))
                 ELSE '[]' END AS discounts,
            COALESCE((SELECT json_agg(json_build_object(
                        'name', l.medicine_name, 'quantity', l.qty_units, 'actual', l.total,
                        'discount', 0, 'payable', l.total) ORDER BY l.line_no)
                        FROM pharmacy_bill_lines l WHERE l.bill_id = b.id), '[]') AS items
       FROM pharmacy_bills b WHERE b.id = ANY($1::uuid[])`,
    [ids],
  );
  return rows;
}

const receiptOf = (row) => ({
  id: row.id,
  source: row.source,
  at: row.received_at,
  receipt_no: row.receipt_no,
  bill_id: row.bill_id,
  bill_no: row.bill_no,
  mode: row.mode,
  upi_app: row.upi_app,
  reference: row.reference,
  direction: row.direction,
  amount: paise(row.amount),
  taken_by: row.taken_by,
  voided: Boolean(row.voided_at),
  voided_by: row.voided_by_name,
  pay_later: Boolean(row.later),
});

function billOf(bill, receipts) {
  const here = receipts
    .filter((row) => row.bill_id === bill.id && row.direction === "in" && !row.voided)
    .reduce((sum, row) => sum + row.amount, 0);
  const creditNote = bill.bill_type === "credit_note";
  return {
    id: bill.id,
    source: bill.source,
    bill_no: bill.bill_no,
    status: bill.status,
    credit_note: creditNote,
    visit_id: bill.visit_id,
    pay_later: Boolean(bill.pay_later),
    bill_date: bill.bill_date,
    payable: paise(bill.payable),
    discount: paise(bill.discount),
    discounts: bill.discounts.map(({ name, amount }) => ({ name, amount: paise(amount) })),
    paid_elsewhere: creditNote ? 0 : Math.max(0, paise(bill.paid) - here),
    due: creditNote ? 0 : Math.max(0, paise(bill.payable) - paise(bill.paid)),
    items: bill.items.map((item) => ({
      name: item.name,
      quantity: Number(item.quantity),
      actual: paise(item.actual),
      discount: paise(item.discount),
      payable: paise(item.payable),
    })),
  };
}

async function withDetails(filters, groups, db) {
  if (!groups.length) return [];
  const [rows, dues] = await Promise.all([
    receiptsFor(filters, groups, db),
    duesFor(filters, groups, db),
  ]);
  const [hospital, pharmacy] = await Promise.all([
    hospitalBills(
      [...new Set([...idsFrom(rows, "hospital"), ...dues.map((row) => row.bill_id)])],
      db,
    ),
    pharmacyBills(idsFrom(rows, "pharmacy"), db),
  ]);
  const billById = new Map([...hospital, ...pharmacy].map((bill) => [bill.id, bill]));
  const byGroup = new Map(groups.map((group) => [group.key, []]));
  for (const row of rows) byGroup.get(groupKey(row)).push(receiptOf(row));
  const dueBills = new Map(groups.map((group) => [group.key, []]));
  for (const row of dues) dueBills.get(groupKey(row)).push(row.bill_id);
  return groups.map((group) => {
    const receipts = byGroup.get(group.key);
    const billIds = [
      ...new Set([
        ...receipts.map((row) => row.bill_id).filter(Boolean),
        ...dueBills.get(group.key),
      ]),
    ];
    return {
      ...group,
      taken_by: [...new Set(receipts.map((row) => row.taken_by ?? "Not recorded"))],
      has_pharmacy: receipts.some((row) => row.source === "pharmacy"),
      receipts,
      bills: billIds
        .filter((id) => billById.has(id))
        .map((id) => billOf(billById.get(id), receipts)),
    };
  });
}

async function staffChoices(filters, db) {
  const { rows } = await db.query(
    `SELECT u.id, u.name FROM doctors u
      WHERE (u.role = ANY($3::text[]) AND u.is_active IS NOT FALSE)
         OR u.id IN (SELECT m.received_by FROM (${moneySql(null)}) m)
      ORDER BY u.name`,
    [filters.from, filters.to, BILLING_ROLES],
  );
  return rows;
}

function scopeOf(input, ctx) {
  if (!ctx?.actorId) throw httpError(401, "Sign in again to see your collections");
  if (hasAnyCapability(ctx.role, CAPABILITIES.BILLING_REPORTS)) {
    return { seesAll: true, staff: input.staff };
  }
  if (input.staff && Number(input.staff) !== ctx.actorId) {
    throw httpError(403, "You can see only the payments you took");
  }
  return { seesAll: false, staff: ctx.actorId };
}

export async function shiftCollections(
  input = {},
  ctx,
  db = pool,
  { today = indiaToday(), pageSize = COLLECTIONS_PAGE_SIZE } = {},
) {
  const { seesAll, staff } = scopeOf(input, ctx);
  const filters = cleanStaffFilters({ from: input.from, to: input.to, staff }, today);
  const kind = COLLECTION_KINDS.includes(input.kind) ? input.kind : "";
  const q = String(input.q ?? "").trim();
  const page = Math.max(1, Number(input.page) || 1);

  const [totals, list] = await Promise.all([
    totalsFor(filters, db),
    patientPage(filters, { q, kind, page, pageSize }, db),
  ]);
  const [rows, choices] = await Promise.all([
    withDetails(filters, list.groups, db),
    seesAll ? staffChoices(filters, db) : [],
  ]);
  return {
    today,
    filters: { ...filters, q, kind },
    sees_all: seesAll,
    staff_choices: choices,
    total: totals.total,
    by_staff: seesAll && !filters.staff ? totals.people : [],
    patients: {
      rows,
      totals: list.totals,
      total: list.found,
      page,
      page_size: pageSize,
    },
  };
}
