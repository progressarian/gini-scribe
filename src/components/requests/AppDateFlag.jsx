import "./DateChangeRequests.css";

const shortDate = (iso) =>
  new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

// Under a date cell: what the patient asked for in the app, or that the date
// shown was moved on their request, so the desk knows before it calls.
export default function AppDateFlag({ pending, approved }) {
  if (pending) {
    return (
      <span
        className="dcr-flag dcr-flag--pending"
        title="Decide it in Desk requests → Date changes"
      >
        Patient asked for {shortDate(pending.requested_date)} · app
      </span>
    );
  }
  if (approved) {
    return <span className="dcr-flag dcr-flag--approved">Approved · from app</span>;
  }
  return null;
}
