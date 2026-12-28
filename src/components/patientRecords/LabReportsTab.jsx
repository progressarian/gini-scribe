import { FileText, FlaskConical } from "lucide-react";
import Ico from "../giniflow/Ico";
import { dayText } from "../giniflow/lab/labDisplay";
import { PdfButton } from "../billing/counter/PdfViewer";
import { approvedReportHref } from "../../queries/hooks/usePatientHistory";
import DocumentButton from "./DocumentButton";
import RecordList from "./RecordList";

const reportName = (report) =>
  `Lab report ${report.labNo ? `${report.labNo} ` : ""}${dayText(report.day)}`;

function LabReportFile({ report, patientId }) {
  const title = reportName(report);
  if (!report.approved)
    return <DocumentButton documentId={report.documentId} docType="lab_report" title={title} />;
  return (
    <PdfButton
      className="st-btn st-btn-g"
      href={approvedReportHref(patientId, report)}
      title={title}
      fileName="lab-report.pdf"
      aria-label={`View ${title}`}
    >
      <Ico as={FileText} size={13} /> View
    </PdfButton>
  );
}

const statusOf = (report) =>
  report.approved ? { text: "Approved", tone: "b-grn" } : { text: "Uploaded file", tone: "b-ink" };

export default function LabReportsTab({ patientId }) {
  return (
    <RecordList
      patientId={patientId}
      section="lab-reports"
      label="Lab reports"
      icon={FlaskConical}
      emptyText="This patient has no approved lab report. Reports show here once the lab approves them."
      rowOf={(report) => ({
        title: report.tests.join(" · ") || report.title || "Lab report",
        badge: statusOf(report),
        details: [dayText(report.day), report.labNo && `Lab no. ${report.labNo}`],
        open: <LabReportFile report={report} patientId={patientId} />,
      })}
    />
  );
}
