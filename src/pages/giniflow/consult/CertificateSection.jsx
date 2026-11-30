import { useEffect, useRef, useState } from "react";
import ConfirmModal from "../../../components/ui/ConfirmModal";
import PdfViewerModal from "../../../components/visit/PdfViewerModal";
import {
  fetchCertificatePdf,
  useIssueCertificate,
  useMedicalCertificates,
} from "../../../queries/hooks/useMedicalCertificates";
import {
  CERTIFICATE_BODY_MAX,
  CERTIFICATE_DIAGNOSIS_MAX,
  CERTIFICATE_TITLE_MAX,
  CERTIFICATE_TYPES,
  certificateDay,
  certificateDraft,
} from "../../../../shared/medicalCertificate";
import "./certificateSection.css";

const typeLabel = (value) => CERTIFICATE_TYPES.find((t) => t.value === value)?.label || value;

const datesMissing = (type, { fromDate, toDate, resumeDate }) => {
  if (type === "sick_leave") {
    if (!fromDate || !toDate) return "Enter the first and last day of leave.";
    if (toDate < fromDate) return "The last day of leave can't be before the first.";
  }
  if (type === "fitness" && !resumeDate) return "Enter the date the patient can resume.";
  return null;
};

export default function CertificateSection({ visitId, patientId, onToast, onUnsaved }) {
  const { data, isLoading, isError, error, refetch } = useMedicalCertificates(patientId, visitId);
  const issue = useIssueCertificate(patientId, visitId);
  const [type, setType] = useState(CERTIFICATE_TYPES[0].value);
  const [dates, setDates] = useState({ fromDate: null, toDate: "", resumeDate: "" });
  const [diagnosis, setDiagnosis] = useState(null);
  const [edits, setEdits] = useState({});
  const [confirming, setConfirming] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [opening, setOpening] = useState(null);
  const viewerUrl = useRef(null);

  const fromDate = dates.fromDate ?? data?.visitDate ?? "";
  const filled = { ...dates, fromDate };
  const condition = diagnosis ?? data?.diagnosis ?? "";
  const draft = certificateDraft(type, {
    patient: data?.patient,
    diagnosis: condition,
    visitDate: data?.visitDate,
    ...filled,
  });
  const title = edits[type]?.title ?? draft.title;
  const body = edits[type]?.body ?? draft.body;
  const edited = edits[type] !== undefined;
  const dirty = Object.keys(edits).length > 0;
  const problem =
    datesMissing(type, filled) ||
    (!title.trim() && "Enter the certificate title.") ||
    (!body.trim() && "Write the certificate text.") ||
    null;

  useEffect(() => {
    onUnsaved?.("certificate", dirty);
  }, [dirty, onUnsaved]);
  useEffect(() => () => onUnsaved?.("certificate", false), [onUnsaved]);
  useEffect(
    () => () => {
      if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
    },
    [],
  );

  const editText = (field, value) =>
    setEdits((all) => ({ ...all, [type]: { ...all[type], [field]: value } }));
  const resetText = () => setEdits(({ [type]: _removed, ...rest }) => rest);
  const setDate = (field) => (e) => setDates((d) => ({ ...d, [field]: e.target.value }));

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

  const confirmIssue = () =>
    issue.mutate(
      {
        type,
        title,
        body,
        diagnosis: condition.trim() || null,
        fromDate: type === "sick_leave" ? filled.fromDate : null,
        toDate: type === "sick_leave" ? filled.toDate : null,
        resumeDate: type === "fitness" ? filled.resumeDate : null,
      },
      {
        onSuccess: (certificate) => {
          setConfirming(false);
          setEdits({});
          onToast?.(`✓ Certificate ${certificate.number} issued`);
          openCertificate(certificate);
        },
      },
    );

  const closeConfirm = () => {
    setConfirming(false);
    issue.reset();
  };

  return (
    <section className="csec" id="s-certificate">
      <div className="cs-head">
        <h2>📄 Medical certificate</h2>
        <span className="cs-sub">for the patient&apos;s office · printed on the letterhead</span>
      </div>

      {isLoading && <div className="cn-empty">Loading certificates…</div>}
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
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) setConfirming(true);
          }}
        >
          <fieldset className="mc-types">
            <legend className="cp-lab">Certificate type</legend>
            {CERTIFICATE_TYPES.map((t) => (
              <label key={t.value}>
                <input
                  type="radio"
                  name={`mc-type-${visitId}`}
                  value={t.value}
                  checked={type === t.value}
                  onChange={() => setType(t.value)}
                />
                {t.label}
              </label>
            ))}
          </fieldset>

          {type === "sick_leave" && (
            <div className="mc-dates">
              <label className="cp-lab">
                Leave from
                <input
                  type="date"
                  className="cp-inp"
                  value={fromDate}
                  onChange={setDate("fromDate")}
                />
              </label>
              <label className="cp-lab">
                Leave to
                <input
                  type="date"
                  className="cp-inp"
                  value={dates.toDate}
                  min={fromDate || undefined}
                  onChange={setDate("toDate")}
                />
              </label>
            </div>
          )}
          {type === "fitness" && (
            <div className="mc-dates">
              <label className="cp-lab">
                Fit to resume from
                <input
                  type="date"
                  className="cp-inp"
                  value={dates.resumeDate}
                  onChange={setDate("resumeDate")}
                />
              </label>
            </div>
          )}

          <label className="cp-lab" htmlFor={`mc-diagnosis-${visitId}`}>
            Diagnosis<em> — clear it to leave it off the certificate</em>
          </label>
          <input
            id={`mc-diagnosis-${visitId}`}
            className="cp-inp"
            value={condition}
            maxLength={CERTIFICATE_DIAGNOSIS_MAX}
            onChange={(e) => setDiagnosis(e.target.value)}
          />

          <label className="cp-lab" htmlFor={`mc-title-${visitId}`}>
            Title
          </label>
          <input
            id={`mc-title-${visitId}`}
            className="cp-inp"
            value={title}
            maxLength={CERTIFICATE_TITLE_MAX}
            onChange={(e) => editText("title", e.target.value)}
          />

          <label className="cp-lab" htmlFor={`mc-body-${visitId}`}>
            Certificate text
            {edited && <em> — edited by you, no longer follows the fields above</em>}
          </label>
          <textarea
            id={`mc-body-${visitId}`}
            className="cp-text"
            rows={7}
            value={body}
            maxLength={CERTIFICATE_BODY_MAX}
            onChange={(e) => editText("body", e.target.value)}
          />

          <div className="mc-actions">
            <span className="cs-sub" aria-live="polite">
              {problem}
            </span>
            {edited && (
              <button type="button" className="btn-sm" onClick={resetText}>
                Reset to template
              </button>
            )}
            <button type="submit" className="btn-sm on" disabled={!!problem || issue.isPending}>
              Issue certificate
            </button>
          </div>
        </form>
      )}

      {data && (
        <>
          <div className="cn-head mc-issued-head">Issued certificates</div>
          {data.certificates.length === 0 ? (
            <div className="cn-empty">No certificate has been issued for this patient.</div>
          ) : (
            <ul className="mc-issued">
              {data.certificates.map((c) => (
                <li key={c.id}>
                  <div>
                    <strong>{c.number}</strong> · {typeLabel(c.type)}
                    <span className="cs-sub">
                      {certificateDay(c.issuedOn)} · {c.doctorName}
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

      <ConfirmModal
        open={confirming}
        variant="primary"
        title="Issue this certificate?"
        message={`${typeLabel(type)} certificate for ${data?.patient?.name || "this patient"}${data?.patient?.fileNo ? ` (${data.patient.fileNo})` : ""}. It is signed in your name and cannot be edited after it is issued.`}
        confirmLabel="Issue certificate"
        busy={issue.isPending}
        error={
          issue.isError ? issue.error?.response?.data?.error || "Not issued — try again" : null
        }
        onConfirm={confirmIssue}
        onCancel={closeConfirm}
      />
      {viewer && <PdfViewerModal printable src={viewer} onClose={closeViewer} />}
    </section>
  );
}
