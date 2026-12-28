import { useState } from "react";
import { createPortal } from "react-dom";
import { FileText } from "lucide-react";
import Ico from "../giniflow/Ico";
import PdfViewerModal from "../visit/PdfViewerModal";

export default function DocumentButton({ documentId, docType, title, notReady }) {
  const [open, setOpen] = useState(false);
  if (notReady) return <span className="pr-wait">{notReady}</span>;
  return (
    <>
      <button
        type="button"
        className="st-btn st-btn-g"
        aria-label={`View ${title}`}
        onClick={() => setOpen(true)}
      >
        <Ico as={FileText} size={13} /> View
      </button>
      {open &&
        createPortal(
          <PdfViewerModal
            doc={{ id: documentId, title, doc_type: docType }}
            printable
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}
