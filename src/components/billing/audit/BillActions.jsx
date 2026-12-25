import { useState } from "react";
import { FileText } from "lucide-react";
import DayBillsDialog from "./DayBillsDialog";
import ViewBill from "./ViewBill";

export default function BillActions({ row }) {
  const [open, setOpen] = useState(false);
  if (row.bill_count <= 1) return <ViewBill billId={row.bill_id} billNo={row.bill_no} />;
  return (
    <>
      <button
        type="button"
        className="flow-btn flow-btn-ghost flow-btn-mini"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`View ${row.bill_count} bills of ${row.patient.name}`}
      >
        <FileText size={13} aria-hidden="true" /> View bills ({row.bill_count})
      </button>
      <DayBillsDialog row={open ? row : null} onClose={() => setOpen(false)} />
    </>
  );
}
