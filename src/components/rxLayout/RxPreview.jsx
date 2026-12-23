import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import api from "../../services/api.js";
import useDebounced from "../../hooks/useDebounced";
import InfoTip from "../ui/InfoTip.jsx";

const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;
const PRINT_MARGIN = "<style>html{background:#fff}body{padding:12mm}</style></head>";

export default function RxPreview({ layout }) {
  const key = useDebounced(JSON.stringify(layout), 400);
  const { data, isFetching, isError } = useQuery({
    queryKey: ["admin", "prescription-preview", key],
    queryFn: async () => (await api.post("/api/admin/prescription-preview", JSON.parse(key))).data,
    placeholderData: keepPreviousData,
  });
  const boxRef = useRef(null);
  const [scale, setScale] = useState(0.5);
  const [height, setHeight] = useState(A4_HEIGHT_PX);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const fit = () => setScale(box.clientWidth / A4_WIDTH_PX);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const status = isError
    ? "Could not load the preview"
    : isFetching
      ? "Updating…"
      : "Sample patient · A4";

  return (
    <section className="rxf__sheetWrap" aria-label="Prescription preview">
      <div className="rxf__sheetHead">
        <div className="info-tip-row">
          <h2 className="rxf__legend">Preview</h2>
          <InfoTip label="the sample sheet">
            A sample prescription with your unsaved changes. Scroll it to see the footer. A printed
            prescription is split into A4 pages.
          </InfoTip>
        </div>
        <span className="rxf__sheetStatus" aria-live="polite">
          {status}
        </span>
      </div>
      <div
        ref={boxRef}
        className="rxf__sheetBox"
        role="region"
        aria-label="Sample prescription"
        tabIndex={0}
      >
        <div style={{ height: height * scale }}>
          {data?.html ? (
            <iframe
              title="Prescription on an A4 sheet"
              className="rxf__sheet"
              sandbox="allow-same-origin"
              onLoad={(e) =>
                setHeight(Math.max(A4_HEIGHT_PX, e.target.contentDocument?.body?.offsetHeight || 0))
              }
              srcDoc={data.html.replace("</head>", PRINT_MARGIN)}
              style={{ height, transform: `scale(${scale})` }}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}
