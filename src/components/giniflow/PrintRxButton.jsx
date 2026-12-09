import { useState } from "react";
import { Printer } from "lucide-react";
import Ico from "./Ico";
import usePrintBlob from "../../hooks/usePrintBlob";
import { fetchPrintableRx } from "../../queries/hooks/useGiniflowRx";
import useAuthStore from "../../stores/authStore";
import { hasCapability, CAPABILITIES } from "../../../shared/permissions";

export default function PrintRxButton({
  visitId,
  patientName,
  label = "Print Rx",
  className = "st-btn",
  onToast,
}) {
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const [printing, setPrinting] = useState(false);
  const printBlob = usePrintBlob();

  if (!visitId || !hasCapability(role, CAPABILITIES.GINIFLOW_PRINT_RX)) return null;

  const print = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      const blob = await fetchPrintableRx(visitId);
      printBlob(blob, `Prescription — ${patientName || "patient"}`);
    } catch (e) {
      onToast?.(e?.message || "The prescription could not be opened");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <button
      type="button"
      className={className}
      disabled={printing}
      aria-label={`Print ${patientName || "the patient"}'s prescription`}
      onClick={print}
    >
      <Ico as={Printer} size={13} /> {printing ? "Preparing…" : label}
    </button>
  );
}
