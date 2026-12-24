import { ChevronRight, Clock } from "lucide-react";
import Ico from "../Ico";
import { ageSex, avatarColour, initials } from "../lab/labDisplay";

const isPlainClick = (e) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && e.button === 0;

export default function DoctorQueueRow({
  href,
  onOpen,
  patient,
  active = false,
  when,
  priorityClass = "",
  tags,
  meta = [],
  side,
  children,
}) {
  return (
    <li>
      <a
        href={href}
        className={`pt-card lab-pt doc-row ${priorityClass}${active ? " is-active" : ""}`}
        aria-current={active ? "true" : undefined}
        onClick={(e) => {
          if (!isPlainClick(e)) return;
          e.preventDefault();
          onOpen();
        }}
      >
        <span
          className="pc-av"
          style={{ background: avatarColour(patient.patientId) }}
          aria-hidden="true"
        >
          {initials(patient.name)}
        </span>
        <div className="pc-body">
          <div className="pc-name">
            <span>{patient.name}</span>
            {patient.fileNo && <span className="badge b-ink">{patient.fileNo}</span>}
            {tags}
          </div>
          <div className="pc-meta doc-row__meta">
            {when && (
              <span className="doc-row__when">
                <Ico as={Clock} size={12} /> {when}
              </span>
            )}
            <span>{[ageSex(patient), ...meta].filter(Boolean).join(" · ")}</span>
          </div>
          {children}
        </div>
        {side && <div className="pc-r">{side}</div>}
        <span className="lab-pt__go">
          <Ico as={ChevronRight} size={16} />
        </span>
      </a>
    </li>
  );
}
