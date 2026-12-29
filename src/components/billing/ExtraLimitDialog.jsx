import { useId, useState } from "react";
import { X } from "lucide-react";
import { useRemoveExtraLimit } from "../../queries/hooks/useBilling";
import TextArea from "../ui/TextArea.jsx";
import RequestDialog, { RequestFacts } from "./RequestDialog";
import { fromPaise, requestErrorOf } from "./format";

export default function ExtraLimitDialog({ request, onClose, onDone }) {
  const remove = useRemoveExtraLimit();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const noteId = useId();
  const { approved, standard, owed } = request.credit_limit;

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await remove.mutateAsync({ patientId: request.patient.id, note: note.trim() });
      onDone(`Extra limit removed — ${request.patient.name}`);
    } catch (err) {
      setError(requestErrorOf(err, "Could not remove the extra limit"));
    }
  };

  return (
    <RequestDialog
      title="Remove this patient's extra limit?"
      icon={X}
      danger
      error={error}
      submitLabel={remove.isPending ? "Removing…" : "Remove extra limit"}
      submitDisabled={remove.isPending || !note.trim()}
      onClose={onClose}
      onSubmit={submit}
    >
      <RequestFacts
        facts={[
          ["Patient", [request.patient.name, request.patient.file_no].filter(Boolean).join(" · ")],
          ["Extra limit", fromPaise(approved)],
          ["Usual limit", standard === null ? "No limit" : fromPaise(standard)],
          ["Credit used now", fromPaise(owed)],
        ]}
      />
      <p className="fset__cardsub">
        The usual limit applies to new pay later bills. Bills already made and money already owed do
        not change.
      </p>
      <div className="fset__field">
        <label htmlFor={noteId}>Reason (required)</label>
        <TextArea
          id={noteId}
          className="jb-assign"
          rows={3}
          maxLength={1000}
          required
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </RequestDialog>
  );
}
