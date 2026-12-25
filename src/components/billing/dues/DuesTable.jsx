import { Link } from "react-router-dom";
import { DUE_AGES } from "../../../../shared/billingVocab";
import { receptionBillHref } from "../counter/billHref";
import { dueAgeText } from "../counter/lineText";
import { fullDayLabel } from "../dashboard/dashboardText";
import { fromPaise } from "../format";

const counterHref = (row) =>
  receptionBillHref({ ...(row.visit_id ? { visit: row.visit_id } : {}), bill: row.bill_id });

const ageOf = (days) => DUE_AGES.find((age) => age.max === null || days <= age.max).key;

export default function DuesTable({ rows }) {
  return (
    <table className="brpt-table blist-table dues-table" aria-label="Dues">
      <thead>
        <tr>
          <th scope="col">Patient</th>
          <th scope="col">Bill</th>
          <th scope="col">Category</th>
          <th scope="col">Waiting</th>
          <th scope="col" className="brpt-num">
            Patient pays
          </th>
          <th scope="col" className="brpt-num">
            Paid
          </th>
          <th scope="col" className="brpt-num">
            Due
          </th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.bill_id}>
            <td>
              <strong>{row.patient.name}</strong>
              <div className="blist-sub">
                {row.patient.file_no || "No file number"}
                {row.patient.phone ? ` · ${row.patient.phone}` : ""}
              </div>
            </td>
            <td className="blist-nowrap">
              <span className="blist-strong">{row.bill_no}</span>
              <div className="blist-sub">{fullDayLabel(row.bill_date)}</div>
            </td>
            <td>
              {row.category_label || "—"}
              {row.pay_later ? <div className="blist-sub">Pay later</div> : null}
            </td>
            <td>
              <span className="dues-age" data-age={ageOf(row.days)}>
                {dueAgeText(row.days)}
              </span>
            </td>
            <td className="brpt-num">
              {fromPaise(Math.max(0, row.payable - row.credited))}
              {row.credited > 0 ? (
                <div className="blist-sub">{fromPaise(row.credited)} credited</div>
              ) : null}
            </td>
            <td className={`brpt-num${row.paid - row.refunded ? "" : " is-zero"}`}>
              {fromPaise(row.paid - row.refunded)}
            </td>
            <td className="brpt-num dues-amount">{fromPaise(row.outstanding)}</td>
            <td className="blist-action">
              <Link
                className="station-bar-btn station-bar-btn--open"
                to={counterHref(row)}
                state={{ duePatient: { name: row.patient.name, fileNo: row.patient.file_no } }}
                aria-label={`Take payment on bill ${row.bill_no}`}
              >
                Take payment
              </Link>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
