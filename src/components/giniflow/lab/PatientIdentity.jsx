import RecentConsultChip from "../RecentConsultChip";
import { ageSex } from "./labDisplay";

export default function PatientIdentity({ name, age, sex, fileNo, phone, recentConsult }) {
  const ageSexLabel = ageSex({ age, sex });
  return (
    <div className="dp-ident">
      <span className="dp-name">{name}</span>
      {ageSexLabel && <span className="dp-ident-meta">({ageSexLabel})</span>}
      {fileNo && <span className="dp-ident-meta">· {fileNo}</span>}
      {phone && (
        <a className="hp-phone" href={`tel:${phone}`}>
          {phone}
        </a>
      )}
      <RecentConsultChip recent={recentConsult} detail />
    </div>
  );
}
