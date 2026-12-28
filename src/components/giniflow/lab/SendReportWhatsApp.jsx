import { MessageCircle } from "lucide-react";
import { isValidMobile, toLocal10 } from "../../../../shared/phone";
import { useLatestLabReport } from "../../../queries/hooks/useGiniflowLab";
import useReportChat from "../../reports/useReportChat";
import Ico from "../Ico";

export default function SendReportWhatsApp({ targets, patient }) {
  const latest = useLatestLabReport();
  const reachable = isValidMobile(toLocal10(patient.phone));

  const loadReport = async () => {
    const report = await latest.mutateAsync(targets);
    const documentId = report?.file?.docId ?? report?.docId;
    if (!documentId)
      throw new Error("Approve the results first. Only an approved report can be sent");
    const fileName = report.file?.fileName ?? `${report.title.replace(/[\\/:*?"<>|]+/g, "-")}.pdf`;
    return { documentId, fileName };
  };
  const chat = useReportChat(loadReport);

  return (
    <button
      type="button"
      className="st-btn st-btn-g"
      disabled={chat.busy || !reachable}
      aria-label={`Send latest report to ${patient.name} on WhatsApp`}
      title={
        reachable
          ? "Downloads the PDF and opens WhatsApp for this patient"
          : "No valid mobile number is saved for this patient"
      }
      onClick={chat.start}
    >
      <Ico as={MessageCircle} /> {chat.busy ? "Opening…" : "WhatsApp"}
    </button>
  );
}
