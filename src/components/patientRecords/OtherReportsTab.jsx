import { Files } from "lucide-react";
import { dayText } from "../giniflow/lab/labDisplay";
import DocumentButton from "./DocumentButton";
import RecordList from "./RecordList";

const TYPE_LABEL = {
  machine: "Machine test",
  imaging: "Imaging",
  radiology: "Radiology",
  echo: "Echo",
  eye: "Eye",
  abi: "ABI",
  vpt: "VPT",
  blood_test: "Blood test",
  discharge: "Discharge summary",
  referral: "Referral",
};

const typeText = (report) => TYPE_LABEL[report.type] || "Other report";

const rowOf = (report) => {
  const title = report.title || typeText(report);
  return {
    title,
    details: [dayText(report.day), typeText(report)],
    open: (
      <DocumentButton
        documentId={report.documentId}
        docType={report.type}
        title={title}
        notReady={report.notReady}
      />
    ),
  };
};

export default function OtherReportsTab({ patientId }) {
  return (
    <RecordList
      patientId={patientId}
      section="other-reports"
      label="Other reports"
      icon={Files}
      emptyText="This patient has no X-ray, Echo, ECG, discharge or other report."
      rowOf={rowOf}
    />
  );
}
