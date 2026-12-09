import "./LabPortalPage.css";
import { useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { makeNavClick } from "../lib/navClick";
import { toast } from "../stores/uiStore.js";
import useAuthStore from "../stores/authStore.js";
import usePatientStore from "../stores/patientStore.js";
import useLabPortalStore from "../stores/labPortalStore.js";
import PdfViewerModal from "../components/visit/PdfViewerModal.jsx";
import { getDocStatus } from "../utils/docStatus.js";
import DocStatusPill from "../components/ui/DocStatusPill.jsx";
import ConfirmModal from "../components/ui/ConfirmModal.jsx";
import api from "../services/api.js";

export default function LabPortalPage() {
  const { currentDoctor } = useAuthStore();
  const { patient, dbPatientId, getPfd, newPatient, setPatientFullData } = usePatientStore();
  const {
    labPortalFiles,
    labPortalDate,
    setLabPortalDate,
    handleLabPortalUpload,
    processLabPortalFile,
    removeLabPortalFile,
  } = useLabPortalStore();
  const navigate = useNavigate();
  const navClick = makeNavClick(navigate);
  const [viewingDoc, setViewingDoc] = useState(null);
  const [confirmDoc, setConfirmDoc] = useState(null);
  const [deleting, setDeleting] = useState(null);

  const pfd = getPfd();

  const handleDelete = useCallback(
    async (doc) => {
      setConfirmDoc(null);
      setDeleting(doc.id);
      try {
        await api.delete(`/api/documents/${doc.id}`);
        toast("Document deleted", "success");
        const { data: full } = await api.get(`/api/patients/${dbPatientId}`);
        setPatientFullData(full);
      } catch (err) {
        toast(err?.response?.data?.error || "Failed to delete document", "error");
      } finally {
        setDeleting(null);
      }
    },
    [dbPatientId, setPatientFullData],
  );

  return (
    <div>
      <div className="lab-portal__header">
        <div className="lab-portal__title">🔬 Report Upload Portal</div>
        <div className="lab-portal__spacer" />
        {currentDoctor && <span className="lab-portal__user-badge">👤 {currentDoctor.name}</span>}
      </div>

      {!dbPatientId ? (
        <div className="lab-portal__find-patient">
          <div className="lab-portal__find-icon">🔍</div>
          <div className="lab-portal__find-title">Step 1: Find Patient</div>
          <div className="lab-portal__find-hint">Search by name, phone, or file number</div>
          <button onClick={navClick("/find")} className="lab-portal__find-btn">
            🔍 Find Patient
          </button>
        </div>
      ) : (
        <div>
          <div className="lab-portal__patient-bar">
            <div className="lab-portal__patient-avatar">
              {(patient.name || "?").charAt(0).toUpperCase()}
            </div>
            <div className="lab-portal__patient-info">
              <div className="lab-portal__patient-name">{patient.name}</div>
              <div className="lab-portal__patient-details">
                {patient.age}Y / {patient.sex} {patient.fileNo && `| ${patient.fileNo}`}{" "}
                {patient.phone && `| ${patient.phone}`}
              </div>
            </div>
            <button onClick={newPatient} className="lab-portal__change-btn">
              Change
            </button>
          </div>

          <div className="lab-portal__date-row">
            <label className="lab-portal__date-label">📅 Report Date:</label>
            <input
              type="date"
              value={labPortalDate}
              onChange={(e) => setLabPortalDate(e.target.value)}
              className="lab-portal__date-input"
            />
            <button
              onClick={() => setLabPortalDate(new Date().toISOString().slice(0, 10))}
              className="lab-portal__today-btn"
            >
              Today
            </button>
          </div>

          <div className="lab-portal__upload-section">
            <div className="lab-portal__upload-title lab-portal__upload-title--lab">
              🔬 Blood Work & Lab Reports
            </div>
            <div className="lab-portal__upload-types">
              {[
                "Blood Test",
                "Thyroid Panel",
                "Lipid Profile",
                "Kidney Function",
                "Liver Function",
                "HbA1c",
                "CBC",
                "Urine",
                "Other Lab",
              ].map((type) => (
                <label key={type} className="lab-portal__upload-label--lab">
                  📎 {type}
                  <input
                    type="file"
                    accept="image/*,.pdf,.heic,.heif"
                    multiple
                    onChange={(e) => handleLabPortalUpload(e, type)}
                    className="lab-portal__hidden-input"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="lab-portal__upload-section--imaging">
            <div className="lab-portal__upload-title lab-portal__upload-title--imaging">
              🩻 Imaging & Diagnostic Tests
            </div>
            <div className="lab-portal__upload-types">
              {[
                "X-Ray",
                "ECG",
                "ABI",
                "VPT",
                "Ultrasound",
                "DEXA",
                "MRI",
                "CT",
                "Echo",
                "Fundus",
                "PFT",
                "NCS",
              ].map((type) => (
                <label key={type} className="lab-portal__upload-label--imaging">
                  📎 {type}
                  <input
                    type="file"
                    accept="image/*,.pdf,.heic,.heif"
                    multiple
                    onChange={(e) => handleLabPortalUpload(e, type)}
                    className="lab-portal__hidden-input"
                  />
                </label>
              ))}
            </div>
          </div>

          {labPortalFiles.length > 0 && (
            <div>
              <div className="lab-portal__files-header">
                <div className="lab-portal__files-label">UPLOADED ({labPortalFiles.length})</div>
                <div className="lab-portal__spacer" />
                {labPortalFiles.filter((f) => !f.extracted && !f.extracting && f.base64).length >
                  1 && (
                  <button
                    onClick={async () => {
                      for (const f of labPortalFiles.filter(
                        (f) => !f.extracted && !f.extracting && f.base64,
                      )) {
                        await processLabPortalFile(f.id);
                      }
                    }}
                    className="lab-portal__extract-all-btn"
                  >
                    🔬 Extract All (
                    {labPortalFiles.filter((f) => !f.extracted && !f.extracting && f.base64).length}
                    )
                  </button>
                )}
              </div>
              {labPortalFiles.map((file) => (
                <div
                  key={file.id}
                  className={`lab-portal__file-card ${file.saved ? "lab-portal__file-card--saved" : file.error ? "lab-portal__file-card--error" : ""}`}
                >
                  <div className="lab-portal__file-header">
                    <span
                      className={`lab-portal__file-type ${file.category === "lab" ? "lab-portal__file-type--lab" : "lab-portal__file-type--imaging"}`}
                    >
                      {file.category === "lab" ? "🔬" : "🩻"} {file.type}
                    </span>
                    <span className="lab-portal__file-name">{file.fileName}</span>
                    <span className="lab-portal__file-date">{file.date}</span>
                    <div className="lab-portal__spacer" />
                    {!file.extracted && !file.extracting && (
                      <button
                        onClick={() => processLabPortalFile(file.id)}
                        className="lab-portal__file-extract-btn"
                        style={{ background: file.category === "lab" ? "#7c3aed" : "#0369a1" }}
                      >
                        🔬 Extract & Save
                      </button>
                    )}
                    {file.extracting && (
                      <span className="lab-portal__file-extracting">⏳ Processing...</span>
                    )}
                    {file.saved && <span className="lab-portal__file-saved">✅ Saved</span>}
                    {file.error && <span className="lab-portal__file-error">❌ {file.error}</span>}
                    <button
                      onClick={() => removeLabPortalFile(file.id)}
                      className="lab-portal__file-remove-btn"
                    >
                      ✕
                    </button>
                  </div>
                  {file.data &&
                    file.category === "lab" &&
                    (file.data.panels || []).map((panel, pi) => (
                      <div key={pi} className="lab-portal__panel">
                        <div className="lab-portal__panel-name">{panel.panel_name}</div>
                        <table className="lab-portal__panel-table">
                          <tbody>
                            {(panel.tests || []).map((t, ti) => (
                              <tr
                                key={ti}
                                style={{
                                  background:
                                    t.flag === "H"
                                      ? "#fef2f2"
                                      : t.flag === "L"
                                        ? "#eff6ff"
                                        : ti % 2
                                          ? "#fafafa"
                                          : "white",
                                }}
                              >
                                <td className="lab-portal__panel-cell">{t.test_name}</td>
                                <td
                                  className="lab-portal__panel-cell--result"
                                  style={{
                                    color:
                                      t.flag === "H"
                                        ? "#dc2626"
                                        : t.flag === "L"
                                          ? "#2563eb"
                                          : "#1e293b",
                                  }}
                                >
                                  {t.result_text || t.result} {t.unit || ""}
                                </td>
                                <td className="lab-portal__panel-cell--ref">{t.ref_range || ""}</td>
                                <td className="lab-portal__panel-cell--flag">
                                  {t.flag === "H" ? "↑ HIGH" : t.flag === "L" ? "↓ LOW" : "✓"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  {file.data && file.category === "imaging" && (
                    <div className="lab-portal__imaging-data">
                      {file.data.impression && (
                        <div className="lab-portal__imaging-impression">
                          💡 {file.data.impression}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {pfd?.documents?.length > 0 && (
            <div className="lab-portal__prev-docs">
              <div className="lab-portal__prev-docs-title">
                📂 PREVIOUS DOCUMENTS ({pfd?.documents?.length || 0})
              </div>
              {(pfd?.documents || []).slice(0, 10).map((doc) => {
                const status = getDocStatus(doc);
                const needsReview = status.kind === "mismatch";
                const isPending = status.kind === "pending";
                return (
                  <div
                    key={doc.id}
                    className="lab-portal__prev-doc-row"
                    style={
                      needsReview
                        ? { background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 6 }
                        : isPending
                          ? { background: "#f5f3ff", border: "1px solid #c4b5fd", borderRadius: 6 }
                          : undefined
                    }
                  >
                    <span>
                      {needsReview
                        ? "⚠️"
                        : isPending
                          ? "⏳"
                          : doc.doc_type === "lab_report"
                            ? "🔬"
                            : doc.doc_type === "prescription"
                              ? "📄"
                              : "🩻"}
                    </span>
                    <span
                      className="lab-portal__prev-doc-title"
                      style={
                        needsReview
                          ? { color: "#b91c1c" }
                          : isPending
                            ? { color: "#7c3aed" }
                            : undefined
                      }
                    >
                      {doc.title || doc.doc_type}
                    </span>
                    {status.label && <DocStatusPill doc={doc} patientId={dbPatientId} size="sm" />}
                    {doc.doc_date && (
                      <span className="lab-portal__prev-doc-date">
                        {(() => {
                          const d = new Date(String(doc.doc_date).slice(0, 10) + "T12:00:00");
                          return d.toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "2-digit",
                          });
                        })()}
                      </span>
                    )}
                    {(doc.storage_path || doc.source === "healthray") && (
                      <button
                        onClick={() => setViewingDoc(doc)}
                        className="lab-portal__prev-doc-view-btn"
                      >
                        📄 View
                      </button>
                    )}
                    {(doc.storage_path || doc.file_url) && (
                      <button
                        disabled={deleting === doc.id}
                        onClick={() => setConfirmDoc(doc)}
                        style={{
                          padding: "3px 8px",
                          fontSize: 11,
                          fontWeight: 600,
                          color: "#dc2626",
                          background: "#fff",
                          border: "1px solid #fecaca",
                          borderRadius: 5,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {deleting === doc.id ? "…" : "🗑"}
                      </button>
                    )}
                    <span className="lab-portal__prev-doc-source">{doc.source || ""}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {viewingDoc && <PdfViewerModal doc={viewingDoc} onClose={() => setViewingDoc(null)} />}
      <ConfirmModal
        open={!!confirmDoc}
        title="Delete document?"
        message={`"${confirmDoc?.title || confirmDoc?.file_name || "This document"}" will be permanently deleted along with its extracted lab results. This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={() => handleDelete(confirmDoc)}
        onCancel={() => setConfirmDoc(null)}
      />
    </div>
  );
}
