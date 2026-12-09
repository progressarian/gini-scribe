const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : "";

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
