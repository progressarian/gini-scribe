import { memo, useCallback, useState } from "react";
import { fmtDate } from "./helpers";
import ReportShareButtons from "../reports/ReportShareButtons";
import { toast } from "../../stores/uiStore";
import api from "../../services/api";
import PdfViewerModal from "./PdfViewerModal";
import { getDocStatus } from "../../utils/docStatus";
import { cleanNote } from "../../utils/cleanNote";
import DocStatusPill from "../ui/DocStatusPill";
import MismatchActions from "./MismatchActions";
import usePatientStore from "../../stores/patientStore";
import ConfirmModal from "../ui/ConfirmModal";

const ICON_MAP = {
  lab_report: "🧪",
  prescription: "📄",
  imaging: "🫀",
  discharge: "📋",
  radiology: "🫁",
};
const BG_MAP = {
  lab_report: "ri-g",
  prescription: "ri-b",
  imaging: "ri-r",
  radiology: "ri-r",
  discharge: "ri-o",
};

const parseExt = (raw) => {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
};

const isMismatchReview = (doc) =>
  parseExt(doc.extracted_data)?.extraction_status === "mismatch_review";

const staleFollowUp = (doc) => {
  const printed = doc.rx_follow_up_date;
  const current = doc.current_follow_up_date;
  return printed && current && printed !== current ? { printed, current } : null;
};

const VisitDocsPanel = memo(function VisitDocsPanel({
  documents,
  patientId,
  onUploadReport,
  onRefresh,
}) {
  const [viewingDoc, setViewingDoc] = useState(null);
  const [regenerating, setRegenerating] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [confirmDoc, setConfirmDoc] = useState(null);
  const patient = usePatientStore((s) => s.patient);

  const handleDelete = useCallback(
    async (doc) => {
      setConfirmDoc(null);
      setDeleting(doc.id);
      try {
        await api.delete(`/api/documents/${doc.id}`);
        toast("Document deleted", "success");
        onRefresh?.();
      } catch (err) {
        toast(err?.response?.data?.error || "Failed to delete document", "error");
      } finally {
        setDeleting(null);
      }
    },
    [onRefresh],
  );

  const handleRegenerate = useCallback(
    async (e, doc) => {
      e.stopPropagation();
      setRegenerating(doc.id);
      try {
        await api.post(`/api/visit/${patientId}/prescription/regenerate`, {
          appointmentId: doc.appointment_id || null,
        });
        toast("Prescription regenerated", "success");
        onRefresh?.();
      } catch (err) {
        toast(err?.response?.data?.error || "Failed to regenerate", "error");
      } finally {
        setRegenerating(null);
      }
    },
    [patientId, onRefresh],
  );

  const visibleDocuments = documents.filter(
    (d) => d.storage_path || d.file_url || d.source === "healthray" || d.source === "visit",
  );

  // Imaging / specialist report types — kept in sync with VisitLabsPanel's
  // RADIOLOGY_DOC_TYPES. HealthRay buckets echo/TMT/ECG under "X-Rays", so once
  // mapRecordType resolves them to their real modality they belong here, not in
  // "Other Documents".
  const RADIOLOGY_DOC_TYPES = [
    "imaging",
    "radiology",
    "xray",
    "usg",
    "ultrasound",
    "mri",
    "dexa",
    "ecg",
    "echo",
    "tmt",
    "ncs",
    "eye",
    "abi",
    "vpt",
  ];
  const prescriptions = visibleDocuments.filter((d) => d.doc_type === "prescription");
  const labReports = visibleDocuments.filter((d) => d.doc_type === "lab_report");
  const radiologyReports = visibleDocuments.filter((d) => RADIOLOGY_DOC_TYPES.includes(d.doc_type));
  const otherDocs = visibleDocuments.filter(
    (d) => !["prescription", "lab_report", ...RADIOLOGY_DOC_TYPES].includes(d.doc_type),
  );

  const openDoc = useCallback((doc) => {
    if (!doc.storage_path && doc.source !== "healthray") {
      toast(
        doc.source === "visit"
          ? "PDF was not stored — click ↻ Regen to rebuild it"
          : "No file attached to this document",
        "warn",
      );
      return;
    }
    setViewingDoc(doc);
  }, []);

  const renderDoc = (doc, i) => {
    const status = getDocStatus(doc);
    const needsReview = status.kind === "mismatch";
    const isPending = status.kind === "pending";
    const stale = staleFollowUp(doc);
    return (
      <div
        key={doc.id || i}
        className="report-card"
        style={{
          cursor: "pointer",
          border: needsReview
            ? "1px solid #fecaca"
            : isPending
              ? "1px solid #c4b5fd"
              : stale
                ? "1px solid #fde68a"
                : undefined,
          background: needsReview
            ? "#fef2f2"
            : isPending
              ? "#f5f3ff"
              : stale
                ? "#fffbeb"
                : undefined,
        }}
        onClick={() => openDoc(doc)}
      >
        <div
          className={`report-icon ${BG_MAP[doc.doc_type] || "ri-b"}`}
          style={
            doc.doc_type === "imaging" || doc.doc_type === "radiology"
              ? { background: "#fff0f5" }
              : undefined
          }
        >
          {ICON_MAP[doc.doc_type] || "📄"}
        </div>
        <div style={{ flex: 1 }}>
          <div className="report-nm" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>{doc.title || doc.file_name || doc.doc_type}</span>
            {doc.uploaded_by_patient ? (
              <span
                title="Uploaded by patient from the myhealthgenie app"
                style={{
                  fontSize: 9,
                  fontWeight: 700,
                  letterSpacing: 0.3,
                  textTransform: "uppercase",
                  color: "#5b21b6",
                  background: "#ede9fe",
                  border: "1px solid #ddd6fe",
                  borderRadius: 999,
                  padding: "1px 6px",
                }}
              >
                Patient
              </span>
            ) : null}
            {stale ? (
              <span
                title={`This PDF printed ${fmtDate(stale.printed)} as the next visit. HealthRay now says ${fmtDate(stale.current)}. Regenerate to correct it.`}
                style={{
                  fontSize: 9,
                  fontWeight: 700,
                  letterSpacing: 0.3,
                  textTransform: "uppercase",
                  color: "#92400e",
                  background: "#fef3c7",
                  border: "1px solid #fde68a",
                  borderRadius: 999,
                  padding: "1px 6px",
                }}
              >
                Outdated
              </span>
            ) : null}
          </div>
          <div className="report-dt">
            {fmtDate(doc.doc_date || doc.created_at)}
            {doc.source ? ` · ${doc.source}` : ""}
            {doc.created_at &&
            (doc.created_at || "").slice(0, 10) !== (doc.doc_date || "").slice(0, 10)
              ? ` · Uploaded ${fmtDate(doc.created_at)}`
              : ""}
            {cleanNote(doc.notes) ? ` · ${cleanNote(doc.notes)}` : ""}
          </div>
          {needsReview && (
            <>
              <div
                style={{
                  fontSize: 11,
                  color: "#b91c1c",
                  fontWeight: 600,
                  marginTop: 3,
                }}
                title="Extraction not applied — patient name on doc doesn't match."
              >
                ⚠️ Name mismatch — extraction not applied
              </div>
              <MismatchActions
                doc={{ ...doc, patient_id: doc.patient_id || patientId }}
                patient={patient}
                compact
              />
            </>
          )}
        </div>
        <div
          style={{ display: "flex", alignItems: "center", gap: 6 }}
          onClick={(e) => e.stopPropagation()}
        >
          {status.label ? (
            <DocStatusPill doc={doc} patientId={patientId} size="sm" />
          ) : doc.doc_type === "prescription" ? (
            <>
              {doc.source === "visit" && (
                <button
                  className="bx bx-s"
                  disabled={regenerating === doc.id}
                  onClick={(e) => handleRegenerate(e, doc)}
                  title="Regenerate prescription from current medicines"
                >
                  {regenerating === doc.id ? "…" : "↻ Regen"}
                </button>
              )}
              <button className="bx bx-p" onClick={() => openDoc(doc)}>
                View PDF
              </button>
            </>
          ) : (
            <span className={`report-status ${doc.has_abnormal ? "rs-ab" : "rs-ok"}`}>
              {doc.has_abnormal ? "Finding" : "Reviewed"}
            </span>
          )}
          {doc.doc_type === "lab_report" && doc.storage_path && Number.isInteger(doc.id) ? (
            <ReportShareButtons documentId={doc.id} />
          ) : null}
          {(doc.storage_path || doc.file_url) && (
            <button
              className="bx bx-s"
              disabled={deleting === doc.id}
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDoc(doc);
              }}
              title="Delete this document"
              style={{ color: "#dc2626", borderColor: "#fecaca" }}
            >
              {deleting === doc.id ? "…" : "✕"}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {viewingDoc && <PdfViewerModal doc={viewingDoc} onClose={() => setViewingDoc(null)} />}
      <ConfirmModal
        open={!!confirmDoc}
        title="Delete document?"
        message={`"${confirmDoc?.title || confirmDoc?.file_name || "This document"}" will be permanently deleted along with its extracted lab results. This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={() => handleDelete(confirmDoc)}
        onCancel={() => setConfirmDoc(null)}
      />
      <div className="panel-body">
        <div className="sc">
          <div className="sch">
            <div className="sct">
              <div className="sci ic-b">📁</div>Documents &amp; Files
            </div>
            <button className="bx bx-p" onClick={onUploadReport}>
              + Upload Document
            </button>
          </div>
          <div className="scb">
            {prescriptions.length > 0 && (
              <>
                <div className="subsec">Prescriptions</div>
                {prescriptions.map(renderDoc)}
              </>
            )}

            {labReports.length > 0 && (
              <>
                <div className="subsec" style={{ marginTop: 10 }}>
                  Lab Reports (Uploaded)
                </div>
                {labReports.map(renderDoc)}
              </>
            )}

            {radiologyReports.length > 0 && (
              <>
                <div className="subsec" style={{ marginTop: 10 }}>
                  Radiology &amp; Specialist Reports
                </div>
                {radiologyReports.map(renderDoc)}
              </>
            )}

            {otherDocs.length > 0 && (
              <>
                <div className="subsec" style={{ marginTop: 10 }}>
                  Other Documents
                </div>
                {otherDocs.map(renderDoc)}
              </>
            )}

            {visibleDocuments.length === 0 && (
              <div style={{ fontSize: 13, color: "var(--t3)", padding: 20, textAlign: "center" }}>
                No documents uploaded
              </div>
            )}

            <div className="addr" style={{ marginTop: 6 }} onClick={onUploadReport}>
              <span style={{ fontSize: 15, color: "var(--t3)" }}>+</span>
              <span className="addr-lbl">Upload a new document or report</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
});

export default VisitDocsPanel;
