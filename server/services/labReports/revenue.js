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
import { SAMPLE_STATUS_TO_STAGE, rungFor, SENT_OUTSIDE } from "../../../shared/labStages.js";

const LAB_LINES_FROM = `${LINES_FROM}
  JOIN service_items i ON i.id = l.service_item_id AND i.kind = 'test'
  JOIN giniflow_test_catalog tc ON tc.id = i.test_catalog_id AND tc.category <> 'machine'`;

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
  const scope = reportScope(filters, LINE_COLUMNS);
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

const CREDIT_LABELS = {
  refund: "Refund",
  discount: "Discount given later",
  consultant_change: "Consultant changed",
  cancel_charge: "Cancellation charge",
};

const stageOf = (status) => {
  if (!status) return "No lab order linked";
  if (status === SENT_OUTSIDE) return "Sent to outside lab";
  if (status === "cancelled") return "Cancelled";
  return rungFor(SAMPLE_STATUS_TO_STAGE[status])?.stageLabel ?? status;
};

export async function detailsReport(filters, db) {
  const scope = reportScope(filters, LINE_COLUMNS);
  const { rows } = await db.query(
    `SELECT b.bill_date::text AS bill_date, b.bill_no, l.line_no, p.name AS patient_name, p.file_no,
            p.health_id, p.sex, i.name AS test_name, i.is_outsourced,
            COALESCE(g.name, l.group_code, 'No group') AS group_name,
            COALESCE(cs.label, b.scheme_label, 'No category') AS category_label,
            ${LINE_CONSULTANT} AS consultant, dc.name AS consultant_name,
            o.case_no AS lab_no, o.sample_status, ${AMOUNTS}
       FROM ${LAB_LINES_FROM}
       JOIN patients p ON p.id = b.patient_id
       LEFT JOIN service_groups g ON lower(g.code) = lower(l.group_code)
       LEFT JOIN doctors dc ON dc.id = ${LINE_CONSULTANT}
       LEFT JOIN giniflow_lab_orders o ON o.id = l.lab_order_id
      WHERE ${FINAL} AND ${scope.sql}
      ORDER BY b.bill_date DESC, b.bill_no DESC, l.line_no`,
    scope.params,
  );
  const { total } = await billedByPeriod({ ...filters, period: "none" }, db);
  return {
    tiles: revenueTiles(total),
    sections: [
      section(
        "details",
        "Every billed lab test",
        [
          col("bill_date", "Bill date", "date"),
          col("bill_no", "Bill no.", "text"),
          col("entry", "Type", "text"),
          col("patient_name", "Patient", "text"),
          col("file_no", "UHID", "text"),
          col("health_id", "Health ID", "text"),
          col("group_name", "Service group", "text"),
          col("test_name", "Test", "text"),
          col("consultant_label", "Consultant", "text"),
          col("category_label", "Category", "text"),
          col("lab_no", "Lab no.", "text"),
          col("stage", "Lab status", "text"),
          col("done_at", "Done at", "text"),
          col("quantity", "Count", "quantity"),
          ...MONEY,
          ...SHARES,
        ],
        rows.map((row) => ({
          ...row,
          entry:
            row.bill_type === "credit_note"
              ? (CREDIT_LABELS[row.credit_kind] ?? "Credit note")
              : "Bill",
          consultant_label: NAMED.consultant(row),
          stage: stageOf(row.sample_status),
          done_at: row.is_outsourced ? "Outside lab" : "In house",
        })),
        total && { ...total, quantity: total.billed },
      ),
    ],
  };
}
