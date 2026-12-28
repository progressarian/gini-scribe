import { useState } from "react";
import { FileText, Files, Printer } from "lucide-react";
import { reportHref, useAllLabReports } from "../../../queries/hooks/useGiniflowLab";
import ConfirmModal from "../../ui/ConfirmModal";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import DialogPatient from "./DialogPatient";
import ReportViewer, { viewableReport } from "./ReportViewer";
import { uploadedText } from "./labDisplay";
import "./labDialogs.css";

const ENTERED_REPORT = "Lab report";

const nameOf = ({ file, title }) => title || file?.title || file?.fileName || ENTERED_REPORT;

const detailOf = ({ file, at, saved, earlier }) =>
  `${earlier ? "Earlier version · " : ""}${saved ? "Saved " : ""}${uploadedText(file || { uploadedAt: at })}`;

function ReportRow({ name, detail, onPrint }) {
  return (
    <li>
      <div className="lab-files__name">
        <Ico as={FileText} size={16} />
        <div>
          <strong>{name}</strong>
          {detail && <small>{detail}</small>}
        </div>
      </div>
      <div className="lab-files__acts">
        <button
          type="button"
          className="st-btn st-btn-g"
          aria-label={`Print ${name}${detail ? `, ${detail}` : ""}`}
          onClick={onPrint}
        >
          <Ico as={Printer} /> Print
        </button>
      </div>
    </li>
  );
}

function AllReportsDialog({ targets, patient, fallbackOrderId, onClose }) {
  const { data, isLoading, isError, refetch } = useAllLabReports(targets);
  const [viewing, setViewing] = useState(null);

  if (viewing)
    return <ReportViewer report={viewing} patient={patient} onClose={() => setViewing(null)} />;

  const list = () => {
    if (isLoading) return <LoadingRows label="Loading reports" rows={3} />;
    if (isError)
      return (
        <p className="lab-files__note" role="alert">
          Unable to load the reports.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      );
    if (!data.length && !fallbackOrderId)
      return <p className="lab-files__note">No report to print yet.</p>;
    return (
      <ul className="lab-files" aria-label="All reports">
        {data.map((report) => (
          <ReportRow
            key={report.file ? report.file.docId : `${report.target.kind}:${report.target.ref}`}
            name={nameOf(report)}
            detail={detailOf(report)}
            onPrint={() => setViewing(viewableReport(report))}
          />
        ))}
        {!data.length && (
          <ReportRow
            name="Lab report"
            onPrint={() => setViewing({ href: reportHref(fallbackOrderId) })}
          />
        )}
      </ul>
    );
  };

  return (
    <ConfirmModal
      open
      width={600}
      variant="brand"
      icon={Files}
      title="All reports"
      cancelLabel="Close"
      onCancel={onClose}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={patient} />
          {list()}
        </div>
      }
    />
  );
}

export default function AllReportsButton({ targets, patient, fallbackOrderId = null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="st-btn st-btn-g"
        aria-haspopup="dialog"
        aria-label={`See all reports of ${patient.name}`}
        onClick={() => setOpen(true)}
      >
        <Ico as={Files} /> All reports
      </button>
      {open && (
        <AllReportsDialog
          targets={targets}
          patient={patient}
          fallbackOrderId={fallbackOrderId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
