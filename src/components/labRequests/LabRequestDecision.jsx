import { useId, useState } from "react";
import { Check, X } from "lucide-react";
import Ico from "../giniflow/Ico";
import TextArea from "../ui/TextArea.jsx";

const DECISIONS = {
  approved: {
    label: "Note for the patient (optional)",
    hint: "For example: Come Tuesday 9 AM, fasting",
    confirm: "Confirm approve",
    icon: Check,
    className: "station-bar-btn station-bar-btn--primary",
  },
  rejected: {
    label: "Reason, shown to the patient (optional)",
    hint: "For example: These tests were done last week",
    confirm: "Confirm reject",
    icon: X,
    className: "station-bar-btn labreq-reject labreq-reject--solid",
  },
};

export default function LabRequestDecision({ decision, onConfirm, onCancel }) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();
  const text = DECISIONS[decision];
  return (
    <form
      className="labreq-decision"
      onSubmit={async (e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        await onConfirm(decision, note.trim());
        setSaving(false);
      }}
    >
      <label htmlFor={id}>{text.label}</label>
      <TextArea
        id={id}
        rows={2}
        autoFocus
        value={note}
        placeholder={text.hint}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="labreq-actions">
        <button type="button" className="station-bar-btn" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className={text.className} disabled={saving}>
          <Ico as={text.icon} /> {saving ? "Saving…" : text.confirm}
        </button>
      </div>
    </form>
  );
}
