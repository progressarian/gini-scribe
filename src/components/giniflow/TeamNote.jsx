import { formatDateTime } from "../../../shared/dateFormat.js";

const clock = (iso) => formatDateTime(iso);

export default function TeamNote({ note }) {
  if (!note?.text) return null;
  const meta = [note.by, clock(note.at)].filter(Boolean).join(" · ");
  return (
    <span className="tst-teamnote">
      <strong>Staff note:</strong> {note.text}
      {meta && <span className="tst-teamnote-meta"> — {meta}</span>}
    </span>
  );
}
