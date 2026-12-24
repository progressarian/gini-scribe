import { NEFT_LABEL } from "../../../../shared/billingVocab.js";
import { count, money } from "../dashboard/dashboardText";
import CashBadge from "./CashBadge";
import { gapText } from "./staffText";

export function Handover({ shift }) {
  const takenCount = shift.payment_count + shift.deposits.count;
  return (
    <table className="bdash-bridge" aria-label="Cash handover">
      <tbody>
        <tr>
          <th scope="row">Opening cash</th>
          <td className="brep-num">{money(shift.opening_cash)}</td>
        </tr>
        <tr>
          <th scope="row">+ Cash taken</th>
          <td className="brep-num">{money(shift.collected.cash)}</td>
        </tr>
        <tr>
          <th scope="row">− Cash paid back</th>
          <td className="brep-num">
            {shift.refunded.cash ? `−${money(shift.refunded.cash)}` : money(0)}
          </td>
        </tr>
        {shift.healthray?.cash_collected ? (
          <tr>
            <th scope="row">+ Paid in HealthRay by cash</th>
            <td className="brep-num">
              {money(shift.healthray.cash_collected - (shift.healthray.cash_refunded ?? 0))}
            </td>
          </tr>
        ) : null}
        <tr className="bdash-bridge__total">
          <th scope="row">= Expected in drawer</th>
          <td className="brep-num">{money(shift.expected_cash)}</td>
        </tr>
        <tr>
          <th scope="row">Counted</th>
          <td className="brep-num">
            {shift.counted_cash === null
              ? shift.is_open
                ? "Not closed yet"
                : "Not counted"
              : money(shift.counted_cash)}
          </td>
        </tr>
        <tr className="bdash-bridge__total">
          <th scope="row">Difference</th>
          <td className="brep-num">
            {shift.difference === null ? "—" : money(shift.difference)} <CashBadge shift={shift} />
          </td>
        </tr>
      </tbody>
      <caption className="sr-only">{count(takenCount)} payments and deposits in this shift</caption>
    </table>
  );
}

export function CardUpiMatch({ shift }) {
  return (
    <table className="bdash-bridge" aria-label="Card and UPI matching">
      <thead>
        <tr>
          <th scope="col">Method</th>
          <th scope="col" className="brep-num">
            Expected
          </th>
          <th scope="col" className="brep-num">
            Counted
          </th>
          <th scope="col" className="brep-num">
            Result
          </th>
        </tr>
      </thead>
      <tbody>
        {[
          ["Card", shift.tally.card],
          ["UPI", shift.tally.upi],
        ].map(([label, row]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td className="brep-num">{money(row.expected)}</td>
            <td className="brep-num">{row.counted === null ? "—" : money(row.counted)}</td>
            <td className="brep-num">
              {shift.is_open ? "Not closed yet" : gapText(row.difference, money)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function OtherMoney({ shift, cleared }) {
  const net = (mode) => (shift.collected[mode] ?? 0) - (shift.refunded[mode] ?? 0);
  const clearedTotal = cleared.reduce((sum, row) => sum + row.amount, 0);
  const rows = [
    ["Card", net("card")],
    ["UPI", net("upi")],
    [NEFT_LABEL, net("neft")],
    ["Deposits taken (in the modes above)", shift.deposits.received],
    [
      "Paid in HealthRay, not cash (marked here)",
      shift.healthray.collected -
        shift.healthray.refunded -
        ((shift.healthray.cash_collected ?? 0) - (shift.healthray.cash_refunded ?? 0)),
    ],
    ["Paid earlier / online", shift.prepaid.collected],
    [
      "Pharmacy cash (counted in the expected drawer)",
      (shift.pharmacy?.cash_collected ?? 0) - (shift.pharmacy?.cash_refunded ?? 0),
    ],
    [
      "Pharmacy card / UPI / NEFT",
      (shift.pharmacy?.collected ?? 0) - (shift.pharmacy?.cash_collected ?? 0),
    ],
    ["Cleared at reception / fee changes (taken in HealthRay)", clearedTotal],
  ].filter(([, value]) => value);
  if (!rows.length)
    return <p className="bdash-muted">No card, UPI or HealthRay money in this shift.</p>;
  return (
    <table className="bdash-bridge" aria-label="Other money">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td className="brep-num">{money(value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
