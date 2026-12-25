import { useId, useState } from "react";
import { X } from "lucide-react";
import Ico from "../giniflow/Ico";

export default function RejectForm({ placeholder, busy, onCancel, onConfirm }) {
  const [reason, setReason] = useState("");
  const id = useId();
  return (
    <form
      className="mreq-form mreq-form--reject"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onConfirm(reason.trim());
      }}
    >
      <label htmlFor={id}>Reason for rejecting (optional)</label>
      <input
        id={id}
        autoFocus
        value={reason}
        placeholder={placeholder}
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="mreq-actions">
        <button type="button" className="mreq-btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="mreq-btn mreq-btn--danger-solid" disabled={busy}>
          <Ico as={X} /> {busy ? "Rejecting…" : "Confirm reject"}
        </button>
      </div>
    </form>
  );
}
