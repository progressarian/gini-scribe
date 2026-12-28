import { useRef, useState } from "react";
import { Eye, FileText, RefreshCw, Trash2 } from "lucide-react";
import { REPORT_FILES, reportFileProblem } from "../../../../shared/reportFiles";
import { LAB_SIDE_LABEL } from "../../../../shared/labRoute.js";
import { useLabAttachments, useReplaceLabAttachment } from "../../../queries/hooks/useGiniflowLab";
import ReportShareButtons from "../../reports/ReportShareButtons";
import ConfirmModal from "../../ui/ConfirmModal";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import DialogPatient from "./DialogPatient";
import { ConfirmDelete } from "./LabAttachmentsDialog";
import { reportTitle, uploadedText } from "./labDisplay";
import "./labDialogs.css";

function ConfirmReplace({ target, file, next, onBack, onDone }) {
  const replace = useReplaceLabAttachment();
  const submit = () =>
    replace
      .mutateAsync({ kind: target.kind, ref: target.ref, docId: file.docId, file: next })
      .then(() => onDone(`${file.fileName} replaced with ${next.name}`))
      .catch(() => {});
  return (
    <ConfirmModal
      open
      width={520}
      variant="brand"
      icon={RefreshCw}
      title="Replace this report?"
      confirmLabel={replace.isPending ? "Replacing…" : "Replace report"}
      cancelLabel="Back"
      busy={replace.isPending}
      error={
        replace.error
          ? replace.error?.response?.data?.error || "Could not replace the report. Try again."
          : null
      }
      onConfirm={submit}
      onCancel={() => !replace.isPending && onBack()}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={target.patient} visitDate={target.visitDate} />
          <p className="lab-dlg__line">
            <strong>Old file:</strong> {file.fileName}
          </p>
          <p className="lab-dlg__line">
            <strong>New file:</strong> {next.name}
          </p>
          <p className="lab-dlg__hint">
            The old file is deleted and cannot be restored. Links already sent to the patient open
            the new file.
          </p>
        </div>
      }
    />
  );
}

export default function LabReportFiles({ target, locked = false, busy, onView, onToast }) {
  const { data, isLoading, isError, refetch } = useLabAttachments(target);
  const input = useRef(null);
  const [step, setStep] = useState(null);

  if (isLoading) return <LoadingRows label="Loading reports" rows={1} />;
  if (isError)
    return (
      <p className="lab-files__note" role="alert">
        Unable to load the reports.{" "}
        <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
          Try again
        </button>
      </p>
    );

  const sections = data.sides.filter((section) => section.files.length);
  if (!sections.length)
    return <p className="lab-files__note">The file is still being added to the chart.</p>;

  const done = (message) => {
    setStep(null);
    onToast(message);
  };
  const pickReplacement = (file) => {
    if (!file) return;
    const problem = reportFileProblem(file);
    if (problem) {
      setStep(null);
      onToast(`${problem} — nothing was replaced`);
      return;
    }
    setStep((current) => ({ ...current, kind: "replace", next: file }));
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={REPORT_FILES}
        aria-label="Replacement report file"
        hidden
        onChange={(e) => {
          pickReplacement(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <ul className="lab-files" aria-label="Uploaded reports">
        {sections.flatMap((section) =>
          section.files.map((file) => (
            <li key={file.docId}>
              <div className="lab-files__name">
                <Ico as={FileText} size={16} />
                <div>
                  <strong>{file.fileName}</strong>
                  <small>
                    {sections.length > 1 ? `${LAB_SIDE_LABEL[section.side]} · ` : ""}
                    {uploadedText(file)}
                  </small>
                </div>
              </div>
              <div className="lab-files__acts">
                <button
                  type="button"
                  className="st-btn st-btn-g"
                  aria-label={`View ${file.fileName}`}
                  onClick={() =>
                    onView({
                      id: file.docId,
                      title: reportTitle(file.fileName, target.patient),
                      doc_type: "lab_report",
                    })
                  }
                >
                  <Ico as={Eye} /> View
                </button>
                <ReportShareButtons
                  documentId={file.docId}
                  fileName={file.fileName}
                  label={`Share ${file.fileName}`}
                />
                {section.canAdd && section.canDelete && !locked && (
                  <button
                    type="button"
                    className="st-btn st-btn-g"
                    aria-label={`Replace ${file.fileName}`}
                    disabled={busy}
                    onClick={() => {
                      setStep({ kind: "pick", section, file });
                      input.current?.click();
                    }}
                  >
                    <Ico as={RefreshCw} /> Replace
                  </button>
                )}
                {section.canDelete && !locked && (
                  <button
                    type="button"
                    className="st-btn st-btn-red"
                    aria-label={`Delete ${file.fileName}`}
                    disabled={busy}
                    onClick={() => setStep({ kind: "delete", section, file })}
                  >
                    <Ico as={Trash2} /> Delete
                  </button>
                )}
              </div>
            </li>
          )),
        )}
      </ul>
      {step?.kind === "replace" && (
        <ConfirmReplace
          target={target}
          file={step.file}
          next={step.next}
          onBack={() => setStep(null)}
          onDone={done}
        />
      )}
      {step?.kind === "delete" && (
        <ConfirmDelete
          target={target}
          section={step.section}
          file={step.file}
          onBack={() => setStep(null)}
          onDone={done}
        />
      )}
    </>
  );
}
