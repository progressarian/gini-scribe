import { useMemo } from "react";
import { createPortal } from "react-dom";
import { claimSubtotals } from "../../../../shared/claimsRegister";
import { fromPaise } from "../format";
import { billsText, indiaToday } from "./claimText";
import { formatDate } from "../../../../shared/dateFormat.js";

export default function PrintableClaims({ rows, totals, filters }) {
  const groups = useMemo(() => claimSubtotals(rows), [rows]);
  const scope = [
    filters.from ? `from ${formatDate(filters.from)}` : null,
    filters.to ? `to ${formatDate(filters.to)}` : null,
    filters.payer || null,
  ]
    .filter(Boolean)
    .join(" · ");
  return createPortal(
    <section className="cghs-print" aria-hidden="true">
      <h1>CGHS pending claims — {indiaToday()}</h1>
      {scope ? <p>{scope}</p> : null}
      {groups.map((group) => (
        <div key={group.label} className="cghs-print__group">
          <h2>{group.label}</h2>
          {group.doctors.map((doctor) => (
            <table key={doctor.label}>
              <caption>{doctor.label}</caption>
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Date</th>
                  <th>Patient</th>
                  <th>UHID</th>
                  <th>Codes</th>
                  <th>Referral</th>
                  <th>Claim</th>
                </tr>
              </thead>
              <tbody>
                {doctor.rows.map((row) => (
                  <tr key={row.bill_id}>
                    <td>{row.bill_no}</td>
                    <td>{formatDate(row.bill_date)}</td>
                    <td>{row.patient_name}</td>
                    <td>{row.uhid}</td>
                    <td>{row.bill_codes.join(", ")}</td>
                    <td>{row.referral_no ?? ""}</td>
                    <td>{fromPaise(row.claim)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6}>
                    {doctor.label} — {billsText(doctor.count)}
                  </td>
                  <td>{fromPaise(doctor.amount)}</td>
                </tr>
              </tfoot>
            </table>
          ))}
          <p className="cghs-print__subtotal">
            {group.label} — {billsText(group.count)} · {fromPaise(group.amount)}
          </p>
        </div>
      ))}
      <p className="cghs-print__total">
        Total — {billsText(totals.count)} · {fromPaise(totals.amount)}
      </p>
    </section>,
    document.body,
  );
}
