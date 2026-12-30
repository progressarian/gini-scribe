import pool from "../../config/db.js";
import { paise } from "../../../shared/labPayment.js";
import { cleanUuid } from "./cashShifts.js";
import { payoutModeChoices } from "./refundMode.js";

const NOTES_SQL = `
  SELECT n.id, n.bill_no, n.credit_kind, n.status, n.patient_payable,
         COALESCE(n.finalised_at, n.created_at) AS made_at, n.cancelled_at, n.cancel_reason,
         COALESCE(maker.short_name, maker.name) AS made_by,
         COALESCE(undoer.short_name, undoer.name) AS cancelled_by,
         COALESCE(r.reason, n.manual_discount_reason) AS reason,
         (SELECT array_agg(l.bill_name ORDER BY l.line_no) FROM bill_lines l
           WHERE l.bill_id = n.id AND l.patient_payable > 0) AS items,
         undone.before, undone.after
    FROM bills n
    LEFT JOIN doctors maker ON maker.id = n.created_by
    LEFT JOIN doctors undoer ON undoer.id = n.cancelled_by
    LEFT JOIN billing_requests r ON r.credit_note_id = n.id
    LEFT JOIN LATERAL (
      SELECT x.before, x.after FROM billing_audit x
       WHERE n.status = 'cancelled' AND x.entity = 'bills' AND x.entity_id = n.id::text
         AND x.after ? 'refund_reverted'
       ORDER BY x.at DESC, x.id DESC LIMIT 1
    ) undone ON TRUE
   WHERE n.original_bill_id = $1 AND n.bill_type = 'credit_note'
     AND (n.status = 'final' OR undone.after IS NOT NULL)`;

const PAID_SQL = `
  SELECT p.id, p.bill_id, p.mode, p.amount, p.reference, p.received_at, p.received_by,
         p.voided_at,
         e.balance_after
    FROM payments p
    JOIN bills n ON n.id = p.bill_id
    LEFT JOIN deposit_entries e ON e.payment_id = p.id
   WHERE n.original_bill_id = $1 AND p.direction = 'out'`;

const STEP = { credited: 0, paid: 1, reverted: 2 };

const paidEvent = (note, payment, names, live) => ({
  kind: "paid",
  at: payment.received_at,
  by: names.get(payment.received_by) ?? null,
  by_id: payment.received_by ?? null,
  payment_id: live && !payment.voided_at ? payment.id : null,
  mode_choices: live && !payment.voided_at ? payoutModeChoices(payment.mode) : [],
  reference: payment.reference ?? null,
  credit_note_id: note.id,
  credit_note_no: note.bill_no,
  mode: payment.mode,
  amount: paise(payment.amount),
  deposit_balance:
    payment.balance_after === null || payment.balance_after === undefined
      ? null
      : paise(payment.balance_after),
});

function eventsOf(note, paid, names) {
  const undone = note.after?.refund_reverted ?? null;
  const payments = undone ? (note.before?.payments ?? []) : paid;
  const amount = undone ? undone.credited : paise(note.patient_payable);
  const items = undone ? undone.items : (note.items ?? []);
  const events = [
    {
      kind: "credited",
      at: note.made_at,
      by: note.made_by,
      credit_note_id: undone ? null : note.id,
      credit_note_no: note.bill_no,
      credit_kind: note.credit_kind,
      items,
      reason: note.reason,
      amount,
      change: -amount,
    },
    ...payments.map((payment) => paidEvent(note, payment, names, !undone)),
  ];
  if (undone) {
    events.push({
      kind: "reverted",
      at: note.cancelled_at,
      by: note.cancelled_by,
      credit_note_no: note.bill_no,
      credit_kind: note.credit_kind,
      items,
      reason: note.cancel_reason,
      amount,
      paid_back: undone.paid_back,
      change: amount,
    });
  }
  return events;
}

const byTime = (a, b) => new Date(a.at) - new Date(b.at) || STEP[a.kind] - STEP[b.kind];

export async function creditHistory(billIdValue, db = pool) {
  const billId = cleanUuid(billIdValue, "bill");
  const [{ rows: bills }, { rows: notes }, { rows: paid }] = await Promise.all([
    db.query(`SELECT patient_payable FROM bills WHERE id = $1`, [billId]),
    db.query(NOTES_SQL, [billId]),
    db.query(PAID_SQL, [billId]),
  ]);
  if (!bills.length || !notes.length) return { bill_total: 0, net: 0, events: [] };
  const payers = [
    ...paid.map((row) => row.received_by),
    ...notes.flatMap((note) => (note.before?.payments ?? []).map((row) => row.received_by)),
  ].filter(Boolean);
  const { rows: people } = await db.query(
    `SELECT id, COALESCE(short_name, name) AS name FROM doctors WHERE id = ANY($1::int[])`,
    [[...new Set(payers)]],
  );
  const names = new Map(people.map((person) => [person.id, person.name]));
  const total = paise(bills[0].patient_payable);
  let net = total;
  const events = notes
    .flatMap((note) =>
      eventsOf(
        note,
        paid.filter((row) => row.bill_id === note.id),
        names,
      ),
    )
    .sort(byTime)
    .map((event) => {
      net += event.change ?? 0;
      return { ...event, net };
    });
  return { bill_total: total, net, events };
}
