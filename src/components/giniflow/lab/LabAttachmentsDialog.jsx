import { useState } from "react";
import { Eye, FileText, Files, Trash2, TriangleAlert, Upload } from "lucide-react";
import { reportFileProblem } from "../../../../shared/reportFiles";
import { LAB_SIDE, LAB_SIDE_LABEL } from "../../../../shared/labRoute.js";
import {
  useAddLabAttachments,
  useLabAttachments,
  useRemoveLabAttachment,
} from "../../../queries/hooks/useGiniflowLab";
import ConfirmModal from "../../ui/ConfirmModal";
import PdfViewerModal from "../../visit/PdfViewerModal";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import DialogPatient from "./DialogPatient";
import ReasonField from "./ReasonField";
import { SavedReportList } from "./SavedReports";
import RemoveReportPdfDialog from "./RemoveReportPdfDialog";
import ReportDropZone from "./ReportDropZone";
import { countOf, reportTitle, uploadedText } from "./labDisplay";
import "./labDialogs.css";

const MIN_REASON = 3;

const sizeText = (bytes) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

function SideSection({ section, onPick, onView, onDelete }) {
  const label = LAB_SIDE_LABEL[section.side];
  if (!section.tests.length && !section.files.length) return null;
  const headingId = `lab-files-${section.side}`;
  return (
    <section className="lab-dlg__side" aria-labelledby={headingId}>
      <h3 id={headingId}>
        {label} <span className="badge b-pu">{countOf(section.files.length, "report")}</span>
      </h3>
      <p className="lab-dlg__hint">
        {section.tests.join(", ") || "No test is with this lab now. Earlier reports are kept."}
      </p>
      {section.files.length > 0 && (
        <ul className="lab-dlg__files">
          {section.files.map((file) => (
            <li key={file.docId}>
              <Ico as={FileText} size={16} />
              <div className="lab-dlg__file">
                <span title={file.fileName}>{file.fileName}</span>
                <small>{uploadedText(file)}</small>
              </div>
              <button
                type="button"
                className="st-btn st-btn-g"
                aria-label={`View ${file.fileName}`}
                onClick={() => onView(file)}
              >
                <Ico as={Eye} /> View
              </button>
              {section.canDelete && (
                <button
                  type="button"
                  className="st-btn st-btn-red"
                  aria-label={`Delete ${file.fileName}`}
                  onClick={() => onDelete(section, file)}
                >
                  <Ico as={Trash2} /> Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {section.canAdd ? (
        <ReportDropZone
          label={`Add ${label.toLowerCase()} reports`}
          inputLabel={`${label} report files`}
          onFiles={(files) => onPick(section, files)}
        />
      ) : (
        section.tests.length > 0 &&
        !section.files.length && <p className="lab-dlg__hint">No report uploaded yet.</p>
      )}
    </section>
  );
}

function ConfirmUpload({ target, section, files, onBack, onDone }) {
  const add = useAddLabAttachments();
  const [step, setStep] = useState(0);
  const [failed, setFailed] = useState([]);
  const waiting = failed.length ? failed.map((item) => item.file) : files;
  const label = LAB_SIDE_LABEL[section.side];
  const submit = () => {
    setFailed([]);
    add.mutate(
      {
        kind: target.kind,
        ref: target.ref,
        side: section.side,
        files: waiting,
        onProgress: setStep,
      },
      {
        onSuccess: (result) => {
          if (result.failed.length) setFailed(result.failed);
          else onDone(`${countOf(waiting.length, "report")} uploaded for ${target.patient.name}`);
        },
      },
    );
  };
  return (
    <ConfirmModal
      open
      width={560}
      variant="brand"
      icon={Upload}
      title={`Upload ${countOf(waiting.length, "file")} to ${label}?`}
      confirmLabel={
        add.isPending
          ? `Uploading ${step} of ${waiting.length}…`
          : failed.length
            ? "Try again"
            : "Upload"
      }
      cancelLabel="Back"
      busy={add.isPending}
      error={
        failed.length
          ? failed.map((item) => `${item.file.name}: ${item.message}`).join(" · ")
          : null
      }
      onConfirm={submit}
      onCancel={() => !add.isPending && onBack()}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={target.patient} visitDate={target.visitDate} />
          <p className="lab-dlg__line">
            <strong>For:</strong> {section.tests.join(", ")}
          </p>
          <ul className="lab-dlg__files">
            {waiting.map((file, index) => (
              <li key={`${file.name}-${index}`}>
                <Ico as={FileText} size={16} />
                <div className="lab-dlg__file">
                  <span title={file.name}>{file.name}</span>
                  <small>{sizeText(file.size)}</small>
                </div>
              </li>
            ))}
          </ul>
          <div className="lab-dlg__warn" role="note">
            <Ico as={TriangleAlert} />
            <ul>
              <li>
                Check the name on the report. The doctor and patient can see it once uploaded.
              </li>
              {!section.files.length && (
                <li>
                  {section.side === LAB_SIDE.OUTSIDE
                    ? "This marks the outside report as received."
                    : "This marks the in-house tests as finished, even if some results are not in."}
                </li>
              )}
            </ul>
          </div>
        </div>
      }
    />
  );
}

export function ConfirmDelete({ target, section, file, onBack, onDone }) {
  const remove = useRemoveLabAttachment();
  const [reason, setReason] = useState("");
  const last = section.files.length === 1 && section.tests.length > 0;
  const submit = () =>
    remove
      .mutateAsync({
        kind: target.kind,
        ref: target.ref,
        docId: file.docId,
        reason: reason.trim(),
      })
      .then(() => onDone(`${file.fileName} deleted for ${target.patient.name}`))
      .catch(() => {});
  return (
    <ConfirmModal
      open
      width={520}
      icon={Trash2}
      title="Delete this report?"
      confirmLabel={remove.isPending ? "Deleting…" : "Delete report"}
      cancelLabel="Back"
      confirmDisabled={reason.trim().length < MIN_REASON}
      busy={remove.isPending}
      error={
        remove.error
          ? remove.error?.response?.data?.error || "Could not delete the report. Try again."
          : null
      }
      onConfirm={submit}
      onCancel={() => !remove.isPending && onBack()}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={target.patient} visitDate={target.visitDate} />
          <p className="lab-dlg__line">
            <strong>{LAB_SIDE_LABEL[section.side]}:</strong> {file.fileName}
          </p>
          <div className="lab-dlg__warn is-danger" role="note">
            <Ico as={TriangleAlert} />
            <ul>
              <li>The file is removed from the patient&apos;s chart and cannot be restored.</li>
              {last && (
                <li>This is the only report from this lab, so its tests go back to waiting.</li>
              )}
              <li>Your name and reason are recorded.</li>
            </ul>
          </div>
          <ReasonField
            label="Reason (required)"
            value={reason}
            onChange={setReason}
            placeholder="For example: wrong patient's report"
          />
        </div>
      }
    />
  );
}

export default function LabAttachmentsDialog({ target, onClose, onToast }) {
  const { data, isLoading, isError, refetch } = useLabAttachments(target);
  const [viewing, setViewing] = useState(null);
  const [step, setStep] = useState(null);
  const [problem, setProblem] = useState(null);

  const back = () => setStep(null);
  const done = (message) => {
    setStep(null);
    onToast(message);
  };
  const pick = (section, files) => {
    const bad = files.map(reportFileProblem).filter(Boolean);
    setProblem(bad.length ? `${bad.join(" · ")}. Nothing was uploaded.` : null);
    if (!bad.length) setStep({ kind: "upload", section, files });
  };

  if (viewing) {
    return (
      <div data-popover-layer="">
        <PdfViewerModal
          doc={{
            id: viewing.docId,
            title: viewing.title || reportTitle(viewing.fileName, target.patient),
            doc_type: "lab_report",
          }}
          onClose={() => setViewing(null)}
        />
      </div>
    );
  }
  if (step?.kind === "upload") {
    return (
      <ConfirmUpload
        target={target}
        section={step.section}
        files={step.files}
        onBack={back}
        onDone={done}
      />
    );
  }
  if (step?.kind === "remove") {
    return (
      <RemoveReportPdfDialog
        target={target}
        patient={target.patient}
        visitDate={target.visitDate}
        docId={step.file.docId}
        onClose={back}
        onDone={done}
      />
    );
  }
  if (step?.kind === "delete") {
    return (
      <ConfirmDelete
        target={target}
        section={step.section}
        file={step.file}
        onBack={back}
        onDone={done}
      />
    );
  }
  return (
    <ConfirmModal
      open
      width={640}
      variant="brand"
      icon={Files}
      title="Lab reports"
      cancelLabel="Close"
      error={problem}
      onCancel={onClose}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={target.patient} visitDate={target.visitDate} />
          {isLoading ? (
            <LoadingRows label="Loading reports" rows={3} />
          ) : isError ? (
            <p className="lab-dlg__line">
              Unable to load the reports.{" "}
              <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
                Try again
              </button>
            </p>
          ) : (
            <>
              {data.savedCopies.length > 0 && (
                <section className="lab-dlg__side" aria-labelledby="lab-files-saved">
                  <h3 id="lab-files-saved">
                    Saved reports{" "}
                    <span className="badge b-pu">{countOf(data.savedCopies.length, "report")}</span>
                  </h3>
                  <SavedReportList
                    files={data.savedCopies}
                    onView={setViewing}
                    onRemove={(file) => setStep({ kind: "remove", file })}
                  />
                </section>
              )}
              {data.sides.map((section) => (
                <SideSection
                  key={section.side}
                  section={section}
                  onPick={pick}
                  onView={setViewing}
                  onDelete={(from, file) => setStep({ kind: "delete", section: from, file })}
                />
              ))}
            </>
          )}
        </div>
      }
    />
  );
}
