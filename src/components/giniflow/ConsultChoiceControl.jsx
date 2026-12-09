import { useEffect, useRef, useState } from "react";
import ConsultTypePicker from "./ConsultTypePicker";
import useAuthStore from "../../stores/authStore";
import { useConsultChoice } from "../../queries/hooks/useGiniflowJourney";
import {
  DESK_CONSULT_CHOICES,
  consultChoiceLock,
  consultChoiceOf,
} from "../../../shared/directConsult.js";

export default function ConsultChoiceControl({ visitId, steps, visitStatus, patient, className }) {
  const save = useConsultChoice();
  const [done, setDone] = useState("");
  const doctorsList = useAuthStore((st) => st.doctorsList);
  const fetchDoctorsList = useAuthStore((st) => st.fetchDoctorsList);
  const asked = useRef(false);
  useEffect(() => {
    if (doctorsList?.length || asked.current) return;
    asked.current = true;
    fetchDoctorsList();
  }, [doctorsList, fetchDoctorsList]);
  const doctor = (doctorsList || []).find((d) => d.id === patient.assignedDoctorId);
  const current = consultChoiceOf(steps);
  if (!doctor?.chief_step || patient.consultsDirect || !current) return null;

  const change = async (choice) => {
    setDone("");
    await save.mutateAsync({ visitId, choice });
    const label = DESK_CONSULT_CHOICES.find((c) => c.value === choice)?.label;
    setDone(`Consultation type changed to ${label}.`);
  };

  return (
    <div className={className}>
      <ConsultTypePicker
        value={current}
        onChange={change}
        patient={patient}
        chiefName={doctor.name}
        lockedNote={consultChoiceLock(steps, visitStatus)}
      />
      {done && (
        <p className="ctype__done" role="status">
          {done}
        </p>
      )}
    </div>
  );
}
