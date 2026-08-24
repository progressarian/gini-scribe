import "./MultiCaptureScreen.css";
import { useRef, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import useCompanionStore from "../stores/companionStore";
import { docCategories } from "./constants";
import MismatchReviewModal from "../components/companion/MismatchReviewModal.jsx";
import PdfViewerModal from "../components/visit/PdfViewerModal.jsx";

export default function MultiCaptureScreen() {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    selectedPatient,
    multiCapture,
    activeAppointmentId,
    multiHandleFilesSelect,
    multiRemoveItem,
    multiSetItemCategory,
    multiSetItemMeta,
    multiAutoClassify,
    multiSaveAll,
    multiReset,
    loadPatientData,
    pendingExtractions,
    acceptMismatchedExtraction,
    rejectMismatchedExtraction,
  } = useCompanionStore();

  const [mismatchReview, setMismatchReview] = useState(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [hasCamera, setHasCamera] = useState(false);
  // Holds { item, blobUrl }. Chromium blocks data: URIs for PDF in iframes,
  // so we convert the item's data URI to a blob URL before passing it to the
  // viewer modal.
  const [viewingItem, setViewingItem] = useState(null);

  const { step, items, error, saveProgress } = multiCapture;

  useEffect(() => {
    if (id && !selectedPatient) loadPatientData(parseInt(id, 10));
  }, [id]);

  useEffect(() => {
    return () => multiReset();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.enumerateDevices) return;
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        setHasCamera(devices.some((d) => d.kind === "videoinput"));
      } catch {
        if (!cancelled) setHasCamera(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Revoke the preview blob URL when the modal closes or the component unmounts.
  useEffect(() => {
    const url = viewingItem?.blobUrl;
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [viewingItem?.blobUrl]);

  const openViewingItem = (item) => {
    try {
      const base64 = item.base64 || (item.preview || "").split(",")[1];
      const mediaType = item.mediaType || "application/octet-stream";
      if (!base64) return;
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: mediaType });
      const blobUrl = URL.createObjectURL(blob);
      setViewingItem({ item, blobUrl });
    } catch (e) {
      console.warn("Preview failed:", e);
    }
  };

  // Auto-classify in background whenever we enter or add to the preview step.
  // Safe to call repeatedly — it skips items that already have a category.
  useEffect(() => {
    if (step === "preview" && items.some((it) => !it.category && !it.classifying)) {
      multiAutoClassify();
    }
  }, [step, items.length]);

  const galleryRef = useRef(null);
  const addMoreRef = useRef(null);

  const handleBack = () => {
    if (step === "saving") return;
    multiReset();
    navigate(-1);
  };

  const handleFilePick = (e, refEl) => {
    const files = e.target.files;
    if (files?.length) multiHandleFilesSelect(files);
    if (refEl) refEl.value = null;
  };

  const missingCategory = items.filter((it) => !it.category).length;
  const canSave = items.length > 0 && missingCategory === 0;

  return (
    <div className="mcap">
      <div className="mcap__header">
        <button onClick={handleBack} className="mcap__back" disabled={step === "saving"}>
          ←
        </button>
        <div className="mcap__header-info">
          <div className="mcap__header-name">{selectedPatient?.name || "Patient"}</div>
          <div className="mcap__header-sub">
            Batch Upload
            {items.length > 0 ? ` · ${items.length} file${items.length === 1 ? "" : "s"}` : ""}
            {activeAppointmentId ? ` · Appt #${activeAppointmentId}` : ""}
          </div>
        </div>
      </div>

      <div className="mcap__body">
        {error && (
          <div className="mcap__error">
            <span>⚠️</span> {error}
          </div>
        )}

        {step === "pick" && (
          <div>
            <div className="mcap__pick-title">
              Upload multiple reports — set category per file, save, extract in background
            </div>
            <div className="mcap__pick-btns">
              <button
                onClick={() => (hasCamera ? setCameraOpen(true) : galleryRef.current?.click())}
                className="mcap__pick-btn mcap__pick-btn--camera"
              >
                <span className="mcap__pick-btn-icon">📷</span>
                Take Photos
                <span className="mcap__pick-btn-hint">
                  {hasCamera ? "Multiple captures" : "No camera — pick files"}
                </span>
              </button>
              <button
                onClick={() => galleryRef.current?.click()}
                className="mcap__pick-btn mcap__pick-btn--file"
              >
                <span className="mcap__pick-btn-icon">📁</span>
                Upload from Gallery
                <span className="mcap__pick-btn-hint">Images or PDFs</span>
              </button>
            </div>
            <div className="mcap__pick-help">
              ✨ On the next screen, confirm the type and details for each file, then save. Data
              extraction runs silently after save.
            </div>
            <input
              ref={galleryRef}
              type="file"
              accept="image/*,.pdf"
              multiple
              onChange={(e) => handleFilePick(e, galleryRef.current)}
              style={{ display: "none" }}
            />
          </div>
        )}

        {step === "preview" && (
          <div>
            <div className="mcap__section-title">
              {items.length} file{items.length === 1 ? "" : "s"} · set category & details per file
            </div>

            <div className="mcap__cards">
              {items.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  pending={item.docId ? pendingExtractions[item.docId] : null}
                  onOpen={() => openViewingItem(item)}
                  onRemove={() => multiRemoveItem(item.id)}
                  onCategoryChange={(cat) => multiSetItemCategory(item.id, cat)}
                  onMetaChange={(patch) => multiSetItemMeta(item.id, patch)}
                  onAccept={() =>
                    setMismatchReview({
                      action: "accept",
                      docId: item.docId,
                      fileName: item.fileName,
                      category: item.category,
                      mismatch: pendingExtractions[item.docId]?.mismatch,
                    })
                  }
                  onReject={() =>
                    setMismatchReview({
                      action: "reject",
                      docId: item.docId,
                      fileName: item.fileName,
                      category: item.category,
                      mismatch: pendingExtractions[item.docId]?.mismatch,
                    })
                  }
                />
              ))}
              <button
                onClick={() => (hasCamera ? setCameraOpen(true) : addMoreRef.current?.click())}
                className="mcap__card mcap__card--add"
              >
                <span className="mcap__thumb-add-icon">📷</span>
                <span className="mcap__thumb-add-label">
                  {hasCamera ? "Take more photos" : "Pick photos"}
                </span>
              </button>
              <button
                onClick={() => addMoreRef.current?.click()}
                className="mcap__card mcap__card--add"
              >
                <span className="mcap__thumb-add-icon">+</span>
                <span className="mcap__thumb-add-label">Add from gallery</span>
              </button>
            </div>

            <input
              ref={addMoreRef}
              type="file"
              accept="image/*,.pdf"
              multiple
              onChange={(e) => handleFilePick(e, addMoreRef.current)}
              style={{ display: "none" }}
            />

            <div className="mcap__actions mcap__actions--sticky">
              <button onClick={multiReset} className="mcap__action mcap__action--cancel">
                ✕ Discard
              </button>
              <button
                onClick={multiSaveAll}
                disabled={!canSave}
                className={`mcap__action mcap__action--save ${!canSave ? "mcap__action--disabled" : ""}`}
                title={
                  missingCategory > 0
                    ? `Pick a category for ${missingCategory} file${missingCategory === 1 ? "" : "s"}`
                    : ""
                }
              >
                💾 Save {items.length} File{items.length === 1 ? "" : "s"}
                {missingCategory > 0 ? ` (${missingCategory} need category)` : ""}
              </button>
            </div>
          </div>
        )}

        {step === "saving" && (
          <div className="mcap__saving">
            <div className="mcap__saving-icon">💾</div>
            <div className="mcap__saving-title">Saving files…</div>
            <div className="mcap__saving-sub">
              {saveProgress.done} of {saveProgress.total}
              {saveProgress.currentLabel ? ` · ${saveProgress.currentLabel}` : ""}
            </div>
            <div className="mcap__progress">
              <div
                className="mcap__progress-bar"
                style={{
                  width: `${saveProgress.total ? (saveProgress.done / saveProgress.total) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
        )}

        {cameraOpen && (
          <CameraCaptureSheet
            onClose={() => setCameraOpen(false)}
            onDone={(files) => {
              setCameraOpen(false);
              if (files.length) multiHandleFilesSelect(files);
            }}
          />
        )}

        {viewingItem && (
          <PdfViewerModal
            src={{
              url: viewingItem.blobUrl,
              mimeType: viewingItem.item.mediaType || "application/pdf",
              fileName: viewingItem.item.fileName,
              title: viewingItem.item.fileName,
            }}
            onClose={() => setViewingItem(null)}
          />
        )}

        {mismatchReview && (
          <MismatchReviewModal
            action={mismatchReview.action}
            fileName={mismatchReview.fileName}
            category={mismatchReview.category}
            mismatch={mismatchReview.mismatch}
            selectedPatient={selectedPatient}
            onClose={() => setMismatchReview(null)}
            onConfirm={async () => {
              if (mismatchReview.action === "accept") {
                await acceptMismatchedExtraction(mismatchReview.docId);
              } else {
                await rejectMismatchedExtraction(mismatchReview.docId);
              }
              setMismatchReview(null);
            }}
          />
        )}

        {step === "done" && (
          <div className="mcap__done">
            <div className="mcap__done-icon">✅</div>
            <div className="mcap__done-title">
              Saved {items.filter((it) => it.status === "saved").length} file
              {items.filter((it) => it.status === "saved").length === 1 ? "" : "s"}
            </div>
            <div className="mcap__done-sub">
              Extraction is running in the background. Results appear on the patient record as each
              file finishes.
            </div>
            <div className="mcap__actions">
              <button
                onClick={() => {
                  multiReset();
                  navigate(`/companion/record/${id}`);
                }}
                className="mcap__action mcap__action--primary"
              >
                👤 View Patient
              </button>
              <button onClick={() => multiReset()} className="mcap__action mcap__action--cancel">
                📤 Upload More
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ItemCard({
  item,
  pending,
  onOpen,
  onRemove,
  onCategoryChange,
  onMetaChange,
  onAccept,
  onReject,
}) {
  const meta = item.meta || {};
  const isRx = item.category === "prescription";
  const needsCategory = !item.category;
  const isMismatch = pending?.status === "mismatch";

  return (
    <div className={`mcap__card ${needsCategory ? "mcap__card--needs-cat" : ""}`}>
      <div className="mcap__card-top">
        <button type="button" onClick={onOpen} className="mcap__card-thumb" title="Tap to preview">
          {item.mediaType === "application/pdf" ? (
            <div className="mcap__thumb-pdf">
              <div className="mcap__thumb-pdf-icon">📄</div>
              <div className="mcap__thumb-pdf-label">PDF</div>
            </div>
          ) : (
            <img src={item.preview} alt="" className="mcap__thumb-img" />
          )}
        </button>
        <div className="mcap__card-head">
          <div className="mcap__card-name" title={item.fileName}>
            {item.fileName}
          </div>
        </div>
      </div>

      <div className="mcap__card-row">
        <label className="mcap__card-label">Category</label>
        <select
          className="mcap__card-select"
          value={item.category || ""}
          onChange={(e) => onCategoryChange(e.target.value || null)}
        >
          <option value="" disabled>
            {item.classifying ? "Classifying…" : "Select category"}
          </option>
          {docCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      {item.classifyError && !item.category && !item.classifying && (
        <div
          style={{
            fontSize: 11,
            color: "#b45309",
            padding: "2px 4px 6px",
          }}
        >
          ⚠️ Couldn't auto-detect — please pick one
        </div>
      )}
      {isMismatch && pending?.mismatch && (
        <div
          style={{
            marginTop: 8,
            padding: "8px 10px",
            border: "1px solid var(--red-bd, #fecaca)",
            background: "var(--red-lt, #fef2f2)",
            borderRadius: 8,
            fontSize: 12,
            color: "var(--red, #991b1b)",
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            ⚠️ Patient mismatch —{" "}
            {pending.mismatch.mismatchedFields?.includes("name") ? "name" : ""}
            {pending.mismatch.mismatchedFields?.length > 1 ? " & " : ""}
            {pending.mismatch.mismatchedFields?.includes("id") ? "id" : ""}
          </div>
          <div style={{ fontSize: 11, marginBottom: 6 }}>
            Doc: {pending.mismatch.reportName || "—"}
            {pending.mismatch.reportId ? ` · #${pending.mismatch.reportId}` : ""}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              onClick={onAccept}
              style={{
                flex: 1,
                padding: "6px 10px",
                background: "#16a34a",
                color: "#fff",
                border: 0,
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              ✅ Accept
            </button>
            <button
              type="button"
              onClick={onReject}
              style={{
                flex: 1,
                padding: "6px 10px",
                background: "var(--red, #dc2626)",
                color: "#fff",
                border: 0,
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              🗑️ Reject
            </button>
          </div>
        </div>
      )}

      <div className="mcap__card-grid">
        <input
          type="date"
          value={meta.date || ""}
          onChange={(e) => onMetaChange({ date: e.target.value })}
          className="mcap__card-input"
          placeholder="Date"
        />
        <input
          value={meta.hospital || ""}
          onChange={(e) => onMetaChange({ hospital: e.target.value })}
          className="mcap__card-input"
          placeholder={isRx ? "Hospital" : "Lab name"}
        />
        {isRx && (
          <>
            <input
              value={meta.doctor || ""}
              onChange={(e) => onMetaChange({ doctor: e.target.value })}
              className="mcap__card-input"
              placeholder="Doctor"
            />
            <input
              value={meta.specialty || ""}
              onChange={(e) => onMetaChange({ specialty: e.target.value })}
              className="mcap__card-input"
              placeholder="Specialty"
            />
          </>
        )}
      </div>

      <button
        type="button"
        onClick={onRemove}
        style={{
          marginTop: 10,
          width: "100%",
          padding: "8px 12px",
          border: "1px solid #fecaca",
          background: "#fef2f2",
          color: "#b91c1c",
          borderRadius: 8,
          fontSize: 13,
          fontWeight: 600,
          cursor: "pointer",
        }}
      >
        🗑️ Remove Doc
      </button>
    </div>
  );
}

// In-app camera: keeps the live stream open across shots so the user can
// capture → approve → next → capture again without re-launching the OS camera.
// "Done" hands all captured JPEGs back to the parent as File objects.
function CameraCaptureSheet({ onDone, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [shots, setShots] = useState([]);
  const [preview, setPreview] = useState(null);
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera not supported on this device");
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setStarting(false);
      } catch (e) {
        setError(e.message || "Unable to access camera");
        setStarting(false);
      }
    })();
    return () => {
      cancelled = true;
      const s = streamRef.current;
      if (s) s.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      shots.forEach((s) => URL.revokeObjectURL(s.url));
      if (preview) URL.revokeObjectURL(preview.url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The <video> element unmounts while previewing a capture, so the stream
  // needs to be re-attached to the fresh element when we return to live view.
  useEffect(() => {
    if (preview) return;
    const v = videoRef.current;
    const s = streamRef.current;
    if (v && s && v.srcObject !== s) {
      v.srcObject = s;
      v.play().catch(() => {});
    }
  }, [preview]);

  const capture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) return;
    setPreview({ blob, url: URL.createObjectURL(blob) });
  };

  const approve = () => {
    if (!preview) return;
    setShots((prev) => [
      ...prev,
      { id: `${Date.now()}-${prev.length}`, blob: preview.blob, url: preview.url },
    ]);
    setPreview(null);
  };

  const retake = () => {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  const removeShot = (id) => {
    setShots((prev) => {
      const hit = prev.find((s) => s.id === id);
      if (hit) URL.revokeObjectURL(hit.url);
      return prev.filter((s) => s.id !== id);
    });
  };

  const done = () => {
    if (!shots.length) {
      onClose();
      return;
    }
    const ts = Date.now();
    const files = shots.map(
      (s, i) => new File([s.blob], `capture-${ts}-${i + 1}.jpg`, { type: "image/jpeg" }),
    );
    const s = streamRef.current;
    if (s) s.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    onDone(files);
  };

  const cancel = () => {
    if (
      shots.length &&
      !window.confirm(`Discard ${shots.length} captured photo${shots.length === 1 ? "" : "s"}?`)
    ) {
      return;
    }
    onClose();
  };

  return (
    <div className="mcap__cam">
      <div className="mcap__cam-header">
        <button type="button" className="mcap__cam-close" onClick={cancel}>
          ✕
        </button>
        <div className="mcap__cam-title">
          {preview ? "Review photo" : `Camera${shots.length ? ` · ${shots.length} captured` : ""}`}
        </div>
        <button
          type="button"
          className="mcap__cam-done"
          onClick={done}
          disabled={!shots.length || !!preview}
        >
          Done{shots.length ? ` (${shots.length})` : ""}
        </button>
      </div>

      <div className="mcap__cam-stage">
        {error ? (
          <div className="mcap__cam-error">⚠️ {error}</div>
        ) : preview ? (
          <img src={preview.url} alt="preview" className="mcap__cam-preview" />
        ) : (
          <video ref={videoRef} playsInline muted autoPlay className="mcap__cam-video" />
        )}
        {starting && !error && !preview && (
          <div className="mcap__cam-loading">Starting camera…</div>
        )}
      </div>

      {shots.length > 0 && !preview && (
        <div className="mcap__cam-strip">
          {shots.map((s) => (
            <div key={s.id} className="mcap__cam-thumb">
              <img src={s.url} alt="" />
              <button
                type="button"
                className="mcap__cam-thumb-x"
                onClick={() => removeShot(s.id)}
                aria-label="Remove"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="mcap__cam-ctrls">
        {preview ? (
          <>
            <button type="button" className="mcap__cam-btn mcap__cam-btn--retake" onClick={retake}>
              ↺ Retake
            </button>
            <button
              type="button"
              className="mcap__cam-btn mcap__cam-btn--approve"
              onClick={approve}
            >
              ✓ Approve & Next
            </button>
          </>
        ) : (
          <button
            type="button"
            className="mcap__cam-shutter"
            onClick={capture}
            disabled={starting || !!error}
            aria-label="Capture"
          />
        )}
      </div>
    </div>
  );
}
