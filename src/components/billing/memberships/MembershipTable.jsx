import { Pencil } from "lucide-react";
import { fmtDate } from "../../../utils/helpers";
import Ico from "../../giniflow/Ico";
import { StatusBadge } from "../counter/MembershipsPanel";
import PendingAppointments from "./PendingAppointments";
import VisitsLeft from "./VisitsLeft";

export default function MembershipTable({ rows, onOpen, onEdit }) {
  return (
    <table className="brpt-table blist-table mreg-table" aria-label="Membership cards">
      <thead>
        <tr>
          <th scope="col">Member</th>
          <th scope="col">Card</th>
          <th scope="col">Visits left</th>
          <th scope="col">Next appointment</th>
          <th scope="col">Last visit</th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td>
              <strong>{row.holder.name}</strong>
              <div className="blist-sub">
                {row.holder.file_no || "No file number"}
                {row.holder.phone ? ` · ${row.holder.phone}` : ""}
              </div>
              <div className="blist-sub">
                {row.started_on
                  ? `Member since ${fmtDate(row.started_on)}`
                  : "Start date not recorded"}
              </div>
            </td>
            <td>
              <div className="mreg-card">
                <span className="blist-strong blist-nowrap">{row.card_no}</span>
                <StatusBadge status={row.status} />
              </div>
              <div className="blist-sub">{row.plan.name}</div>
              <div className="blist-sub">
                {row.source === "import"
                  ? "Bought before Scribe billing"
                  : `Bill ${row.sold_bill_no || "—"}`}
              </div>
            </td>
            <td>
              <VisitsLeft label="Consultations" left={row.consult_left} total={row.consult_total} />
              <VisitsLeft label="Dietitian" left={row.dietitian_left} total={row.dietitian_total} />
            </td>
            <td data-label="Next appointment">
              <PendingAppointments appointments={row.appointments} />
            </td>
            <td data-label="Last visit" className="blist-nowrap">
              {row.last_visit_on ? (
                fmtDate(row.last_visit_on)
              ) : (
                <span className="mreg-none">None yet</span>
              )}
            </td>
            <td className="blist-action">
              {onEdit ? (
                <button
                  type="button"
                  className="station-bar-btn"
                  aria-label={`Edit card ${row.card_no} of ${row.holder.name}`}
                  onClick={() => onEdit(row.id)}
                >
                  <Ico as={Pencil} /> Edit
                </button>
              ) : null}
              <button
                type="button"
                className="station-bar-btn station-bar-btn--open"
                aria-label={`Open card ${row.card_no} of ${row.holder.name}`}
                onClick={() => onOpen(row.id)}
              >
                Open card
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
