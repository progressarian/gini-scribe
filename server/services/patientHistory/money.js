import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { DUE_BILLS, DUE_MONEY, DUE_OUTSTANDING } from "../billing/dues.js";
import { getDeposit } from "../billing/deposits.js";
import { BALANCE_SQL } from "../pharmacy/accounts.js";
import { PATIENT_DUE_SQL } from "../pharmacy/billDue.js";

const HOSPITAL_SQL = `
  SELECT COALESCE(SUM(b.patient_payable - m.credited), 0) AS billed,
         COALESCE(SUM(b.paid_amount - m.refunded), 0) AS paid,
         COALESCE(SUM(${DUE_OUTSTANDING}) FILTER (WHERE ${DUE_BILLS} AND ${DUE_OUTSTANDING} > 0), 0) AS due,
         COALESCE(SUM(${DUE_OUTSTANDING}) FILTER (WHERE ${DUE_BILLS} AND ${DUE_OUTSTANDING} > 0
                                                    AND b.pay_later), 0) AS credit,
         COALESCE(SUM(-${DUE_OUTSTANDING}) FILTER (WHERE ${DUE_OUTSTANDING} < 0), 0) AS refund_owed
    FROM bills b ${DUE_MONEY}
   WHERE b.patient_id = $1 AND b.bill_type = 'invoice' AND b.status = 'final'`;

const PHARMACY_SQL = `
  SELECT COALESCE(SUM(CASE WHEN b.bill_type = 'credit_note' THEN -b.net_amount
                           ELSE b.net_amount END), 0) AS billed,
         COALESCE(SUM(CASE WHEN b.bill_type = 'credit_note' THEN -b.paid_amount
                           ELSE b.paid_amount END), 0) AS paid,
         ${PATIENT_DUE_SQL("$1::int")} AS due,
         ${BALANCE_SQL("$1::int")} AS deposit,
         (SELECT COALESCE(SUM(w.amount), 0) FROM pharmacy_account_entries w
           WHERE w.patient_id = $1 AND w.kind = 'write_off') AS written_off
    FROM pharmacy_bills b
   WHERE b.patient_id = $1 AND b.status = 'final'`;

export async function patientMoney(patientId, db = pool) {
  const [{ rows: hospital }, { rows: pharmacy }, deposit] = await Promise.all([
    db.query(HOSPITAL_SQL, [patientId]),
    db.query(PHARMACY_SQL, [patientId]),
    getDeposit(patientId, db),
  ]);
  const [h] = hospital;
  const [p] = pharmacy;
  return {
    billed: paise(h.billed) + paise(p.billed),
    paid: paise(h.paid) + paise(p.paid),
    writtenOff: paise(p.written_off),
    due: { hospital: paise(h.due), pharmacy: paise(p.due) },
    credit: { hospital: paise(h.credit), pharmacy: paise(p.due) },
    deposit: { hospital: deposit.balance, pharmacy: paise(p.deposit), held: deposit.held },
    refundOwed: paise(h.refund_owed),
  };
}
