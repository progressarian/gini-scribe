import { ArrowLeft } from "lucide-react";
import Ico from "../Ico";
import RecentConsultChip from "../RecentConsultChip";
import { avatarColour, initials } from "../lab/labDisplay";
import { arrivalIdentity } from "./ArrivalCard";
import "./arrivalPanelHead.css";

export default function ArrivalPanelHead({
  arrival,
  category = null,
  facts = [],
  onClose,
  closeDisabled = false,
  children = null,
}) {
  const shown = facts.filter((fact) => fact?.text);
  return (
    <header className="rec-head">
      <span
        className="pc-av"
        style={{ background: avatarColour(arrival.patientId) }}
        aria-hidden="true"
      >
        {initials(arrival.name)}
      </span>
      <div className="rec-head__who">
        <h2 className="rec-head__name">
          <span>{arrival.name}</span>
          <RecentConsultChip recent={arrival.recentConsult} detail />
          {category && <span className={`badge ${category.cls}`}>{category.label}</span>}
        </h2>
        <p className="rec-head__meta">{arrivalIdentity(arrival)}</p>
        {shown.length > 0 && (
          <ul className="rec-head__facts">
            {shown.map((fact) => (
              <li key={fact.text}>
                {fact.icon && <Ico as={fact.icon} size={12} />}
                {fact.text}
              </li>
            ))}
          </ul>
        )}
        {children}
      </div>
      <button type="button" className="rec-head__back" disabled={closeDisabled} onClick={onClose}>
        <Ico as={ArrowLeft} size={14} /> Back
      </button>
    </header>
  );
}
