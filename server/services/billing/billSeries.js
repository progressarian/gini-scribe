import pool from "../../config/db.js";
import { writeAudit } from "./audit.js";
import { indiaToday } from "./categoryResolver.js";
import { httpError, inTransaction } from "./transaction.js";
import { auditFields, hasField, readNumber } from "./common.js";
import { BILL_SERIES, financialYearOf } from "../../../shared/billingVocab.js";
import { PHARMACY_SERIES } from "../../../shared/pharmacyVocab.js";

const FY = /^([0-9]{4})-([0-9]{2})$/;

export { BILL_SERIES };

export const PHARMACY_BILL_SERIES = Object.values(PHARMACY_SERIES);

export const NUMBER_SERIES = [...BILL_SERIES, ...PHARMACY_BILL_SERIES];

export const financialYear = (date = indiaToday()) => financialYearOf(date);

export const formatNumber = ({ prefix, number_width: width }, number) =>
  `${prefix}${String(number).padStart(width, "0")}`;

function cleanSeries(value, allowed = BILL_SERIES) {
  const series = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!allowed.includes(series)) {
    throw httpError(400, `Series must be one of: ${allowed.join(", ")}`);
  }
  return series;
}

function cleanFy(value) {
  const fy = typeof value === "string" ? value.trim() : "";
  const match = FY.exec(fy);
  if (!match || (Number(match[1]) + 1) % 100 !== Number(match[2])) {
    throw httpError(400, "Financial year must look like 2026-27");
  }
  return fy;
}

function cleanPrefix(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw httpError(400, "Prefix must be text");
  const prefix = value.trim();
  if (/\s/.test(prefix)) throw httpError(400, "Prefix can't contain spaces");
  if (prefix.length > 30) throw httpError(400, "Prefix can be at most 30 characters");
  return prefix;
}

function cleanWhole(value, label, min, max) {
  const n = readNumber(value, `${label} must be a whole number`);
  if (n === undefined) return undefined;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw httpError(400, `${label} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

const shape = (row) => ({
  ...row,
  next_no: Number(row.next_no),
  next_number: formatNumber(row, Number(row.next_no)),
});

const COLUMNS = `series, fy, prefix, number_width, next_no, created_at, updated_at`;

const RECEIPT_IST = `(payments.received_at AT TIME ZONE 'Asia/Kolkata')`;

const RECEIPT_FY = `to_char(${RECEIPT_IST} - INTERVAL '3 months', 'YYYY')
  || '-' || to_char(${RECEIPT_IST} + INTERVAL '9 months', 'YY')`;

const BILL_ISSUED = {
  sql: `SELECT 1 FROM bills WHERE series = $1 AND fy = $2 AND bill_no IS NOT NULL LIMIT 1`,
  params: (series, fy) => [series, fy],
};

const PHARMACY_BILL_ISSUED = {
  sql: `SELECT 1 FROM pharmacy_bills WHERE series = $1 AND fy = $2 AND bill_no IS NOT NULL LIMIT 1`,
  params: (series, fy) => [series, fy],
};

const PHARMACY_RECEIPT_IST = `(pharmacy_payments.received_at AT TIME ZONE 'Asia/Kolkata')`;

const ISSUED = {
  MAIN: BILL_ISSUED,
  CN: BILL_ISSUED,
  [PHARMACY_SERIES.bill]: PHARMACY_BILL_ISSUED,
  [PHARMACY_SERIES.credit_note]: PHARMACY_BILL_ISSUED,
  [PHARMACY_SERIES.receipt]: {
    sql: `SELECT 1 FROM pharmacy_payments WHERE receipt_no IS NOT NULL
            AND to_char(${PHARMACY_RECEIPT_IST} - INTERVAL '3 months', 'YYYY')
                || '-' || to_char(${PHARMACY_RECEIPT_IST} + INTERVAL '9 months', 'YY') = $1
          LIMIT 1`,
    params: (series, fy) => [fy],
  },
  RCPT: {
    sql: `SELECT 1 FROM payments WHERE receipt_no IS NOT NULL AND ${RECEIPT_FY} = $1 LIMIT 1`,
    params: (series, fy) => [fy],
  },
};

const WORDS = { prefix: "prefix", number_width: "number of digits" };

export async function hasIssuedNumber(series, fy, db = pool) {
  const source = ISSUED[series];
  if (!source) return false;
  const { rows } = await db.query(source.sql, source.params(series, fy));
  return rows.length > 0;
}

export function nextFinancialYear(fy) {
  const start = Number(fy.slice(0, 4)) + 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export async function listSeries(db = pool, today = indiaToday(), only = BILL_SERIES) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM bill_series WHERE series = ANY($1::text[]) ORDER BY fy DESC, series`,
    [only],
  );
  const list = rows.map(shape);
  const thisYear = financialYear(today);
  const coming = nextFinancialYear(thisYear);
  const march = Number(today.slice(5, 7)) === 3;
  const have = new Set(list.map((row) => `${row.series}:${row.fy}`));
  return list.map((row) => ({
    ...row,
    next_fy: nextFinancialYear(row.fy),
    next_fy_missing: march && row.fy === thisYear && !have.has(`${row.series}:${coming}`),
  }));
}

export async function saveSeries(input, ctx, db = pool, allowed = BILL_SERIES) {
  const series = cleanSeries(input?.series, allowed);
  const fy = cleanFy(input?.fy);
  const values = {};
  if (hasField(input, "prefix")) values.prefix = cleanPrefix(input.prefix);
  if (hasField(input, "number_width")) {
    const width = cleanWhole(input.number_width, "Digits", 1, 12);
    if (width !== undefined) values.number_width = width;
  }
  if (hasField(input, "next_no")) {
    const next = cleanWhole(input.next_no, "Next number", 1, 999999999999);
    if (next !== undefined) values.next_no = next;
  }
  return inTransaction(async (client) => {
    const { rows: existing } = await client.query(
      `SELECT ${COLUMNS} FROM bill_series WHERE series = $1 AND fy = $2 FOR UPDATE`,
      [series, fy],
    );
    const before = existing[0] ?? null;
    const locked = before
      ? Object.keys(WORDS).filter(
          (key) => values[key] !== undefined && String(values[key]) !== String(before[key]),
        )
      : [];
    if (locked.length && (await hasIssuedNumber(series, fy, client))) {
      throw httpError(
        409,
        `${series} numbers have already been issued for ${fy}, so the ${WORDS[locked[0]]} can't change; a GST series must stay the same all year. The next number can still be raised.`,
      );
    }
    if (before && values.next_no !== undefined && values.next_no < Number(before.next_no)) {
      throw httpError(
        409,
        `The next number can only go up (it is ${Number(before.next_no)}); lowering it could reuse bill numbers`,
      );
    }
    const width = values.number_width ?? before?.number_width ?? 6;
    const next = values.next_no ?? Number(before?.next_no ?? 1);
    if (String(next).length > width) {
      throw httpError(
        400,
        `Next number ${next} doesn't fit in ${width} digits; widen the number first`,
      );
    }
    let row;
    if (!before) {
      const { rows } = await client.query(
        `INSERT INTO bill_series (series, fy, prefix, number_width, next_no, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $6)
         RETURNING ${COLUMNS}`,
        [series, fy, values.prefix ?? "", width, next, ctx?.actorId ?? null],
      );
      row = rows[0];
    } else {
      const keys = Object.keys(values);
      if (!keys.length) throw httpError(400, "Nothing to change");
      const changed = keys.filter((k) => String(values[k]) !== String(before[k]));
      if (!changed.length) return shape(before);
      const { rows } = await client.query(
        `UPDATE bill_series
            SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(", ")},
                updated_at = NOW(), updated_by = $${keys.length + 3}
          WHERE series = $1 AND fy = $2
          RETURNING ${COLUMNS}`,
        [series, fy, ...keys.map((k) => values[k]), ctx?.actorId ?? null],
      );
      row = rows[0];
    }
    await writeAudit(client, {
      entity: "bill_series",
      entityId: `${series}:${fy}`,
      action: before ? "update" : "create",
      before,
      after: row,
      ...auditFields(ctx),
    });
    return shape(row);
  }, db);
}
