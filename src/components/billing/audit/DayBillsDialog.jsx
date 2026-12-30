import { useId } from "react";
import { X } from "lucide-react";
import { AUDIT_STATUSES, labelOf } from "../../../../shared/billingAudit";
import BillDialogLayer from "../BillDialogLayer";
import { fromPaise } from "../format";
import useDialog from "../useDialog";
import AuditPill, { STATUS_TONE } from "./AuditPill";
import ViewBill from "./ViewBill";
import { billNoText, dash } from "./auditText";
import { formatDateTime } from "../../../../shared/dateFormat.js";

export default function DayBillsDialog({ row, onClose }) {
  const ref = useDialog(Boolean(row), onClose);
  const titleId = useId();
  if (!row) return null;
  return (
    <BillDialogLayer>
      <div
        className="flow-dialog-backdrop bill-drawer-backdrop"
        onClick={onClose}
        role="presentation"
      >
        <aside
          ref={ref}
          className="flow-card bill-drawer audit-day-bills"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bill-dialog__head">
            <h2 id={titleId} className="bill-dialog__title">
              Bills of {row.patient.name}
            </h2>
            <button
              type="button"
              className="flow-btn flow-btn-ghost flow-btn-mini"
              onClick={onClose}
            >
              <X size={14} aria-hidden="true" /> Close
            </button>
          </div>
          <p className="flow-muted audit-day-bills__meta">
            {[row.patient.file_no, row.bill_date].filter(Boolean).join(" · ")}
          </p>
          <div className="bill-stack">
            <div className="fset__scroll">
              <table className="flow-table" aria-label={`Bills of ${row.patient.name}`}>
                <thead>
                  <tr>
                    <th scope="col">S.No</th>
                    <th scope="col">Bill number</th>
                    <th scope="col">Date and time</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="audit-num">
                      Payable
                    </th>
                    <th scope="col">PDF</th>
                  </tr>
                </thead>
                <tbody>
                  {row.bills.map((bill, index) => (
                    <tr key={bill.id}>
                      <td data-label="S.No">{index + 1}</td>
                      <td data-label="Bill number">
                        <strong>{billNoText(bill)}</strong>
                        {bill.document === "credit_note" ? (
                          <div className="flow-muted">
                            Credit note for {dash(bill.original_bill_no)}
                          </div>
                        ) : null}
                      </td>
                      <td data-label="Date and time">
                        {formatDateTime(bill.bill_at || row.bill_date, { hour24: true })}
                      </td>
                      <td data-label="Status">
                        <AuditPill tone={STATUS_TONE[bill.status]}>
                          {labelOf(AUDIT_STATUSES, bill.status)}
                        </AuditPill>
                      </td>
                      <td data-label="Payable" className="audit-num">
                        {fromPaise(bill.payable)}
                      </td>
                      <td data-label="PDF" className="bill-items__actions">
                        <ViewBill billId={bill.id} billNo={bill.bill_no} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </aside>
      </div>
    </BillDialogLayer>
  );
}
