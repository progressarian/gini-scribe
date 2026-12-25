import { useId, useState } from "react";
import { LockOpen, X } from "lucide-react";
import RequestDialog, { RequestFacts } from "../billing/RequestDialog";
import { requestErrorOf, fromPaise } from "../billing/format";
import { RELEASE_REASON_MAX } from "../../../shared/reportRelease.js";
import TextArea from "../ui/TextArea.jsx";

export default function ReleaseNoteDialog({
  title,
  intro,
  patient,
  due = null,
  quote = null,
  label,
  required,
  submitLabel,
  pendingLabel,
  danger = false,
  failText,
  onSubmit,
  onClose,
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const noteId = useId();
  const errorId = useId();
  const missing = required && !note.trim();

  const submit = async (e) => {
    e.preventDefault();
    if (missing) {
      setError(`${label} is required.`);
      return;
    }
    setError("");
    setBusy(true);
    try {
      await onSubmit(note.trim());
    } catch (err) {
      setError(requestErrorOf(err, failText));
      setBusy(false);
    }
  };

  return (
    <RequestDialog
      title={title}
      icon={danger ? X : LockOpen}
      danger={danger}
      error={error}
      errorId={errorId}
      submitLabel={busy ? pendingLabel : submitLabel}
      submitDisabled={busy}
      onClose={onClose}
      onSubmit={submit}
    >
      <RequestFacts
        facts={[
          ["Patient", [patient.name, patient.file_no].filter(Boolean).join(" · ")],
          ["Visit", patient.visit_date],
          ["Bill due", due === null ? null : due > 0 ? fromPaise(due) : "No final bill due yet"],
        ]}
      />
      <p className="fset__cardsub">{intro}</p>
      {quote ? <p className="dreq__quote">{quote}</p> : null}
      <div className="fset__field">
        <label htmlFor={noteId}>
          {label}
          {required ? <span aria-hidden="true"> *</span> : null}
        </label>
        <TextArea
          id={noteId}
          className="jb-assign"
          rows={3}
          maxLength={RELEASE_REASON_MAX}
          required={required}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </RequestDialog>
  );
}
