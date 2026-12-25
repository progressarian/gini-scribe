import { useState } from "react";
import { Printer } from "lucide-react";
import Ico from "./Ico";
import usePrintBlob from "../../hooks/usePrintBlob";
import { fetchPrintableRx } from "../../queries/hooks/useGiniflowRx";
import useAuthStore from "../../stores/authStore";
import { hasCapability, CAPABILITIES } from "../../../shared/permissions";
import { doctorLabel } from "../../../shared/labOnly.js";

export default function PrintRxButton({
  visitId,
  patientName,
  doctor,
  label = "Print Rx",
  className = "st-btn",
  onToast,
}) {
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const [printing, setPrinting] = useState(false);
  const [doctors, setDoctors] = useState([]);
  const printBlob = usePrintBlob();

  if (!visitId || !hasCapability(role, CAPABILITIES.GINIFLOW_PRINT_RX)) return null;

  const print = async (chosen) => {
    if (printing) return;
    setPrinting(true);
    try {
      const blob = await fetchPrintableRx(visitId, chosen);
      printBlob(blob, `Prescription — ${patientName || "patient"}`);
    } catch (e) {
      if (e?.reason === "choose_doctor") return setDoctors(e.doctors || []);
      onToast?.(e?.message || "The prescription could not be opened");
    } finally {
      setPrinting(false);
    }
  };

  if (doctors.length) {
    return (
      <span role="group" aria-label={`Print ${patientName || "the patient"}'s prescriptions`}>
        {doctors.map((d) => (
          <button
            key={d.side}
            type="button"
            className={className}
            disabled={printing}
            onClick={() => print(d.side)}
          >
            <Ico as={Printer} size={13} /> {doctorLabel(d.doctorName)}
          </button>
        ))}
      </span>
    );
  }

  return (
    <button
      type="button"
      className={className}
      disabled={printing}
      aria-label={`Print ${patientName || "the patient"}'s prescription`}
      onClick={() => print(doctor)}
    >
      <Ico as={Printer} size={13} /> {printing ? "Preparing…" : label}
    </button>
  );
}
