import "./DateChangeRequests.css";
import { formatDate } from "../../../shared/dateFormat.js";

const shortDate = (iso) => formatDate(String(iso).slice(0, 10));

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
