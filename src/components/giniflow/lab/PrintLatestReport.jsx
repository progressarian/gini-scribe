import { useState } from "react";
import { Printer } from "lucide-react";
import { reportHref, useLatestLabReport } from "../../../queries/hooks/useGiniflowLab";
import { toast } from "../../../stores/uiStore";
import { errorOf } from "../../billing/format";
import Ico from "../Ico";
import ReportViewer, { viewableReport } from "./ReportViewer";

export default function PrintLatestReport({ targets, patient, fallbackOrderId = null }) {
  const latest = useLatestLabReport();
  const [report, setReport] = useState(null);

  const show = (found) => {
    if (found) return setReport(viewableReport(found));
    if (fallbackOrderId) return setReport({ href: reportHref(fallbackOrderId) });
    return toast("No report to print yet", "error");
  };
  const open = () =>
    latest.mutate(targets, {
      onSuccess: show,
      onError: (e) => toast(errorOf(e, "Could not open the report. Try again"), "error"),
    });

  return (
    <>
      <button
        type="button"
        className="st-btn st-btn-g"
        disabled={latest.isPending}
        aria-label={`Print latest report of ${patient.name}`}
        title="Print the latest report"
        onClick={open}
      >
        <Ico as={Printer} /> {latest.isPending ? "Opening…" : "Print"}
      </button>
      <ReportViewer report={report} patient={patient} onClose={() => setReport(null)} />
    </>
  );
}
