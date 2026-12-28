import RecentConsultChip from "../RecentConsultChip";
import { ageSex } from "./labDisplay";

export default function PatientIdentity({ name, age, sex, fileNo, recentConsult }) {
  const ageSexLabel = ageSex({ age, sex });
  return (
    <div className="dp-ident">
      <span className="dp-name">{name}</span>
      {ageSexLabel && <span className="dp-ident-meta">({ageSexLabel})</span>}
      {fileNo && <span className="dp-ident-meta">· {fileNo}</span>}
      <RecentConsultChip recent={recentConsult} detail />
    </div>
  );
}
