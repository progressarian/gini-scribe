import { useEffect } from "react";
import { History } from "lucide-react";
import { canSeePatientBills } from "../../../shared/permissions";
import useAuthStore from "../../stores/authStore";
import ArrivalPanelHead from "../giniflow/reception/ArrivalPanelHead";
import PatientRecords from "./PatientRecords";

export default function PatientRecordsPanel({ patient, onClose }) {
  const seesBills = useAuthStore((s) => canSeePatientBills(s.currentDoctor));
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="detail-overlay"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className="detail-pane ci-pane"
        role="dialog"
        aria-modal="true"
        aria-label={`History of ${patient.name}`}
      >
        <PatientRecords
          inPanel
          patientId={patient.patientId}
          head={
            <ArrivalPanelHead
              arrival={patient}
              facts={[
                {
                  icon: History,
                  text: seesBills
                    ? "Old bills, prescriptions and reports"
                    : "Old prescriptions and reports",
                },
              ]}
              onClose={onClose}
            />
          }
        />
      </div>
    </div>
  );
}
