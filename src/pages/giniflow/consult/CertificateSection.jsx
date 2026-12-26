import { FileBadge, Printer } from "lucide-react";
import LoadingRows from "../../../components/giniflow/LoadingRows.jsx";
import Ico from "../../../components/giniflow/Ico";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import { useEffect, useRef, useState } from "react";
import PdfViewerModal from "../../../components/visit/PdfViewerModal";
import {
  fetchCertificatePdf,
  useIssueCertificate,
  useMedicalCertificates,
} from "../../../queries/hooks/useMedicalCertificates";
import { CERTIFICATE_BODY_MAX, certificateDay } from "../../../../shared/medicalCertificate";
import "./certificateSection.css";
import TextArea from "../../../components/ui/TextArea.jsx";
import { doctorLabel } from "../../../../shared/labOnly.js";

export default function CertificateSection({ visitId, patientId, onToast, onUnsaved }) {
  const { data, isLoading, isError, error, refetch } = useMedicalCertificates(patientId, visitId);
  const issue = useIssueCertificate(patientId, visitId);
  const [body, setBody] = useState("");
  const [viewer, setViewer] = useState(null);
  const [opening, setOpening] = useState(null);
  const viewerUrl = useRef(null);
  const typed = !!body.trim();

  useEffect(() => {
    onUnsaved?.("certificate", typed);
  }, [typed, onUnsaved]);
  useEffect(() => () => onUnsaved?.("certificate", false), [onUnsaved]);
  useEffect(
    () => () => {
      if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
    },
    [],
  );

  const closeViewer = () => {
    if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
    viewerUrl.current = null;
    setViewer(null);
  };

  const openCertificate = async (certificate) => {
    setOpening(certificate.id);
    try {
      const blob = await fetchCertificatePdf(patientId, certificate.id);
      if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
      viewerUrl.current = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
      const name = `${certificate.number} — ${data?.patient?.name || "patient"}`;
      setViewer({
        url: viewerUrl.current,
        mimeType: "application/pdf",
        fileName: name,
        title: name,
      });
    } catch {
      onToast?.("The certificate PDF could not be opened — try again.");
    } finally {
      setOpening(null);
    }
  };

  const saveAndPrint = (e) => {
    e.preventDefault();
    if (!typed || issue.isPending) return;
    issue.mutate(
      { body },
      {
        onSuccess: (certificate) => {
          setBody("");
          onToast?.(`Certificate ${certificate.number} saved`);
          openCertificate(certificate);
        },
        onError: (err) => onToast?.(err?.response?.data?.error || "Not saved — try again"),
      },
    );
  };

  return (
    <section className="csec" id="s-certificate">
      <div className="cs-head">
        <SectionTitle icon={FileBadge}>Medical certificate</SectionTitle>
        <span className="cs-sub">printed on the letterhead · sign and stamp by hand</span>
      </div>

      {isLoading && <LoadingRows label="Loading certificates…" type="lines" rows={2} />}
      {isError && (
        <div className="cn-empty" role="alert">
          {error?.response?.data?.error || "Certificates could not be loaded."}{" "}
          <button type="button" className="btn-sm" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      )}

      {data && !data.canIssue && <div className="cn-empty">{data.blockedReason}</div>}

      {data?.canIssue && (
        <form onSubmit={saveAndPrint}>
          <label className="cp-lab" htmlFor={`mc-body-${visitId}`}>
            Certificate text<em> — printed exactly as typed</em>
          </label>
          <TextArea
            id={`mc-body-${visitId}`}
            className="cp-text"
            rows={7}
            value={body}
            maxLength={CERTIFICATE_BODY_MAX}
            placeholder="Type the certificate for this patient"
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="mc-actions">
            <button type="submit" className="btn-sm on" disabled={!typed || issue.isPending}>
              <Ico as={Printer} size={13} />
              {issue.isPending ? "Saving…" : "Save & print certificate"}
            </button>
          </div>
        </form>
      )}

      {data && (
        <>
          <div className="cn-head mc-issued-head">Printed certificates</div>
          {data.certificates.length === 0 ? (
            <div className="cn-empty">No certificate has been printed for this patient.</div>
          ) : (
            <ul className="mc-issued">
              {data.certificates.map((c) => (
                <li key={c.id}>
                  <div>
                    <strong>{c.number}</strong>
                    <span className="cs-sub">
                      {certificateDay(c.issuedOn)} · {doctorLabel(c.doctorName)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={opening === c.id}
                    aria-label={`View or print certificate ${c.number}`}
                    onClick={() => openCertificate(c)}
                  >
                    {opening === c.id ? "Opening…" : "View / Print"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {viewer && <PdfViewerModal printable src={viewer} onClose={closeViewer} />}
    </section>
  );
}
