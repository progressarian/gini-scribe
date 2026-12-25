import { FileText } from "lucide-react";
import { auditBillPdfHref } from "../../../queries/hooks/useBillingAudit";
import { PdfButton } from "../counter/PdfViewer";

export default function ViewBill({ billId, billNo }) {
  if (!billId) return <span className="flow-muted">No Scribe bill</span>;
  const name = billNo || "draft";
  return (
    <PdfButton
      className="flow-btn flow-btn-ghost flow-btn-mini"
      href={auditBillPdfHref(billId)}
      title={`Bill ${name}`}
      fileName={`Bill_${billNo || "draft"}.pdf`}
      aria-label={`View bill ${name}`}
    >
      <FileText size={13} aria-hidden="true" /> View bill
    </PdfButton>
  );
}
