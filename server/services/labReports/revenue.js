import {
  CATEGORY,
  col,
  FINAL,
  LINE_COLUMNS,
  LINE_CONSULTANT,
  LINES_FROM,
  NAMED,
  section,
  SIGN,
} from "../billing/reports.js";
import { periodOf, reportScope } from "../billing/reportsFilters.js";
import { PATIENT_SEARCH_SQL, patientSearchParams } from "../giniflow/stepSql.js";
import { PHONE_DIGITS } from "../../../shared/phone.js";

const LAB_LINES_FROM = `${LINES_FROM}
  JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'test'
  JOIN giniflow_test_catalog tc ON tc.id = i.test_catalog_id AND tc.category <> 'machine'`;

const PHONE_SEARCH_MIN = 4;

const phoneDigitsOf = (raw, digits) =>
  /\p{L}/u.test(raw) || digits.length < PHONE_SEARCH_MIN ? "" : digits.slice(-PHONE_DIGITS);

function labScope(filters) {
  const scope = reportScope(filters, LINE_COLUMNS);
  if (!filters.q) return scope;
  const { raw, term, digits } = patientSearchParams(filters.q);
  const matches = PATIENT_SEARCH_SQL("p", scope.bind(term), scope.bind(phoneDigitsOf(raw, digits)));
  return {
    ...scope,
    sql: `${scope.sql} AND b.patient_id IN (SELECT p.id FROM patients p WHERE ${matches})`,
  };
}

const NET = `l.actual_amount - l.discount + l.cgst + l.sgst`;

const AMOUNTS = `
  b.id AS bill_id, b.bill_type, b.credit_kind, b.patient_id,
  ${SIGN} * l.quantity AS quantity,
  ${SIGN} * l.actual_amount AS amount,
  ${SIGN} * l.discount AS discount,
  ${SIGN} * (l.cgst + l.sgst) AS tax,
  ${SIGN} * (${NET}) AS net_price,
  CASE WHEN b.bill_type = 'credit_note' THEN ${NET} ELSE 0 END AS refunded,
  ${SIGN} * l.patient_payable AS patient,
  ${SIGN} * l.claim_amount AS claim`;

const SUMS = `
  COUNT(DISTINCT patient_id) FILTER (WHERE bill_type = 'invoice') AS patients,
  COUNT(DISTINCT bill_id) FILTER (WHERE bill_type = 'invoice') AS bills,
  SUM(quantity) AS billed,
  SUM(amount) AS amount,
  SUM(discount) AS discount,
  SUM(tax) AS tax,
  SUM(net_price) AS net_price,
  SUM(refunded) AS refunded,
  SUM(patient) AS patient,
  SUM(claim) AS claim`;

export const MONEY = [
  col("amount", "Total amount"),
  col("discount", "Total discount"),
  col("tax", "Total tax"),
  col("net_price", "Total net price"),
];
const SHARES = [col("patient", "Patient share"), col("claim", "To be claimed")];
const COUNTS = [
  col("patients", "Patients", "count"),
  col("bills", "Bills", "count"),
  col("billed", "Tests billed", "quantity"),
];

const tile = (key, label, kind, value, sub) => ({ key, label, kind, value: value ?? 0, sub });
const paiseOf = (value) => Math.round(Number(value ?? 0) * 100);

export const revenueTiles = (total) => [
  tile("billed_patients", "Patients billed", "count", Number(total?.patients), "for lab tests"),
  tile("bills", "Bills", "count", Number(total?.bills), "with a lab test"),
  tile("billed", "Tests billed", "count", Number(total?.billed), "less credited back"),
  tile("amount", "Total amount", "money", paiseOf(total?.amount), "before discount"),
  tile("discount", "Discount", "money", paiseOf(total?.discount), "taken off"),
  tile("tax", "Tax", "money", paiseOf(total?.tax), "added"),
  tile(
    "net_price",
    "Net revenue",
    "money",
    paiseOf(total?.net_price),
    "after discount and credits",
  ),
  tile("refunded", "Credited back", "money", paiseOf(total?.refunded), "on credit notes"),
];

async function grouped(filters, db, { key, from = "", names, order }) {
  const scope = labScope(filters);
  const { rows } = await db.query(
    `WITH base AS (
       SELECT ${key} AS key, ${names}, ${AMOUNTS}
         FROM ${LAB_LINES_FROM} ${from}
        WHERE ${FINAL} AND ${scope.sql}
     )
     SELECT key, GROUPING(key) AS rolled, MAX(name) AS name, MAX(group_name) AS group_name, ${SUMS}
       FROM base
      GROUP BY GROUPING SETS ((key), ())
      ORDER BY ${order}`,
    scope.params,
  );
  return {
    rows: rows.filter((row) => Number(row.rolled) === 0),
    total: rows.find((row) => Number(row.rolled) === 1),
  };
}

export const billedByPeriod = (filters, db) =>
  grouped(filters, db, {
    key: `(${periodOf(filters, "b.bill_date")})::text`,
    names: "NULL::text AS name, NULL::text AS group_name",
    order: "key",
  });

export async function testsReport(filters, db) {
  const { rows, total } = await grouped(filters, db, {
    key: "l.service_item_id",
    from: "LEFT JOIN service_groups g ON lower(g.code) = lower(l.group_code)",
    names: "i.name, COALESCE(g.name, l.group_code, 'No group') AS group_name",
    order: "lower(MAX(group_name)), SUM(quantity) DESC, lower(MAX(name)), key",
  });
  return {
    tiles: revenueTiles(total),
    sections: [
      section(
        "tests",
        "Billing service wise",
        [
          col("group_name", "Service group", "text"),
          col("name", "Name", "text"),
          col("billed", "Billing count", "quantity"),
          ...MONEY,
        ],
        rows,
        total,
      ),
    ],
  };
}

export async function categoriesReport(filters, db) {
  const { rows, total } = await grouped(filters, db, {
    key: CATEGORY,
    from: `LEFT JOIN patient_schemes pc ON pc.code = ${CATEGORY}`,
    names: "pc.label AS name, NULL::text AS group_name",
    order: "SUM(net_price) DESC, key",
  });
  return {
    tiles: revenueTiles(total),
    sections: [
      section(
        "categories",
        "By patient category",
        [col("label", "Category", "text"), ...COUNTS, ...MONEY, ...SHARES],
        rows.map((row) => ({
          ...row,
          label: NAMED.category({ category: row.key, category_label: row.name }),
        })),
        total,
      ),
    ],
  };
}

export async function consultantsReport(filters, db) {
  const { rows, total } = await grouped(filters, db, {
    key: LINE_CONSULTANT,
    from: `LEFT JOIN doctors dc ON dc.id = ${LINE_CONSULTANT}`,
    names: "dc.name, NULL::text AS group_name",
    order: "SUM(net_price) DESC, key",
  });
  return {
    tiles: revenueTiles(total),
    sections: [
      section(
        "consultants",
        "By consultant",
        [col("label", "Consultant", "text"), ...COUNTS, ...MONEY, ...SHARES],
        rows.map((row) => ({
          ...row,
          label: NAMED.consultant({ consultant: row.key, consultant_name: row.name }),
        })),
        total,
      ),
    ],
  };
}

const DAY = "DD/Mon/YYYY";

export async function detailsReport(filters, db) {
  const scope = labScope(filters);
  const { rows } = await db.query(
    `WITH base AS (
       SELECT b.bill_date, o.case_no AS lab_no, ${AMOUNTS}
         FROM ${LAB_LINES_FROM}
         LEFT JOIN giniflow_lab_orders o ON o.id = l.lab_order_id
        WHERE ${FINAL} AND ${scope.sql}
     ),
     days AS (
       SELECT patient_id, string_agg(to_char(bill_date, '${DAY}'), ', ' ORDER BY bill_date DESC) AS dates
         FROM (SELECT DISTINCT patient_id, bill_date FROM base) d
        GROUP BY patient_id
     ),
     merged AS (
       SELECT patient_id, MAX(bill_date) AS last_date,
              string_agg(DISTINCT lab_no, ', ' ORDER BY lab_no) AS lab_nos,
              SUM(quantity) AS quantity, SUM(amount) AS amount,
              SUM(discount) AS discount, SUM(net_price) AS net_price
         FROM base
        GROUP BY patient_id
     )
     SELECT days.dates, p.name AS patient_name, p.file_no, m.lab_nos,
            m.quantity, m.amount, m.discount, m.net_price
       FROM merged m
       JOIN days ON days.patient_id = m.patient_id
       JOIN patients p ON p.id = m.patient_id
      ORDER BY m.last_date DESC, lower(p.name), p.id`,
    scope.params,
  );
  const { total } = await billedByPeriod({ ...filters, period: "none" }, db);
  return {
    tiles: revenueTiles(total),
    sections: [
      section(
        "details",
        "Lab tests by patient",
        [
          col("dates", "Date", "text"),
          col("patient_name", "Patient name", "text"),
          col("file_no", "UHID", "text"),
          col("lab_nos", "Lab no.", "text"),
          col("quantity", "Count", "quantity"),
          col("amount", "Total amount"),
          col("discount", "Discount"),
          col("net_price", "Net price"),
        ],
        rows,
        total && { ...total, quantity: total.billed },
        {
          note: "One row per patient, with every bill date in the range added together. Refunds are taken off. Net price includes any tax.",
        },
      ),
    ],
  };
}
