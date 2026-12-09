import { useCallback, useEffect, useRef } from "react";
import { printPdf } from "../components/visit/PdfViewerModal";

export default function usePrintBlob() {
  const frame = useRef(null);
  const objectUrl = useRef(null);

  useEffect(
    () => () => {
      frame.current?.remove();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );

  return useCallback((blob, name) => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(blob);
    frame.current = printPdf(objectUrl.current, name, frame.current);
  }, []);
}
