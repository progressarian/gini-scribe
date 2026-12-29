import { Link } from "react-router-dom";
import { money, negativeMoney } from "../../dashboard/dashboardText";
import { timeOnly } from "../../staff/staffText";
import { receptionBillHref } from "../billHref";
import { payOutText, takenModeText } from "../lineText";

function BillName({ bill }) {
  const name = bill.bill_no ?? "Draft bill";
  if (bill.source === "pharmacy" || !bill.visit_id) return name;
  return (
    <Link to={receptionBillHref({ visit: bill.visit_id, bill: bill.id, date: bill.bill_date })}>
      {name}
    </Link>
  );
}

function ReceiptMethod({ receipt }) {
  if (receipt.direction === "out") return payOutText(receipt.mode);
  if (receipt.mode === "deposit") return "Paid from deposit (not new money)";
  return takenModeText(receipt.mode, receipt.upi_app);
}

function Receipts({ receipts, name }) {
  return (
    <table className="ltable shc-inner" aria-label={`Receipts of ${name}`}>
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Receipt</th>
          <th scope="col">For</th>
          <th scope="col">Method</th>
          <th scope="col">Reference</th>
          <th scope="col">Taken by</th>
          <th scope="col" className="bc-shift__num">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {receipts.map((receipt) => {
          const text =
            receipt.direction === "out" ? negativeMoney(receipt.amount) : money(receipt.amount);
          return (
            <tr key={receipt.id}>
              <td>{timeOnly(receipt.at)}</td>
              <td>{receipt.receipt_no ?? "—"}</td>
              <td>
                {receipt.bill_id ? (receipt.bill_no ?? "Draft bill") : "Deposit"}
                {receipt.source === "pharmacy" ? " · Pharmacy" : ""}
              </td>
              <td>
                <ReceiptMethod receipt={receipt} />
                {receipt.pay_later && receipt.mode !== "deposit" ? (
                  <span className="badge b-pu">Pay later received</span>
                ) : null}
              </td>
              <td className="shc-wrap">{receipt.reference ?? "—"}</td>
              <td>{receipt.taken_by ?? "Not recorded"}</td>
              <td className="bc-shift__num">
                {receipt.voided ? (
                  <>
                    <s>{text}</s> Voided{receipt.voided_by ? ` by ${receipt.voided_by}` : ""}
                  </>
                ) : (
                  text
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Bill({ bill }) {
  const sign = bill.credit_note ? negativeMoney : money;
  return (
    <section className="shc-bill" aria-label={`Bill ${bill.bill_no ?? "draft"}`}>
      <h4 className="shc-bill__title">
        <BillName bill={bill} />
        {bill.source === "pharmacy" ? <span className="badge b-pu">Pharmacy</span> : null}
        {bill.credit_note ? <span className="badge b-amb">Credit note</span> : null}
        {bill.status === "draft" ? <span className="badge b-amb">Draft</span> : null}
        {bill.status === "cancelled" ? <span className="badge b-red">Cancelled</span> : null}
      </h4>
      <table className="ltable shc-inner" aria-label={`Items on bill ${bill.bill_no ?? "draft"}`}>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className="bc-shift__num">
              Qty
            </th>
            <th scope="col" className="bc-shift__num">
              Price
            </th>
            <th scope="col" className="bc-shift__num">
              Discount
            </th>
            <th scope="col" className="bc-shift__num">
              Patient pays
            </th>
          </tr>
        </thead>
        <tbody>
          {bill.items.map((item, index) => (
            <tr key={`${item.name}-${index}`}>
              <td className="shc-wrap">{item.name}</td>
              <td className="bc-shift__num">{item.quantity}</td>
              <td className="bc-shift__num">{money(item.actual)}</td>
              <td className="bc-shift__num">
                {item.discount ? negativeMoney(item.discount) : "—"}
              </td>
              <td className="bc-shift__num">{sign(item.payable)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={4}>
              {bill.credit_note ? "Refund total" : "Bill total"}
            </th>
            <td className="bc-shift__num">{sign(bill.payable)}</td>
          </tr>
          {bill.paid_elsewhere ? (
            <tr>
              <th scope="row" colSpan={4}>
                Paid on another day or by another login
              </th>
              <td className="bc-shift__num">{money(bill.paid_elsewhere)}</td>
            </tr>
          ) : null}
          {bill.due ? (
            <tr>
              <th scope="row" colSpan={4}>
                {bill.pay_later ? "Pay later credit" : "Due"}
              </th>
              <td className="bc-shift__num">{money(bill.due)}</td>
            </tr>
          ) : null}
        </tfoot>
      </table>
    </section>
  );
}

export default function PatientBreakdown({ row }) {
  return (
    <div className="shc-detail">
      {row.receipts.length ? (
        <Receipts receipts={row.receipts} name={row.name ?? "this patient"} />
      ) : (
        <p className="shc-sub">Nothing collected yet.</p>
      )}
      {row.bills.map((bill) => (
        <Bill key={bill.id} bill={bill} />
      ))}
    </div>
  );
}
