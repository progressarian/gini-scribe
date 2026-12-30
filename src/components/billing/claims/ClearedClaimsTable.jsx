import { Undo2 } from "lucide-react";
import { BillCell, CategoryCell, ClaimCell, PatientCell } from "./ClaimCells";
import { daysText } from "./claimText";
import { formatDate } from "../../../../shared/dateFormat.js";

export default function ClearedClaimsTable({ rows, canUndo, onUndo }) {
  return (
    <table className="brpt-table blist-table cghs-table" aria-label="Cleared claims">
      <thead>
        <tr>
          <th scope="col">Bill</th>
          <th scope="col">Patient</th>
          <th scope="col">Sub-category</th>
          <th scope="col" className="brpt-num">
            Claim
          </th>
          <th scope="col">Received</th>
          <th scope="col">Reference</th>
          <th scope="col">Cleared by</th>
          {canUndo ? (
            <th scope="col" className="blist-action">
              Actions
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.bill_id}>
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
            <td>
              {formatDate(row.settlement?.received_on)}
              <div className="blist-sub">after {daysText(row.days_pending)}</div>
            </td>
            <td>
              {row.settlement?.reference}
              {row.settlement?.note ? <div className="blist-sub">{row.settlement.note}</div> : null}
            </td>
            <td>{row.settlement?.cleared_by_name ?? ""}</td>
            {canUndo ? (
              <td className="blist-action">
                {row.settlement ? (
                  <button
                    type="button"
                    className="station-bar-btn station-bar-btn--open"
                    aria-label={`Undo payment ${row.settlement.reference} for bill ${row.bill_no}`}
                    onClick={() => onUndo(row)}
                  >
                    <Undo2 size={14} aria-hidden="true" />
                    Undo
                  </button>
                ) : null}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
