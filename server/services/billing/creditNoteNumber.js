import { financialYear } from "./billSeries.js";
import { freeNumber } from "./receiptNumber.js";

export const CREDIT_NOTE_SERIES = "CN";
export const CREDIT_NOTE_CODE = "CN";

export async function creditNoteNumber(client, bill, day) {
  const { rows } = await client.query(
    `SELECT bill_no FROM bills WHERE original_bill_id = $1 AND bill_no IS NOT NULL`,
    [bill.id],
  );
  const taken = new Set(rows.map((row) => row.bill_no));
  return {
    number: freeNumber(`${bill.bill_no}-${CREDIT_NOTE_CODE}`, taken),
    series: CREDIT_NOTE_SERIES,
    fy: financialYear(day),
  };
}
