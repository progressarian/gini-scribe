import { httpError } from "../../billing/transaction.js";
import { assertFresh } from "../../labLabels/audit.js";

export function refuseStale(row, expectedUpdatedAt, what) {
  if (!assertFresh(row, expectedUpdatedAt)) {
    throw httpError(409, `Someone else changed this ${what} — reload to see it`, { code: "stale" });
  }
}

export async function lockRow(client, table, id, what) {
  const { rows } = await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw httpError(404, `${what} not found`);
  return rows[0];
}

export function uniqueViolation(error, messages) {
  if (error.code !== "23505") return error;
  const message = messages[error.constraint];
  return message ? httpError(409, message) : error;
}
