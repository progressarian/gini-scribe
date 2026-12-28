import { FileText, Receipt } from "lucide-react";
import Ico from "../giniflow/Ico";
import { dayText } from "../giniflow/lab/labDisplay";
import { fromPaise } from "../billing/format";
import { billStatusText } from "../billing/counter/lineText";
import { PdfButton } from "../billing/counter/PdfViewer";
import {
  billPdfHref,
  creditNotePdfHref,
  receiptPdfHref,
  refundReceiptPdfHref,
} from "../../queries/hooks/useBilling";
import { pharmacyBillHref } from "../../queries/hooks/usePatientHistory";
import RecordList from "./RecordList";

const isPharmacy = (bill) => bill.kind === "pharmacy";

const typeText = (bill) => {
  if (bill.isCreditNote) return isPharmacy(bill) ? "Pharmacy credit note" : "Credit note";
  return isPharmacy(bill) ? "Pharmacy bill" : "Hospital bill";
};

const statusOf = (bill) => {
  if (bill.status === "cancelled")
    return {
      text: bill.replacedBy ? `Replaced by ${bill.replacedBy}` : billStatusText(bill.status),
      tone: "b-red",
    };
  if (bill.status === "draft") return { text: billStatusText(bill.status), tone: "b-amb" };
  if (bill.editing) return { text: "Being changed", tone: "b-amb" };
  if (bill.isCreditNote) return { text: billStatusText(bill.status), tone: "b-ink" };
  if (bill.due > 0) {
    if (bill.payLater) return { text: "Due on credit", tone: "b-amb" };
    return { text: bill.paid > 0 ? "Partly paid" : "Due", tone: "b-amb" };
  }
  if (bill.refundOwed > 0) return { text: "Refund to pay", tone: "b-amb" };
  if (bill.returned > 0)
    return { text: bill.returned >= bill.total ? "Returned" : "Partly returned", tone: "b-ink" };
  return { text: "Paid", tone: "b-grn" };
};

const filesOf = (bill, patientId) => {
  if (!bill.hasPdf) return [];
  if (isPharmacy(bill))
    return [
      {
        label: bill.isCreditNote ? "Credit note" : "Bill",
        href: pharmacyBillHref(patientId, bill.id),
      },
    ];
  const main = bill.isCreditNote
    ? { label: "Credit note", href: creditNotePdfHref(bill.id) }
    : { label: "Bill", href: billPdfHref(bill.id) };
  if (!bill.hasReceipt) return [main];
  const receipt = bill.isCreditNote
    ? { label: "Refund receipt", href: refundReceiptPdfHref(bill.id) }
    : { label: "Receipt", href: receiptPdfHref(bill.id) };
  return [main, { ...receipt, icon: Receipt }];
};

function BillFiles({ bill, patientId }) {
  const files = filesOf(bill, patientId);
  if (!files.length) return <span className="pr-wait">No print for this bill</span>;
  const number = bill.billNo || "draft bill";
  return (
    <>
      {files.map(({ label, href, icon }) => (
        <PdfButton
          key={label}
          className="st-btn st-btn-g"
          href={href}
          title={`${label} ${number}`}
          fileName={`${label} ${number}.pdf`.replace(/[\s/]+/g, "-")}
          aria-label={`${label} ${number}`}
        >
          <Ico as={icon || FileText} size={13} /> {label}
        </PdfButton>
      ))}
    </>
  );
}

const amountsOf = (bill) => {
  const total = { label: "Total", value: fromPaise(bill.total) };
  const paid = { label: bill.isCreditNote ? "Refunded" : "Paid", value: fromPaise(bill.paid) };
  if (bill.isCreditNote || bill.status !== "final") return [total, paid];
  const extra = (label, amount) => (amount > 0 ? [{ label, value: fromPaise(amount) }] : []);
  return [
    total,
    ...extra("Returned", bill.returned),
    paid,
    ...extra("Refunded", bill.refunded),
    ...extra("Refund to pay", bill.refundOwed),
    { label: "Due", value: fromPaise(bill.due), strong: bill.due > 0 },
  ];
};

export default function BillsTab({ patientId }) {
  return (
    <RecordList
      patientId={patientId}
      section="bills"
      label="Bills"
      icon={Receipt}
      emptyText="This patient has no saved hospital or pharmacy bill."
      rowOf={(bill) => ({
        title: bill.billNo || "No number yet",
        badge: statusOf(bill),
        details: [
          dayText(bill.day),
          `${typeText(bill)}${bill.originalBillNo ? ` for ${bill.originalBillNo}` : ""}`,
        ],
        amounts: amountsOf(bill),
        open: <BillFiles bill={bill} patientId={patientId} />,
      })}
    />
  );
}
