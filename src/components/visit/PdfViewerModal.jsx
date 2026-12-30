import { memo, useEffect, useRef, useState } from "react";
import {
  ClipboardList,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  HeartPulse,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Printer,
  Scan,
  ScanLine,
  X,
} from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { fmtDate } from "./helpers";
import api from "../../services/api";
import "./PdfViewerModal.css";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

let sharedPdfWorker = null;

export function warmPdfWorker() {
  if (!sharedPdfWorker || sharedPdfWorker.destroyed) sharedPdfWorker = new pdfjsLib.PDFWorker();
  return sharedPdfWorker;
}

const ICON_MAP = {
  lab_report: FlaskConical,
  prescription: FileText,
  imaging: HeartPulse,
  discharge: ClipboardList,
  radiology: ScanLine,
};

const ICON_SIZE = 16;

const OPEN_ERROR = "This document could not be opened. Please close it and try again.";

const PDF_ZOOM_MIN = 0.5;
const PDF_ZOOM_MAX = 3;
const PDF_ZOOM_STEP = 0.25;

// Render a PDF with pdf.js into canvases. Chromium's built-in PDF plugin
// refuses to render blob: URLs inside a modal's nested browsing context and
// also gets stuck (about:blank inner frame, no bytes) on some cross-origin
// signed URLs. Rendering via pdf.js sidesteps the plugin entirely — works
// for Supabase URLs, blob URLs, and same-origin streams alike.
export function PdfFrame({ src }) {
  const containerRef = useRef(null);
  const pdfRef = useRef(null);
  const renderTokenRef = useRef(0);
  const [status, setStatus] = useState("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [zoom, setZoom] = useState(1);
  const [fitScale, setFitScale] = useState(1);

  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    let loadingTask = null;
    setStatus("loading");
    setErrorMsg("");
    pdfRef.current = null;

    (async () => {
      try {
        loadingTask = pdfjsLib.getDocument({ url: src, worker: warmPdfWorker() });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        pdfRef.current = pdf;

        const page = await pdf.getPage(1);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const container = containerRef.current;
        const availWidth = Math.max(320, (container?.clientWidth || 800) - 32);
        const fit = Math.min(2, Math.max(0.75, availWidth / baseViewport.width));
        setFitScale(fit);
        setZoom(fit);
      } catch (e) {
        if (cancelled) return;
        console.error("[PdfFrame] pdf.js load failed:", e);
        setStatus("error");
        setErrorMsg(OPEN_ERROR);
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) {
        try {
          loadingTask.destroy();
        } catch {}
      }
    };
  }, [src]);

  useEffect(() => {
    const pdf = pdfRef.current;
    const container = containerRef.current;
    if (!pdf || !container) return;

    const token = ++renderTokenRef.current;
    let cancelled = false;

    (async () => {
      try {
        while (container.firstChild) container.removeChild(container.firstChild);
        const dpr = window.devicePixelRatio || 1;

        for (let i = 1; i <= pdf.numPages; i++) {
          if (cancelled || token !== renderTokenRef.current) return;
          const page = await pdf.getPage(i);
          const viewport = page.getViewport({ scale: zoom });

          const canvas = document.createElement("canvas");
          canvas.width = Math.round(viewport.width * dpr);
          canvas.height = Math.round(viewport.height * dpr);
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;
          canvas.className = "pdf-js-page";
          container.appendChild(canvas);

          const ctx = canvas.getContext("2d");
          ctx.scale(dpr, dpr);
          await page.render({ canvasContext: ctx, viewport }).promise;
        }
        if (!cancelled && token === renderTokenRef.current) setStatus("ready");
      } catch (e) {
        if (cancelled) return;
        console.error("[PdfFrame] pdf.js render failed:", e);
        setStatus("error");
        setErrorMsg(OPEN_ERROR);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [zoom]);

  const clamp = (v) => Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, v));
  const zoomIn = () => setZoom((z) => clamp(+(z + PDF_ZOOM_STEP).toFixed(2)));
  const zoomOut = () => setZoom((z) => clamp(+(z - PDF_ZOOM_STEP).toFixed(2)));
  const fit = () => setZoom(fitScale);

  return (
    <div className="pdf-js-shell pdf-js-shell--rx">
      <div className="pdf-js-pages pdf-js-pages--scroll" ref={containerRef} />
      {status === "loading" && (
        <div className="pdf-js-overlay" role="status">
          <span className="pdf-spinner" aria-hidden="true" />
          Rendering PDF…
        </div>
      )}
      {status === "error" && (
        <div className="pdf-js-overlay pdf-js-error" role="alert">
          {errorMsg}
        </div>
      )}
      <div className="pdf-zoom-bar" onMouseDown={(e) => e.stopPropagation()}>
        <button
          className="pdf-zoom-btn"
          onClick={zoomOut}
          disabled={zoom <= PDF_ZOOM_MIN + 0.001}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <Minus size={14} />
        </button>
        <input
          className="pdf-zoom-slider"
          type="range"
          min={PDF_ZOOM_MIN}
          max={PDF_ZOOM_MAX}
          step={0.05}
          value={zoom}
          onChange={(e) => setZoom(parseFloat(e.target.value))}
          aria-label="Zoom"
        />
        <button
          className="pdf-zoom-btn"
          onClick={zoomIn}
          disabled={zoom >= PDF_ZOOM_MAX - 0.001}
          aria-label="Zoom in"
          title="Zoom in"
        >
          <Plus size={14} />
        </button>
        <span className="pdf-zoom-pct">{Math.round(zoom * 100)}%</span>
        <button
          className="pdf-zoom-btn"
          onClick={fit}
          aria-label="Fit to width"
          title="Fit to width"
        >
          <Scan size={14} />
        </button>
      </div>
    </div>
  );
}

function openInNewTab(target, name) {
  const win = window.open("", "_blank");
  if (win) {
    win.document.write(
      `<!DOCTYPE html><html><head><title>${name}</title></head><body style="margin:0;padding:0;overflow:hidden"><iframe src="${target}" style="width:100vw;height:100vh;border:none"></iframe></body></html>`,
    );
    win.document.close();
  }
}

export function printPdf(target, name, previousFrame = null) {
  previousFrame?.remove();
  const frame = document.createElement("iframe");
  frame.className = "pdf-print-frame";
  frame.title = `Print ${name}`;
  frame.setAttribute("aria-hidden", "true");
  frame.onload = () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      openInNewTab(target, name);
    }
  };
  frame.src = target;
  document.body.appendChild(frame);
  return frame;
}

const fetchedOnce = (target) => typeof target === "string" && target.startsWith("/");

function usePrintableFile(target, started = null) {
  const wanted = fetchedOnce(target) ? target : null;
  const [file, setFile] = useState({ target: wanted, status: "loading", blobUrl: null });

  useEffect(() => {
    if (!wanted) return undefined;
    const controller = new AbortController();
    let blobUrl = null;
    setFile({ target: wanted, status: "loading", blobUrl: null });
    const request = () =>
      api.get(wanted, { responseType: "blob", signal: controller.signal }).then(({ data }) => data);
    (started ? started.catch(request) : request())
      .then((data) => {
        blobUrl = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
        setFile({ target: wanted, status: "ready", blobUrl });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setFile({ target: wanted, status: "failed", blobUrl: null });
      });
    return () => {
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [wanted, started]);

  if (!wanted) return { status: "direct", blobUrl: null };
  return file.target === wanted ? file : { status: "loading", blobUrl: null };
}

const PdfViewerModal = memo(function PdfViewerModal({
  doc,
  src,
  onClose,
  printable = false,
  printOnly = false,
  notice = null,
}) {
  const [url, setUrl] = useState(null);
  const [loading, setLoading] = useState(!src);
  const [error, setError] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoom, setZoom] = useState(null);
  const [fitScale, setFitScale] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const contentRef = useRef(null);
  const imgRef = useRef(null);
  const panStateRef = useRef(null);
  const didPanRef = useRef(false);
  const pendingAnchorRef = useRef(null);
  const overlayMouseDownRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isOpen = !!(doc || src);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onCloseRef.current?.();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [isOpen]);
  const zoomRef = useRef(null);
  const fitScaleRef = useRef(1);
  const printFrameRef = useRef(null);

  useEffect(() => () => printFrameRef.current?.remove(), []);

  const printDocument = (target, name) => {
    printFrameRef.current = printPdf(target, name, printFrameRef.current);
  };

  const isPannable = zoom != null && zoom > fitScale + 0.001;

  const handlePanStart = (e) => {
    if (!isPannable || !contentRef.current) return;
    const point = e.touches ? e.touches[0] : e;
    panStateRef.current = {
      startX: point.clientX,
      startY: point.clientY,
      scrollLeft: contentRef.current.scrollLeft,
      scrollTop: contentRef.current.scrollTop,
    };
    didPanRef.current = false;
    setIsPanning(true);
    if (!e.touches) e.preventDefault();
  };

  const handlePanMove = (e) => {
    const state = panStateRef.current;
    if (!state || !contentRef.current) return;
    const point = e.touches ? e.touches[0] : e;
    const dx = point.clientX - state.startX;
    const dy = point.clientY - state.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didPanRef.current = true;
    contentRef.current.scrollLeft = state.scrollLeft - dx;
    contentRef.current.scrollTop = state.scrollTop - dy;
  };

  const handlePanEnd = () => {
    panStateRef.current = null;
    setIsPanning(false);
  };

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    fitScaleRef.current = fitScale;
  }, [fitScale]);

  const computeFit = () => {
    const img = imgRef.current;
    const cont = contentRef.current;
    if (!img || !cont || !img.naturalWidth || !img.naturalHeight) return null;
    return Math.min(cont.clientWidth / img.naturalWidth, cont.clientHeight / img.naturalHeight, 1);
  };

  const zoomTo = (nextZoom, clientX, clientY) => {
    const img = imgRef.current;
    const cont = contentRef.current;
    const current = zoomRef.current;
    if (!img || !cont || !img.naturalWidth || current == null) return;
    const fs = fitScaleRef.current;
    const clamped = Math.max(fs, Math.min(4, nextZoom));
    if (Math.abs(clamped - current) < 0.0005) return;
    const contRect = cont.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    // Click in container-viewport space
    const cx = (clientX ?? contRect.left + contRect.width / 2) - contRect.left;
    const cy = (clientY ?? contRect.top + contRect.height / 2) - contRect.top;
    // Image's top-left offset inside the container — captures both the
    // margin:auto centering (when the image fits) and the current scroll
    // (when it overflows). Without this, clicks near the container edge
    // map to the wrong image fraction and zoom lands off-target.
    const imgOffsetX = imgRect.left - contRect.left;
    const imgOffsetY = imgRect.top - contRect.top;
    const curW = img.naturalWidth * current;
    const curH = img.naturalHeight * current;
    const fx = curW ? Math.max(0, Math.min(1, (cx - imgOffsetX) / curW)) : 0.5;
    const fy = curH ? Math.max(0, Math.min(1, (cy - imgOffsetY) / curH)) : 0.5;
    pendingAnchorRef.current = { fx, fy, cx, cy };
    setZoom(clamped);
  };

  useEffect(() => {
    const img = imgRef.current;
    const cont = contentRef.current;
    const anchor = pendingAnchorRef.current;
    if (zoom == null || !img || !cont || !img.naturalWidth || !anchor) return;
    const newW = img.naturalWidth * zoom;
    const newH = img.naturalHeight * zoom;
    const viewW = cont.clientWidth;
    const viewH = cont.clientHeight;
    const maxL = Math.max(0, newW - viewW);
    const maxT = Math.max(0, newH - viewH);
    cont.scrollLeft = Math.max(0, Math.min(maxL, anchor.fx * newW - anchor.cx));
    cont.scrollTop = Math.max(0, Math.min(maxT, anchor.fy * newH - anchor.cy));
    pendingAnchorRef.current = null;
  }, [zoom]);

  const handleImgLoad = () => {
    const fs = computeFit();
    if (fs == null) return;
    setFitScale(fs);
    fitScaleRef.current = fs;
    setZoom(fs);
    zoomRef.current = fs;
  };

  useEffect(() => {
    const cont = contentRef.current;
    if (!cont) return;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (zoomRef.current == null) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomTo(zoomRef.current * factor, e.clientX, e.clientY);
    };
    cont.addEventListener("wheel", onWheel, { passive: false });
    return () => cont.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const cont = contentRef.current;
    const img = imgRef.current;
    if (!cont || !img) return;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const fs = computeFit();
      if (fs == null) return;
      const oldFit = fitScaleRef.current;
      fitScaleRef.current = fs;
      setFitScale(fs);
      const z = zoomRef.current;
      if (z != null && Math.abs(z - oldFit) < 0.001) {
        zoomRef.current = fs;
        setZoom(fs);
      }
    });
    observer.observe(cont);
    return () => observer.disconnect();
  }, [url]);

  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e) => handlePanMove(e);
    const onUp = () => handlePanEnd();
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
  }, [isPanning]);

  const srcUrl = src?.url || null;
  const srcMime = src?.mimeType || null;
  const srcFileName = src?.fileName || null;

  useEffect(() => {
    if (srcUrl) {
      setUrl({
        url: srcUrl,
        mimeType: srcMime || "application/pdf",
        fileName: srcFileName || "document",
      });
      setLoading(false);
      setError(null);
      return;
    }
    if (!doc) return;

    let objectUrl = null;
    let cancelled = false;

    async function loadDoc() {
      setLoading(true);
      setError(null);

      // Mark as reviewed (fire-and-forget)
      if (doc.reviewed === false) {
        api.patch(`/api/documents/${doc.id}/reviewed`).catch(() => {});
      }

      // 1) Always try for a direct signed URL first — Chromium's PDF viewer
      //    renders real HTTPS URLs reliably, but fails silently for blob:
      //    URLs inside a nested browsing context (the modal iframe).
      //    /file-url returns a Supabase signed URL for stored docs and a
      //    404 for docs that only exist as a HealthRay buffer — in which
      //    case we fall through to blob streaming below.
      try {
        const { data } = await api.get(`/api/documents/${doc.id}/file-url`);
        if (!cancelled && data?.url) {
          setUrl({
            url: data.url,
            mimeType: data.mime_type || "application/pdf",
            fileName: data.file_name || doc.file_name || doc.title,
          });
          setLoading(false);
          return;
        }
      } catch (e) {
        console.warn(
          `[PdfViewer] /file-url failed for doc ${doc.id}, falling back to blob stream:`,
          e?.response?.status,
          e?.response?.data?.error || e?.message,
        );
      }

      // 2) Fallback: stream bytes and wrap in a blob URL (HealthRay path).
      try {
        const resp = await api.get(`/api/documents/${doc.id}/stream`, {
          responseType: "blob",
        });
        if (cancelled) return;

        const blob = resp.data;
        // MIME priority: response Content-Type header → blob's own type → default PDF
        // Never trust doc.mime_type from props — HealthRay docs often have wrong stored mime_type
        const headerMime = resp.headers["content-type"]?.split(";")[0].trim();
        const blobMime = blob.type && blob.type !== "application/octet-stream" ? blob.type : null;
        const mimeType =
          headerMime && headerMime !== "application/octet-stream"
            ? headerMime
            : blobMime || "application/pdf";

        objectUrl = URL.createObjectURL(new Blob([blob], { type: mimeType }));
        setUrl({ url: objectUrl, mimeType, fileName: doc.file_name || doc.title });
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to load document:", err);
          setError("Failed to load document");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadDoc();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [doc, srcUrl, srcMime, srcFileName]);

  const printFile = usePrintableFile(
    printable && srcUrl && (srcMime || "application/pdf") === "application/pdf" ? srcUrl : null,
    src?.file ?? null,
  );
  const preparing = printFile.status === "loading";

  if (!doc && !src) return null;

  const viewDoc = doc || {
    doc_type: (src?.mimeType || "").startsWith("image/") ? "imaging" : "prescription",
    title: src?.title || src?.fileName,
    file_name: src?.fileName,
    doc_date: src?.docDate,
    source: src?.source,
  };

  const TitleIcon = ICON_MAP[viewDoc.doc_type] || FileText;

  const isPdf =
    url?.mimeType === "application/pdf" || (typeof url === "string" && url.includes(".pdf"));
  const isImage = url?.mimeType?.startsWith("image/");

  return (
    <div
      className="pdf-modal-overlay"
      data-popover-layer=""
      onMouseDown={(e) => {
        overlayMouseDownRef.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (overlayMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        overlayMouseDownRef.current = false;
      }}
    >
      <div
        className={`pdf-modal ${isFullscreen ? "fullscreen" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={viewDoc.title || viewDoc.file_name || "Document"}
      >
        <div className="pdf-modal-header">
          <div className="pdf-modal-title">
            <span className="pdf-modal-icon" aria-hidden="true">
              <TitleIcon size={20} />
            </span>
            <div>
              <div className="pdf-modal-name">
                {viewDoc.title || viewDoc.file_name || viewDoc.doc_type}
              </div>
              <div className="pdf-modal-meta">
                {fmtDate(viewDoc.doc_date || viewDoc.created_at)}
                {viewDoc.source ? ` · ${viewDoc.source}` : ""}
              </div>
            </div>
          </div>
          <div className="pdf-modal-actions">
            {url && !loading && (
              <>
                <button
                  type="button"
                  className="pdf-btn"
                  onClick={() => setIsFullscreen(!isFullscreen)}
                  title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                  aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                >
                  {isFullscreen ? <Minimize2 size={ICON_SIZE} /> : <Maximize2 size={ICON_SIZE} />}
                </button>
                {!printOnly && (
                  <>
                    <a
                      className="pdf-btn"
                      href={typeof url === "string" ? url : url.url}
                      download={viewDoc.file_name || "document"}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title="Download"
                      aria-label="Download"
                    >
                      <Download size={ICON_SIZE} />
                    </a>
                    <button
                      type="button"
                      className="pdf-btn"
                      aria-label="Open in new tab"
                      onClick={() =>
                        openInNewTab(
                          typeof url === "string" ? url : url.url,
                          viewDoc.file_name || "Document",
                        )
                      }
                      title="Open in new tab"
                    >
                      <ExternalLink size={ICON_SIZE} />
                    </button>
                  </>
                )}
                {printable && (
                  <button
                    type="button"
                    className="pdf-btn pdf-btn--label pdf-btn--primary"
                    onClick={() =>
                      printDocument(
                        printFile.blobUrl || (typeof url === "string" ? url : url.url),
                        viewDoc.file_name || "Document",
                      )
                    }
                    disabled={preparing}
                    aria-busy={preparing}
                    title={preparing ? "Preparing the document" : "Print"}
                    aria-label="Print"
                  >
                    <Printer size={ICON_SIZE} />
                    <span className="pdf-btn__text">{preparing ? "Preparing…" : "Print"}</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              className="pdf-btn pdf-btn-close"
              onClick={onClose}
              title="Close"
              aria-label="Close"
            >
              <X size={ICON_SIZE} />
            </button>
          </div>
        </div>

        {notice}

        <div
          className={`pdf-modal-content ${isPannable ? "pannable" : ""} ${isPanning ? "panning" : ""}`}
          ref={contentRef}
        >
          {(loading || preparing) && (
            <div className="pdf-loading" role="status">
              <div className="pdf-spinner" aria-hidden="true"></div>
              <div>Loading document...</div>
            </div>
          )}

          {error && <div className="pdf-error">{error}</div>}

          {url && !loading && !preparing && !error && (
            <>
              {isPdf && (
                <PdfFrame
                  src={printFile.blobUrl || (typeof url === "string" ? url : url.url)}
                  title={viewDoc.title || "PDF Document"}
                />
              )}
              {isImage && (
                <img
                  ref={imgRef}
                  src={typeof url === "string" ? url : url.url}
                  alt={viewDoc.title || "Document"}
                  className={`pdf-image ${isPannable ? "zoomed" : ""}`}
                  onLoad={handleImgLoad}
                  onMouseDown={handlePanStart}
                  onTouchStart={handlePanStart}
                  onClick={(e) => {
                    if (didPanRef.current) {
                      didPanRef.current = false;
                      return;
                    }
                    const atFit = zoom != null && Math.abs(zoom - fitScale) < 0.001;
                    if (atFit) {
                      zoomTo(Math.max(1, fitScale * 2), e.clientX, e.clientY);
                    } else {
                      zoomTo(fitScale);
                    }
                  }}
                  draggable={false}
                  style={
                    zoom != null && imgRef.current?.naturalWidth
                      ? {
                          width: `${imgRef.current.naturalWidth * zoom}px`,
                          height: `${imgRef.current.naturalHeight * zoom}px`,
                          maxWidth: "none",
                          maxHeight: "none",
                          objectFit: "fill",
                        }
                      : undefined
                  }
                  title={
                    isPannable
                      ? "Drag to pan · Ctrl+scroll to zoom · Click to fit"
                      : "Click to zoom · Ctrl+scroll to zoom"
                  }
                />
              )}
              {!isPdf && !isImage && (
                <iframe
                  src={typeof url === "string" ? url : url.url}
                  title={viewDoc.title || "Document"}
                  className="pdf-iframe"
                />
              )}
            </>
          )}
        </div>
        {isImage && zoom != null && !loading && !error && (
          <div className="pdf-zoom-bar" onMouseDown={(e) => e.stopPropagation()}>
            <button
              className="pdf-zoom-btn"
              onClick={() => zoomTo(zoom / 1.2)}
              title="Zoom out"
              aria-label="Zoom out"
              disabled={zoom <= fitScale + 0.001}
            >
              <Minus size={14} />
            </button>
            <input
              type="range"
              min={fitScale}
              max={4}
              step={0.01}
              value={zoom}
              onChange={(e) => zoomTo(parseFloat(e.target.value))}
              className="pdf-zoom-slider"
            />
            <button
              className="pdf-zoom-btn"
              onClick={() => zoomTo(zoom * 1.2)}
              title="Zoom in"
              aria-label="Zoom in"
              disabled={zoom >= 4 - 0.001}
            >
              <Plus size={14} />
            </button>
            <span className="pdf-zoom-pct">{Math.round(zoom * 100)}%</span>
            <button
              className="pdf-zoom-btn"
              onClick={() => zoomTo(fitScale)}
              title="Fit to screen"
              aria-label="Fit to screen"
            >
              <Scan size={14} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

export default PdfViewerModal;
