import { useState } from "react";
import ConfirmModal from "../../components/ui/ConfirmModal";
import FormField from "../../components/ui/FormField";
import {
  usePrivacyRequest,
  useRecordCopy,
  useUpdatePrivacyRequest,
} from "../../queries/hooks/usePrivacy";
import { toast } from "../../stores/uiStore";
import {
  NEXT_STATUSES,
  REQUEST_KINDS,
  REQUEST_STATUSES,
  labelIn,
} from "../../../shared/privacyRequests";
import { dayText, whenText } from "./PrivacyTable";

function RecordCopy({ id }) {
  const download = useRecordCopy(id);
  return (
    <div>
      <button
        type="button"
        className="flow-btn flow-btn-ghost"
        disabled={download.isPending}
        onClick={() => download.mutate()}
      >
        {download.isPending ? "Preparing…" : "Download copy of records (PDF)"}
      </button>
      {download.isError && <p role="alert">Could not prepare the copy. Try again.</p>}
    </div>
  );
}

export default function RequestDialog({ id, onClose }) {
  const { data: request, isError } = usePrivacyRequest(id);
  const update = useUpdatePrivacyRequest(id);
  const [status, setStatus] = useState("");
  const [note, setNote] = useState("");
  const choices = request ? NEXT_STATUSES[request.status] : [];

  const submit = async () => {
    try {
      await update.mutateAsync({ status, note: note.trim() });
      toast(`Request marked ${labelIn(REQUEST_STATUSES, status).toLowerCase()}.`, "success");
      onClose();
    } catch {
      setStatus("");
    }
  };

  return (
    <ConfirmModal
      open
      width={560}
      variant="primary"
      title={request ? `${labelIn(REQUEST_KINDS, request.kind)} request` : "Privacy request"}
      message={
        request ? (
          <div className="priv__form">
            <dl className="priv__facts">
              <dt>Patient</dt>
              <dd>
                {[request.patient_name, request.file_no].filter(Boolean).join(" · ") ||
                  `Patient #${request.patient_id}`}
              </dd>
              <dt>Status</dt>
              <dd>{labelIn(REQUEST_STATUSES, request.status)}</dd>
              <dt>Due</dt>
              <dd>
                {dayText(request.due_on)}
                {request.overdue && <span className="priv__overdue">Overdue</span>}
              </dd>
              <dt>Details</dt>
              <dd className="priv__text">{request.details}</dd>
            </dl>
            {request.kind === "access" && <RecordCopy id={id} />}
            <ol className="priv__events">
              {request.events.map((e) => (
                <li key={e.id}>
                  <b>{labelIn(REQUEST_STATUSES, e.status)}</b> · {whenText(e.at)} ·{" "}
                  {e.doctor_name || "Former staff"}
                  <span className="priv__text">{e.note}</span>
                </li>
              ))}
            </ol>
            {choices.length > 0 && (
              <>
                <FormField label="Move to" required>
                  <select
                    className="priv__input"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="">Choose a status</option>
                    {choices.map((value) => (
                      <option key={value} value={value}>
                        {labelIn(REQUEST_STATUSES, value)}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField
                  label="What was done, or why it was rejected"
                  required
                  hint="Completed and rejected requests can't be reopened."
                >
                  <textarea
                    className="priv__input"
                    rows={3}
                    maxLength={2000}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </FormField>
              </>
            )}
          </div>
        ) : isError ? (
          <p role="alert">Unable to load this request. Close it and try again.</p>
        ) : (
          <p>Loading…</p>
        )
      }
      cancelLabel="Close"
      confirmLabel={update.isPending ? "Saving…" : "Save update"}
      confirmDisabled={!status || note.trim().length < 5}
      busy={update.isPending}
      error={
        update.isError
          ? update.error?.response?.data?.error || "Could not save the update. Try again."
          : null
      }
      onConfirm={choices.length ? submit : undefined}
      onCancel={onClose}
    />
  );
}
