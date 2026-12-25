import { Check } from "lucide-react";
import { BillCell, CategoryCell, ClaimCell, PatientCell } from "./ClaimCells";
import { daysText } from "./claimText";

export default function PendingClaimsTable({ rows, selected, onToggle, onClearOne }) {
  return (
    <table className="brpt-table blist-table cghs-table" aria-label="Pending claims">
      <thead>
        <tr>
          <th scope="col" className="cghs-pick">
            <span className="sr-only">Select</span>
          </th>
          <th scope="col">Bill</th>
          <th scope="col">Patient</th>
          <th scope="col">Sub-category</th>
          <th scope="col" className="brpt-num">
            Claim
          </th>
          <th scope="col" className="brpt-num">
            Pending
          </th>
          <th scope="col" className="blist-action">
            Actions
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.bill_id} className={selected.has(row.bill_id) ? "is-picked" : undefined}>
            <td className="cghs-pick">
              <input
                type="checkbox"
                aria-label={`Select bill ${row.bill_no}`}
                checked={selected.has(row.bill_id)}
                onChange={() => onToggle(row.bill_id)}
              />
            </td>
            <td>
              <BillCell row={row} />
            </td>
            <td>
              <PatientCell row={row} />
            </td>
            <td>
              <CategoryCell row={row} />
            </td>
            <td className="brpt-num">
              <ClaimCell row={row} />
            </td>
            <td className="brpt-num">{daysText(row.days_pending)}</td>
            <td className="blist-action">
              <button
                type="button"
                className="station-bar-btn station-bar-btn--open"
                aria-label={`Mark bill ${row.bill_no} cleared`}
                onClick={() => onClearOne(row)}
              >
                <Check size={14} aria-hidden="true" />
                Mark cleared
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
