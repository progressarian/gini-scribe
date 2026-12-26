import { Eye, History, Printer } from "lucide-react";
import LoadingRows from "../../../components/giniflow/LoadingRows";
import Ico from "../../../components/giniflow/Ico";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import { useEffect, useState } from "react";
import {
  fetchDocumentFile,
  usePreviousPrescriptions,
} from "../../../queries/hooks/useGiniflowDoctor";
import { rxErrorOf } from "../../../queries/hooks/useGiniflowRx";
import PdfViewerModal from "../../../components/visit/PdfViewerModal";
import { fmtDate } from "../../../components/visit/helpers";
import usePrintBlob from "../../../hooks/usePrintBlob";
import useAuthStore from "../../../stores/authStore";
import { hasCapability, CAPABILITIES } from "../../../../shared/permissions";
import { doctorLabel } from "../../../../shared/labOnly.js";

const PREVIEW_ROWS = 5;

const SOURCE_LABEL = { visit: "Gini", scribe: "Scribe", healthray: "HealthRay" };

export default function PastPrescriptionsSection({ visitId, patientName, onToast }) {
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const canView = hasCapability(role, CAPABILITIES.PATIENT_CHART);
  const canPrint = canView && hasCapability(role, CAPABILITIES.GINIFLOW_PRINT_RX);
  const { data, isLoading, isError, refetch } = usePreviousPrescriptions(visitId);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(null);
  const [viewing, setViewing] = useState(null);
  const printBlob = usePrintBlob();

  useEffect(
    () => () => {
      if (viewing) URL.revokeObjectURL(viewing.url);
    },
    [viewing],
  );

  const list = data?.prescriptions || [];
  const rows = showAll ? list : list.slice(0, PREVIEW_ROWS);

  const nameOf = (rx) => `Prescription — ${patientName || "patient"} — ${fmtDate(rx.date)}`;

  const open = async (rx, action) => {
    setBusy({ id: rx.id, action });
    try {
      const blob = await fetchDocumentFile(rx.id);
      if (action === "print") {
        printBlob(blob, nameOf(rx));
        return;
      }
      setViewing({
        url: URL.createObjectURL(blob),
        mimeType: blob.type || "application/pdf",
        fileName: nameOf(rx),
        title: nameOf(rx),
        docDate: rx.date,
        source: SOURCE_LABEL[rx.source],
      });
    } catch (e) {
      const body = await rxErrorOf(e);
      onToast?.(body.error || "The prescription could not be opened. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const isBusy = (rx, action) => busy?.id === rx.id && busy.action === action;

  return (
    <section className="csec" id="s-past-rx" aria-labelledby="past-rx-title">
      <div className="cs-head">
        <SectionTitle icon={History} id="past-rx-title">
          Previous prescriptions
        </SectionTitle>
        {data && <span className="cs-sub">{list.length} before this visit</span>}
      </div>

      {isLoading && <LoadingRows label="Loading previous prescriptions…" type="list" rows={3} />}
      {isError && (
        <p className="cn-empty" role="alert">
          Previous prescriptions could not be loaded.{" "}
          <button type="button" className="btn-sm" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      )}
      {data && list.length === 0 && (
        <p className="cn-empty">No earlier prescription is on file for this patient.</p>
      )}

      {list.length > 0 && (
        <div className="ltablewrap">
          <table className="ltable">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Prescribed by</th>
                <th scope="col">Source</th>
                {canView && (
                  <th scope="col" className="prx-acts">
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((rx) => (
                <tr key={rx.id}>
                  <td>{fmtDate(rx.date)}</td>
                  <td title={rx.title || undefined}>{doctorLabel(rx.doctorName) || "—"}</td>
                  <td className="lt-ref">{SOURCE_LABEL[rx.source] || rx.source}</td>
                  {canView && (
                    <td className="prx-acts">
                      <button
                        type="button"
                        className="btn-sm"
                        disabled={!!busy}
                        aria-label={`View prescription of ${fmtDate(rx.date)}`}
                        onClick={() => open(rx, "view")}
                      >
                        <Ico as={Eye} size={13} /> {isBusy(rx, "view") ? "Opening…" : "View"}
                      </button>
                      {canPrint && (
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={!!busy}
                          aria-label={`Print prescription of ${fmtDate(rx.date)}`}
                          onClick={() => open(rx, "print")}
                        >
                          <Ico as={Printer} size={13} />{" "}
                          {isBusy(rx, "print") ? "Preparing…" : "Print"}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {list.length > PREVIEW_ROWS && (
            <button
              type="button"
              className="more-note more-btn"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Show fewer" : `+ ${list.length - PREVIEW_ROWS} older — show all`}
            </button>
          )}
        </div>
      )}

      {viewing && (
        <PdfViewerModal printable={canPrint} src={viewing} onClose={() => setViewing(null)} />
      )}
    </section>
  );
}
