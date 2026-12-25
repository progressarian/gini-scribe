import { useId } from "react";
import { TEAM_NOTE_HINT, TEAM_NOTE_MAX } from "../../../shared/testOrderNote.js";
import TextArea from "../ui/TextArea.jsx";

export default function TeamNoteInput({ value, onChange, label = "Staff note (optional)" }) {
  const id = useId();
  return (
    <div className="tst-noteform">
      <label className="cn-head" htmlFor={id}>
        {label}
      </label>
      <TextArea
        id={id}
        className="cp-inp"
        rows={2}
        maxLength={TEAM_NOTE_MAX}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`${id}-hint`}
        placeholder="e.g. patient is fasting, collect from left arm"
      />
      <span className="dp-hint" id={`${id}-hint`}>
        {TEAM_NOTE_HINT}
      </span>
    </div>
  );
}
