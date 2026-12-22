import { httpError, inTransaction } from "./transaction.js";
import { writeAudit } from "./audit.js";
import { auditFields } from "./common.js";
import { indiaToday } from "./categoryResolver.js";
import { BILL_SERIES, NUMBER_SERIES, financialYear, formatNumber } from "./billSeries.js";
import { FIXED_SERIES_PREFIX, isYearCoded } from "../../../shared/billingVocab.js";

export { BILL_SERIES };

const DATE_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;

const SERIES_OF = { bill: "MAIN", receipt: "RCPT", credit_note: "CN" };

export const seriesFor = (kind) => SERIES_OF[kind];

const MISSING_SERIES = {
  PH: (fy) =>
    `The pharmacy bill number series (PH) for ${fy} isn't set up yet. The pharmacy admin adds it in Pharmacy settings, under Number series`,
  PHR: (fy) =>
    `The pharmacy receipt number series (PHR) for ${fy} isn't set up yet. The pharmacy admin adds it in Pharmacy settings, under Number series`,
  PHCN: (fy) =>
    `The pharmacy credit note number series (PHCN) for ${fy} isn't set up yet. The pharmacy admin adds it in Pharmacy settings, under Number series`,
};

function cleanSeries(value) {
  const series = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!NUMBER_SERIES.includes(series)) {
    throw httpError(400, `Series must be one of: ${NUMBER_SERIES.join(", ")}`);
  }
  return series;
}

function cleanDate(value) {
  if (value === undefined || value === null || value === "") return indiaToday();
  if (value instanceof Date) return indiaToday(value);
  const text = typeof value === "string" ? value.trim().slice(0, 10) : "";
  const match = DATE_TEXT.exec(text);
  const month = match ? Number(match[2]) : 0;
  const day = match ? Number(match[3]) : 0;
  if (!match || month < 1 || month > 12 || day < 1 || day > 31) {
    throw httpError(400, "The date must look like 2026-04-01");
  }
  return text;
}

const lockedSeries = async (tx, name, fy) =>
  (
    await tx.query(
      `SELECT prefix, number_width, next_no FROM bill_series
        WHERE series = $1 AND fy = $2
        FOR UPDATE`,
      [name, fy],
    )
  ).rows[0];

async function carryForward(tx, name, fy, ctx) {
  if (!isYearCoded(name)) return null;
  const { rows } = await tx.query(
    `INSERT INTO bill_series (series, fy, prefix, number_width, next_no)
     SELECT $1, $2, COALESCE(last.prefix, $3), COALESCE(last.number_width, 6), 1
       FROM (SELECT 1) one
       LEFT JOIN LATERAL (
         SELECT prefix, number_width FROM bill_series
          WHERE series = $1 AND fy < $2 ORDER BY fy DESC LIMIT 1
       ) last ON TRUE
      WHERE last.prefix IS NOT NULL OR $3::text IS NOT NULL
     ON CONFLICT (series, fy) DO NOTHING
     RETURNING series, fy, prefix, number_width, next_no`,
    [name, fy, FIXED_SERIES_PREFIX[name] ?? null],
  );
  if (rows[0]) {
    await writeAudit(tx, {
      entity: "bill_series",
      entityId: `${name}:${fy}`,
      action: "create",
      after: rows[0],
      ...auditFields(ctx),
    });
  }
  return lockedSeries(tx, name, fy);
}

export async function nextNumber(client, series, date, ctx = null) {
  if (!client || typeof client.release !== "function") {
    throw new Error("nextNumber needs the finalising transaction's client, not the pool");
  }
  const name = cleanSeries(series);
  const fy = financialYear(cleanDate(date));
  return inTransaction(async (tx) => {
    const row = (await lockedSeries(tx, name, fy)) ?? (await carryForward(tx, name, fy, ctx));
    if (!row) {
      throw httpError(
        409,
        MISSING_SERIES[name]?.(fy) ?? `Ask the admin to set the bill series for ${fy}`,
        {
          series: name,
          fy,
        },
      );
    }
    const no = Number(row.next_no);
    if (String(no).length > row.number_width) {
      throw httpError(
        409,
        `The ${name} series for ${fy} has used every ${row.number_width}-digit number; ask the admin to widen it`,
        { series: name, fy },
      );
    }
    await tx.query(
      `UPDATE bill_series SET next_no = next_no + 1, updated_at = NOW()
        WHERE series = $1 AND fy = $2`,
      [name, fy],
    );
    await writeAudit(tx, {
      entity: "bill_series",
      entityId: `${name}:${fy}`,
      action: "update",
      before: { next_no: no },
      after: { next_no: no + 1 },
      ...auditFields(ctx),
    });
    return { number: formatNumber({ ...row, series: name, fy }, no), series: name, fy, no };
  }, client);
}
