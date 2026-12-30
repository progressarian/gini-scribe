import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import PdfViewerModal, { warmPdfWorker } from "../../visit/PdfViewerModal";
import api, { API_URL } from "../../../services/api";

const PREFETCH_DWELL_MS = 150;
const PREFETCH_KEEP_MS = 10000;

const sameOrigin = (href) => (href.startsWith(API_URL) ? href.slice(API_URL.length) : href);

const stillFresh = (held, href) =>
  Boolean(held) && held.href === href && Date.now() - held.at < PREFETCH_KEEP_MS;

function usePrefetchedFile(href, enabled) {
  const held = useRef(null);
  const timer = useRef(null);

  const cancel = () => clearTimeout(timer.current);

  const start = () => {
    if (stillFresh(held.current, href)) return;
    const file = api.get(sameOrigin(href), { responseType: "blob" }).then(({ data }) => data);
    file.catch(() => {});
    held.current = { href, at: Date.now(), file };
  };

  const wait = () => {
    if (!enabled) return;
    cancel();
    timer.current = setTimeout(start, PREFETCH_DWELL_MS);
  };

  const take = () => {
    cancel();
    const file = stillFresh(held.current, href) ? held.current.file : null;
    held.current = null;
    return file;
  };

  useEffect(() => cancel, []);

  return { wait, cancel, take };
}

export default function PdfViewer({ pdf, onClose }) {
  if (!pdf) return null;
  return createPortal(
    <PdfViewerModal
      src={{
        url: sameOrigin(pdf.href),
        mimeType: pdf.mimeType || "application/pdf",
        fileName: pdf.fileName,
        title: pdf.title,
        file: pdf.file ?? null,
      }}
      printable
      printOnly={Boolean(pdf.printOnly)}
      onClose={onClose}
    />,
    document.body,
  );
}

export function PdfButton({
  href,
  title,
  fileName,
  mimeType,
  printOnly = false,
  prefetch = false,
  children,
  ...button
}) {
  const [pdf, setPdf] = useState(null);
  const prefetched = usePrefetchedFile(href, prefetch);
  useEffect(() => {
    warmPdfWorker();
  }, []);
  return (
    <>
      <button
        type="button"
        {...button}
        onPointerEnter={prefetched.wait}
        onPointerLeave={prefetched.cancel}
        onFocus={prefetched.wait}
        onBlur={prefetched.cancel}
        onClick={() =>
          setPdf({ href, title, fileName, mimeType, printOnly, file: prefetched.take() })
        }
      >
        {children}
      </button>
      <PdfViewer pdf={pdf} onClose={() => setPdf(null)} />
    </>
  );
}
