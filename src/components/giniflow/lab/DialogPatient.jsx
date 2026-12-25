import { shortDate } from "./labDisplay";

export default function DialogPatient({ patient, visitDate }) {
  return (
    <p className="lab-dlg__who">
      <strong>{patient.name}</strong>
      <span>
        {[patient.fileNo && `UHID ${patient.fileNo}`, visitDate && `Visit ${shortDate(visitDate)}`]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </p>
  );
}
