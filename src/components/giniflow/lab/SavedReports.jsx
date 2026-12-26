import { Eye, FileText } from "lucide-react";
import { useLabAttachments } from "../../../queries/hooks/useGiniflowLab";
import ReportShareButtons from "../../reports/ReportShareButtons";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import { reportTitle, uploadedText } from "./labDisplay";
import "./labDialogs.css";

export function SavedReportList({ files, onView }) {
  return (
    <ul className="lab-files" aria-label="Saved reports">
      {files.map((file) => (
        <li key={file.docId}>
          <div className="lab-files__name">
            <Ico as={FileText} size={16} />
            <div>
              <strong>{file.fileName}</strong>
              <small>
                {file.title} · Saved {uploadedText(file)}
              </small>
            </div>
          </div>
          <div className="lab-files__acts">
            <button
              type="button"
              className="st-btn st-btn-g"
              aria-label={`View saved ${file.fileName}, ${uploadedText(file)}`}
              onClick={() => onView(file)}
            >
              <Ico as={Eye} /> View
            </button>
            <ReportShareButtons documentId={file.docId} label={`Share saved ${file.fileName}`} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function SavedReports({ target, onView }) {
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
          onView={(file) =>
            onView({
              id: file.docId,
              title: reportTitle(file.fileName, target.patient),
              doc_type: "lab_report",
            })
          }
        />
      )}
    </div>
  );
}
