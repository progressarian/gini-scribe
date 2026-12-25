import { Footprints } from "lucide-react";
import Ico from "./Ico";
import { whereIsPatient } from "../../lib/patientAway";
import "./patientAwayNote.css";

export default function PatientAwayNote({ patient, children }) {
  return (
    <div className="pt-away" role="status">
      <Ico as={Footprints} size={14} />
      <span>
        <strong>{whereIsPatient(patient)}.</strong> You can add data and save. The patient stays
        where they are.
      </span>
      {children}
    </div>
  );
}
