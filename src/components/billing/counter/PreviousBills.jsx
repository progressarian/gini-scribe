import { useState } from "react";
import { billPdfHref, creditNotePdfHref } from "../../../queries/hooks/useBilling";
import { fromPaise } from "../format";
import { fmtDate } from "../../../utils/helpers";
import { when } from "../importText";
import { billStatusText } from "./lineText";
import useAuthStore from "../../../stores/authStore";
import { REFUND_CAPABILITY, hasCapability } from "../../../../shared/permissions";
import RefundDialog from "./RefundDialog";
import { PdfButton } from "./PdfViewer";

function Credits({ bill }) {
  const credits = bill.credits;
  if (!credits) return null;
  const waiting = credits.request?.status === "pending";
  if (!credits.notes.length && !waiting) return null;
  return (
    <ul className="bc-refund__credits" aria-label={`Refunds on bill ${bill.bill_no}`}>
      {credits.notes.map((cn) => (
        <li key={cn.id}>
          <PdfButton
            className="bc-linkbtn"
            href={creditNotePdfHref(cn.id)}
            title={`Credit note ${cn.bill_no}`}
            fileName={`CreditNote_${cn.bill_no}.pdf`}
          >
            Refunded {fromPaise(cn.refunded)} on {cn.bill_no}
          </PdfButton>
          {cn.payable !== cn.refunded && (
            <span className="bc-head__meta"> · credited {fromPaise(cn.payable)}</span>
          )}
        </li>
      ))}
      {waiting && <li className="bc-head__meta">Refund requested — waiting for admin</li>}
    </ul>
  );
}

function ReplacedBy({ bill, bills }) {
  if (!bill.replaced_by_bill_id) return null;
  const by = bills.find((b) => b.id === bill.replaced_by_bill_id);
  return <div className="bc-head__meta">Replaced by {by?.bill_no ?? "a corrected bill"}</div>;
}

const isEmptyDraft = (b) =>
  b.status === "draft" &&
  !b.bill_no &&
  !(b.lines?.length ?? 0) &&
  b.totals.actual === 0 &&
  b.totals.paid === 0;

export const listedInvoices = (bills) =>
  bills.filter((b) => b.bill_type !== "credit_note" && !isEmptyDraft(b));

export default function PreviousBills({
  bills,
  patientName,
  onOpen,
  title = "Earlier bills on this visit",
  openDrafts = false,
}) {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const mayRefund = hasCapability(role, REFUND_CAPABILITY);
  const [refunding, setRefunding] = useState(null);
  const [showReplaced, setShowReplaced] = useState(false);
  const invoices = listedInvoices(bills);
  const replaced = invoices.filter((b) => b.replaced_by_bill_id).length;
  const shown = showReplaced ? invoices : invoices.filter((b) => !b.replaced_by_bill_id);
  if (!invoices.length) return null;

  return (
    <section className="bc-card" aria-label={title}>
      <h3 className="bc-card__title">
        {title}
        {replaced > 0 && (
          <button
            type="button"
            className="bc-linkbtn"
            aria-expanded={showReplaced}
            onClick={() => setShowReplaced((was) => !was)}
          >
            {showReplaced
              ? `Hide ${replaced} replaced bill${replaced === 1 ? "" : "s"}`
              : `Show ${replaced} replaced bill${replaced === 1 ? "" : "s"}`}
          </button>
        )}
      </h3>
      <div className="ltablewrap bc-stack">
        <table className="ltable" aria-label="Earlier bills">
          <thead>
            <tr>
              <th>Bill</th>
              <th>Status</th>
              <th>Actual</th>
              <th>Discount</th>
              <th>Patient pays</th>
              <th>Paid</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((b) => (
              <tr key={b.id}>
                <td data-label="Bill">
                  {b.bill_no || "Not numbered"}
                  {(b.finalised_at || b.cancelled_at) && (
                    <div className="bc-head__meta">{when(b.finalised_at || b.cancelled_at)}</div>
                  )}
                  {openDrafts && b.status === "draft" && (
                    <div className="bc-head__meta">{fmtDate(b.bill_date)}</div>
                  )}
                  {b.editing && <span className="badge b-amb">Being edited</span>}
                  {!b.editing && b.revision_no > 0 && (
                    <span className="badge b-blu">Revision {b.revision_no}</span>
                  )}
                  <ReplacedBy bill={b} bills={bills} />
                  <Credits bill={b} />
                </td>
                <td data-label="Status">{billStatusText(b.status)}</td>
                <td data-label="Actual">{fromPaise(b.totals.actual)}</td>
                <td data-label="Discount">{fromPaise(b.totals.discount)}</td>
                <td data-label="Patient pays">{fromPaise(b.totals.payable)}</td>
                <td data-label="Paid">{fromPaise(b.totals.paid)}</td>
                <td data-label="" className="bc-cell-actions bc-cell-actions--wrap">
                  {onOpen && (openDrafts || b.status !== "draft") && (
                    <button
                      type="button"
                      className="st-btn st-btn-g"
                      aria-label={`Open bill ${b.bill_no || "draft"}`}
                      onClick={() => onOpen(b)}
                    >
                      Open
                    </button>
                  )}
                  {mayRefund &&
                    b.status === "final" &&
                    !b.editing &&
                    b.credits?.request?.status !== "pending" && (
                      <button
                        type="button"
                        className="st-btn st-btn-g"
                        aria-label={`Refund on bill ${b.bill_no}`}
                        onClick={() => setRefunding(b)}
                      >
                        Refund
                      </button>
                    )}
                  <PdfButton
                    className="st-btn"
                    href={billPdfHref(b.id)}
                    title={`Bill ${b.bill_no || "draft"}`}
                    fileName={`Bill_${b.bill_no || b.id}.pdf`}
                    aria-label={`Print bill ${b.bill_no || "draft"}`}
                  >
                    Print
                  </PdfButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {refunding && (
        <RefundDialog
          bill={refunding}
          patientName={patientName}
          onClose={() => setRefunding(null)}
          onSent={() => setRefunding(null)}
        />
      )}
    </section>
  );
}
