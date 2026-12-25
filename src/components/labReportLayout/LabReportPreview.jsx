import { useEffect, useState } from "react";
import useDebounced from "../../hooks/useDebounced";
import { useLabReportPreview } from "../../queries/hooks/useLabReportLayout";
import InfoTip from "../ui/InfoTip.jsx";

export default function LabReportPreview({ layout, valid }) {
  const layoutKey = useDebounced(JSON.stringify(layout), 600);
  const { data: pdf, isFetching, isError, refetch } = useLabReportPreview(layoutKey, valid);
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (!pdf) return undefined;
    const next = URL.createObjectURL(pdf);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [pdf]);

  const status = !valid
    ? "Fix the marked text to update"
    : isError
      ? "Could not load the preview"
      : isFetching
        ? "Updating…"
        : "Sample patient · A4";

  return (
    <section className="rxf__sheetWrap" aria-label="Lab report preview">
      <div className="rxf__sheetHead">
        <div className="info-tip-row">
          <h2 className="rxf__legend">Preview</h2>
          <InfoTip label="the sample report">
            A sample verified report with your unsaved changes, exactly as it prints. Its QR opens
            the app download page.
          </InfoTip>
        </div>
        <span className="rxf__sheetStatus" aria-live="polite">
          {status}
        </span>
      </div>
      {isError && valid ? (
        <button type="button" className="rxf__add" onClick={() => refetch()}>
          Try again
        </button>
      ) : null}
      {url ? (
        <iframe
          title="Sample lab report"
          className="lrl__frame"
          src={`${url}#toolbar=0&navpanes=0&view=FitH`}
        />
      ) : (
        <div className="lrl__frame" aria-hidden="true" />
      )}
    </section>
  );
}
