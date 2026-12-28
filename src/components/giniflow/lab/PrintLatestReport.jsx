import { useState } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import {
  labReportHref,
  reportHref,
  useLatestLabReport,
} from "../../../queries/hooks/useGiniflowLab";
import { toast } from "../../../stores/uiStore";
import PdfViewer from "../../billing/counter/PdfViewer";
import { errorOf } from "../../billing/format";
import PdfViewerModal from "../../visit/PdfViewerModal";
import Ico from "../Ico";
import { reportTitle } from "./labDisplay";

const typedTarget = ({ kind, ref }) => (kind === "case" ? { caseNo: ref } : { orderId: ref });

export default function PrintLatestReport({ targets, patient, fallbackOrderId = null }) {
  const latest = useLatestLabReport();
  const [report, setReport] = useState(null);
  const close = () => setReport(null);

  const show = (found) => {
    if (found?.file) return setReport({ doc: found.file });
    const href = found
      ? labReportHref(typedTarget(found.target))
      : fallbackOrderId && reportHref(fallbackOrderId);
    if (!href) return toast("No report to print yet", "error");
    return setReport({ pdf: { href } });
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
      {report?.doc
        ? createPortal(
            <PdfViewerModal
              doc={{
                id: report.doc.docId,
                title: reportTitle(report.doc.fileName, patient),
                file_name: report.doc.fileName,
                doc_type: "lab_report",
              }}
              printable
              onClose={close}
            />,
            document.body,
          )
        : null}
      <PdfViewer
        pdf={
          report?.pdf && {
            ...report.pdf,
            title: reportTitle("Lab report", patient),
            fileName: "lab-report.pdf",
          }
        }
        onClose={close}
      />
    </>
  );
}
