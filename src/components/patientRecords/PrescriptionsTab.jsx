import { Pill } from "lucide-react";
import { doctorLabel } from "../../../shared/labOnly.js";
import { dayText } from "../giniflow/lab/labDisplay";
import DocumentButton from "./DocumentButton";
import RecordList from "./RecordList";

const SOURCE_LABEL = { visit: "Gini", scribe: "Scribe", healthray: "HealthRay" };

const rowOf = (rx) => ({
  title: rx.doctorName ? doctorLabel(rx.doctorName) : "Doctor not recorded",
  details: [dayText(rx.day), SOURCE_LABEL[rx.source] || "Uploaded"],
  open: (
    <DocumentButton
      documentId={rx.documentId}
      docType="prescription"
      title={`Prescription ${dayText(rx.day)}`}
      notReady={rx.notReady}
    />
  ),
});

export default function PrescriptionsTab({ patientId }) {
  return (
    <RecordList
      patientId={patientId}
      section="prescriptions"
      label="Prescriptions"
      icon={Pill}
      emptyText="This patient has no saved prescription."
      rowOf={rowOf}
    />
  );
}
