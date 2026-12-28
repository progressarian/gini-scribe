import { useState } from "react";
import { Eye, FileText, Trash2 } from "lucide-react";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../../shared/permissions";
import { useLabAttachments } from "../../../queries/hooks/useGiniflowLab";
import ReportShareButtons from "../../reports/ReportShareButtons";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import RemoveReportPdfDialog from "./RemoveReportPdfDialog";
import { uploadedText } from "./labDisplay";
import "./labDialogs.css";

export function SavedReportList({ files, onView, onRemove }) {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const canRemove = hasCapability(doctor, CAP.LAB_REPORT_VERIFY);
  return (
    <ul className="lab-files" aria-label="Saved reports">
      {files.map((file) => (
        <li key={file.docId}>
          <div className="lab-files__name">
            <Ico as={FileText} size={16} />
            <div>
              <strong>{file.title}</strong>
              <small>Saved {uploadedText(file)}</small>
            </div>
          </div>
          <div className="lab-files__acts">
            <button
              type="button"
              className="st-btn st-btn-g"
              aria-label={`View saved ${file.title}, ${uploadedText(file)}`}
              onClick={() => onView(file)}
            >
              <Ico as={Eye} /> View
            </button>
            <ReportShareButtons
              documentId={file.docId}
              fileName={file.fileName}
              label={`Share saved ${file.title}`}
            />
            {canRemove ? (
              <button
                type="button"
                className="st-btn st-btn-red"
                aria-label={`Remove saved ${file.title}, ${uploadedText(file)}`}
                onClick={() => onRemove(file)}
              >
                <Ico as={Trash2} /> Remove
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function SavedReports({ target, onView, onToast }) {
  const [removing, setRemoving] = useState(null);
  const { data, isLoading, isError, refetch } = useLabAttachments(target);
  return (
    <div className="dp-sec">
      <div className="dp-sec-title">Saved reports</div>
      {isLoading ? (
        <LoadingRows label="Loading saved reports" rows={1} />
      ) : isError ? (
        <p className="lab-files__note" role="alert">
          Unable to load the saved reports.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <SavedReportList
          files={data.savedCopies}
          onRemove={setRemoving}
          onView={(file) =>
            onView({
              id: file.docId,
              title: file.title,
              doc_type: "lab_report",
            })
          }
        />
      )}
      {removing ? (
        <RemoveReportPdfDialog
          target={target}
          patient={target.patient}
          visitDate={target.visitDate}
          docId={removing.docId}
          onClose={() => setRemoving(null)}
          onDone={(message) => {
            setRemoving(null);
            onToast(message);
          }}
        />
      ) : null}
    </div>
  );
}
