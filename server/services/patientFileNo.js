import pool from "../config/db.js";
import { writeAudit } from "./billing/audit.js";
import { auditFields, hasField } from "./billing/common.js";
import { cleanPrefix, cleanWhole } from "./billing/billSeries.js";
import { httpError, inTransaction } from "./billing/transaction.js";

export const PATIENT_FILE_SERIES = "PATIENT";

const LEGACY_FILE_NO = "^GNI-[0-9]+$";
const COLUMNS = `prefix, number_width, next_no, updated_at`;
const MAX_NEXT_NO = 999999999999;

export const giniMadeSql = (alias) =>
  `(${alias}.file_no_auto OR ${alias}.file_no ~ '${LEGACY_FILE_NO}')`;

export const isGiniMade = (patient) =>
  patient?.file_no_auto === true || new RegExp(LEGACY_FILE_NO).test(patient?.file_no ?? "");

export const formatFileNo = ({ prefix, number_width: width }, number) =>
  `${prefix}${String(number).padStart(width, "0")}`;

const shape = (row) => ({
  series: PATIENT_FILE_SERIES,
  prefix: row.prefix,
  number_width: row.number_width,
  next_no: Number(row.next_no),
  next_number: formatFileNo(row, Number(row.next_no)),
  updated_at: row.updated_at,
});

const ensureSeries = (db) =>
  db.query(`INSERT INTO patient_file_series (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING`);

const lockedSeries = async (client) => {
  await ensureSeries(client);
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM patient_file_series WHERE id FOR UPDATE`,
  );
  return rows[0];
};

async function firstFreeNumber(client, series) {
  let number = Number(series.next_no);
  for (;;) {
    const { rows } = await client.query(
      `SELECT 1 FROM patients WHERE upper(file_no) = upper($1)
       UNION ALL
       SELECT 1 FROM appointments WHERE file_no = $1
       LIMIT 1`,
      [formatFileNo(series, number)],
    );
    if (!rows.length) return number;
    number += 1;
  }
}

export async function nextPatientFileNo(db = pool) {
  return inTransaction(async (client) => {
    const series = await lockedSeries(client);
    const number = await firstFreeNumber(client, series);
    await client.query(`UPDATE patient_file_series SET next_no = $1, updated_at = NOW() WHERE id`, [
      number + 1,
    ]);
    return formatFileNo(series, number);
  }, db);
}

export async function withNewFileNo(work, db = pool) {
  return inTransaction(async (client) => work(await nextPatientFileNo(client), client), db);
}

export async function getFileSeries(db = pool) {
  await ensureSeries(db);
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM patient_file_series WHERE id`);
  return rows.map(shape);
}

export async function saveFileSeries(input, ctx, db = pool) {
  const values = {};
  if (hasField(input, "prefix")) values.prefix = cleanPrefix(input.prefix);
  if (hasField(input, "number_width")) {
    const width = cleanWhole(input.number_width, "Minimum digits", 1, 12);
    if (width !== undefined) values.number_width = width;
  }
  if (hasField(input, "next_no")) {
    const next = cleanWhole(input.next_no, "Next number", 1, MAX_NEXT_NO);
    if (next !== undefined) values.next_no = next;
  }
  const keys = Object.keys(values);
  if (!keys.length) throw httpError(400, "Nothing to change");
  return inTransaction(async (client) => {
    const before = await lockedSeries(client);
    const changed = keys.filter((key) => String(values[key]) !== String(before[key]));
    if (!changed.length) return shape(before);
    const { rows } = await client.query(
      `UPDATE patient_file_series
          SET ${keys.map((key, i) => `${key} = $${i + 1}`).join(", ")},
              updated_at = NOW(), updated_by = $${keys.length + 1}
        WHERE id
        RETURNING ${COLUMNS}`,
      [...keys.map((key) => values[key]), ctx?.actorId ?? null],
    );
    await writeAudit(client, {
      entity: "patient_file_series",
      entityId: PATIENT_FILE_SERIES,
      action: "update",
      before,
      after: rows[0],
      ...auditFields(ctx),
    });
    return shape(rows[0]);
  }, db);
}
