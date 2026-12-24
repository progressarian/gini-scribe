import { Eye } from "lucide-react";
import Ico from "./Ico";
import { useEffect, useState } from "react";
import PdfViewerModal from "../visit/PdfViewerModal";
import { fetchRxPreview } from "../../queries/hooks/useGiniflowMo";
import FinalizeChecklist from "./FinalizeChecklist";

export default function RxPreviewButton({
  visitId,
  patient,
  canFinalize,
  unsent,
  onBeforeOpen,
  className = "st-btn",
  disabled = false,
  onToast,
}) {
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  const open = async () => {
    setLoading(true);
    try {
      await onBeforeOpen?.();
      const { pdf, check } = await fetchRxPreview(visitId);
      setPreview({ url: URL.createObjectURL(pdf), check });
    } catch (e) {
      onToast?.(e?.message || "The preview could not be opened. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const title = `Draft prescription — ${patient.name}${patient.fileNo ? ` (${patient.fileNo})` : ""}`;

  return (
    <>
      <button type="button" className={className} disabled={disabled || loading} onClick={open}>
        <Ico as={Eye} /> {loading ? "Preparing preview…" : "Preview prescription"}
      </button>
      {preview && (
        <PdfViewerModal
          src={{
            url: preview.url,
            mimeType: "application/pdf",
            fileName: title,
            title,
            docDate: patient.visitDate,
          }}
          notice={
            <FinalizeChecklist check={preview.check} canFinalize={canFinalize} unsent={unsent} />
          }
          onClose={() => setPreview(null)}
        />
      )}
    </>
  );
}
