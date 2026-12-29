import {
  DEPOSITS_HINT,
  DUE_HINT,
  DUE_LABEL,
  PAY_LATER_CREDIT_HINT,
  PAY_LATER_CREDIT_LABEL,
  PAY_LATER_RECEIVED_HINT,
  PAY_LATER_RECEIVED_LABEL,
} from "../../../../../shared/billingVocab.js";
import { count, money, negativeMoney } from "../../dashboard/dashboardText";

export default function ReceptionistTable({ people, total, onPick }) {
  if (!people.length) return null;
  const showNeft = total.taken.neft > 0;
  const cells = (row) => (
    <>
      <td className="bc-shift__num">{count(row.patients)}</td>
      <td className="bc-shift__num">{money(row.taken.cash)}</td>
      <td className="bc-shift__num">{money(row.taken.card)}</td>
      <td className="bc-shift__num">{money(row.taken.upi)}</td>
      {showNeft ? <td className="bc-shift__num">{money(row.taken.neft)}</td> : null}
      <td className="bc-shift__num">{negativeMoney(row.refunded)}</td>
      <td className="bc-shift__num shc-net">{money(row.net)}</td>
      <td className="bc-shift__num">{money(row.pay_later_received)}</td>
      <td className="bc-shift__num">{money(row.pay_later_credit)}</td>
      <td className="bc-shift__num">{money(row.due)}</td>
      <td className="bc-shift__num">{money(row.deposits_taken)}</td>
      <td className="bc-shift__num">{money(row.deposits_used)}</td>
      <td className="bc-shift__num">{money(row.kept_as_deposit)}</td>
    </>
  );
  return (
    <section className="bc-card" aria-labelledby="shc-people">
      <h3 className="bc-card__title" id="shc-people">
        By receptionist
      </h3>
      <div className="ltablewrap">
        <table className="ltable shc-table" aria-label="By receptionist">
          <thead>
            <tr>
              <th scope="col">Receptionist</th>
              <th scope="col" className="bc-shift__num">
                Patients
              </th>
              <th scope="col" className="bc-shift__num">
                Cash
              </th>
              <th scope="col" className="bc-shift__num">
                Card
              </th>
              <th scope="col" className="bc-shift__num">
                UPI
              </th>
              {showNeft ? (
                <th scope="col" className="bc-shift__num">
                  NEFT / Cheque
                </th>
              ) : null}
              <th scope="col" className="bc-shift__num">
                Refunds
              </th>
              <th scope="col" className="bc-shift__num">
                Net
              </th>
              <th scope="col" className="bc-shift__num" title={PAY_LATER_RECEIVED_HINT}>
                {PAY_LATER_RECEIVED_LABEL}
              </th>
              <th scope="col" className="bc-shift__num" title={PAY_LATER_CREDIT_HINT}>
                {PAY_LATER_CREDIT_LABEL}
              </th>
              <th scope="col" className="bc-shift__num" title={DUE_HINT}>
                {DUE_LABEL}
              </th>
              <th scope="col" className="bc-shift__num" title={DEPOSITS_HINT}>
                Deposits taken
              </th>
              <th scope="col" className="bc-shift__num" title={DEPOSITS_HINT}>
                Paid from deposit
              </th>
              <th scope="col" className="bc-shift__num" title={DEPOSITS_HINT}>
                Kept as deposit
              </th>
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr key={person.id ?? "none"}>
                <td>
                  {person.id ? (
                    <button
                      type="button"
                      className="bc-linkbtn"
                      aria-label={`Show only ${person.name}`}
                      onClick={() => onPick(person.id)}
                    >
                      {person.name}
                    </button>
                  ) : (
                    person.name
                  )}
                </td>
                {cells(person)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              {cells(total)}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
