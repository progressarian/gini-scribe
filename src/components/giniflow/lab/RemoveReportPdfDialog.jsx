import { useState } from "react";
import { Trash2, TriangleAlert } from "lucide-react";
import { useLabAttachments, useRemoveReportPdfs } from "../../../queries/hooks/useGiniflowLab";
import { errorOf } from "../../billing/format";
import Checkbox from "../../ui/Checkbox";
import ConfirmModal from "../../ui/ConfirmModal";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import DialogPatient from "./DialogPatient";
import ReasonField from "./ReasonField";
import { countOf, uploadedText } from "./labDisplay";
import "./labDialogs.css";

const MIN_REASON = 3;

export default function RemoveReportPdfDialog({
  target,
  patient,
  visitDate,
  docId = null,
  onClose,
  onDone,
}) {
  const { data, isLoading, isError, refetch } = useLabAttachments(target);
  const remove = useRemoveReportPdfs();
  const [ticked, setTicked] = useState(docId ? [docId] : null);
  const [reason, setReason] = useState("");
  const issuedId = data?.issued?.docId;
  const files = data ? [data.issued, ...data.savedCopies].filter(Boolean) : [];
  const chosen = files.map((file) => file.docId).filter((id) => !ticked || ticked.includes(id));
  const tick = (id, on) => setTicked(on ? [...chosen, id] : chosen.filter((item) => item !== id));
  const keepsIssued = Boolean(issuedId) && !chosen.includes(issuedId);

  const submit = () =>
    remove.mutate(
      {
        [target.kind === "case" ? "caseNo" : "orderId"]: target.ref,
        docIds: chosen,
        reason: reason.trim(),
      },
      { onSuccess: () => onDone(`${countOf(chosen.length, "PDF")} removed for ${patient.name}`) },
    );

  return (
    <ConfirmModal
      open
      width={560}
      icon={Trash2}
      title="Remove report PDF?"
      confirmLabel={remove.isPending ? "Removing…" : `Remove ${countOf(chosen.length, "PDF")}`}
      confirmDisabled={!chosen.length || reason.trim().length < MIN_REASON}
      busy={remove.isPending}
      error={remove.isError ? errorOf(remove.error, "Could not remove the PDF. Try again") : null}
      onConfirm={submit}
      onCancel={() => !remove.isPending && onClose()}
      message={
        <div className="gf gf-layer lab-dlg">
          <DialogPatient patient={patient} visitDate={visitDate} />
          {isLoading ? (
            <LoadingRows label="Loading report PDFs" rows={2} />
          ) : isError ? (
            <p className="lab-dlg__line">
              Unable to load the PDFs.{" "}
              <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
                Try again
              </button>
            </p>
          ) : (
            <ul className="lab-dlg__files" aria-label="PDFs to remove">
              {files.map((file) => (
                <li key={file.docId}>
                  <label className="lab-dlg__pick">
                    <Checkbox
                      checked={chosen.includes(file.docId)}
                      disabled={remove.isPending}
                      onChange={(on) => tick(file.docId, on)}
                    />
                    <span className="lab-dlg__file">
                      <span title={file.title}>{file.title}</span>
                      <small>
                        {file.docId === issuedId
                          ? "Issued report. The patient can open it"
                          : `Saved file, ${uploadedText(file)}`}
                      </small>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="lab-dlg__warn is-danger" role="note">
            <Ico as={TriangleAlert} />
            <ul>
              {keepsIssued ? (
                <li>The issued report is not ticked, so the patient can still open it.</li>
              ) : issuedId ? (
                <li>The QR and shared links stop working, even on paper already printed.</li>
              ) : null}
              <li>
                Only the PDF is removed. The approved values stay on the patient&apos;s record, so
                correct the wrong value and approve again to make a new report.
              </li>
              <li>This cannot be undone. Your name and reason are recorded.</li>
            </ul>
          </div>
          <ReasonField
            label="Reason (required)"
            value={reason}
            onChange={setReason}
            placeholder="For example: wrong value approved"
          />
        </div>
      }
    />
  );
}
