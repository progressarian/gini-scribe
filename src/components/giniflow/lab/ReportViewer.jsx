import { createPortal } from "react-dom";
import { labReportHref } from "../../../queries/hooks/useGiniflowLab";
import PdfViewer from "../../billing/counter/PdfViewer";
import PdfViewerModal from "../../visit/PdfViewerModal";
import { reportTitle } from "./labDisplay";

const typedTarget = ({ kind, ref }) => (kind === "case" ? { caseNo: ref } : { orderId: ref });

export const viewableReport = ({ file, target }) =>
  file ? { file } : { href: labReportHref(typedTarget(target)) };

export default function ReportViewer({ report, patient, onClose }) {
  if (report?.file)
    return createPortal(
      <PdfViewerModal
        doc={{
          id: report.file.docId,
          title: reportTitle(report.file.fileName, patient),
          file_name: report.file.fileName,
          doc_type: "lab_report",
        }}
        printable
        onClose={onClose}
      />,
      document.body,
    );
  return (
    <PdfViewer
      pdf={
        report?.href && {
          href: report.href,
          title: reportTitle("Lab report", patient),
          fileName: "lab-report.pdf",
        }
      }
      onClose={onClose}
    />
  );
}
