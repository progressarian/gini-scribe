import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import Ico from "../Ico";
import { REPORT_FILES } from "../../../../shared/reportFiles";

export default function ReportDropZone({
  busy,
  onFile,
  onFiles,
  label = "Tap or drop the lab report here",
  inputLabel = "Lab report file",
  children,
}) {
  const input = useRef(null);
  const [dragging, setDragging] = useState(false);
  const take = (list) => {
    const files = [...(list || [])];
    if (!files.length) return;
    if (onFiles) onFiles(files);
    else onFile(files[0]);
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={REPORT_FILES}
        aria-label={inputLabel}
        multiple={!!onFiles}
        hidden
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className={`upload-area lab-drop${dragging ? " drag" : ""}`}
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!busy) take(e.dataTransfer.files);
        }}
      >
        <span className="ua-ico">
          <Ico as={FileUp} size={22} />
        </span>
        <span className="lab-drop__text">
          <span className="ua-t">{busy ? "Uploading…" : label}</span>
          <span className="ua-s">PDF · DOCX · JPG · PNG accepted · Max 5MB</span>
        </span>
      </button>
      {children}
    </>
  );
}
