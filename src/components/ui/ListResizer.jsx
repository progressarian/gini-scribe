import { useCallback, useState } from "react";
import "./ListResizer.css";

const KEY_STEP = 16;

const clampWidth = (value, { min, max }) => Math.min(max, Math.max(min, value));

function savedWidth(limits) {
  try {
    const saved = Number(localStorage.getItem(limits.key));
    return saved ? clampWidth(saved, limits) : limits.initial;
  } catch {
    return limits.initial;
  }
}

export function useListWidth(limits) {
  const [width, setWidth] = useState(() => savedWidth(limits));
  const change = useCallback(
    (next) => {
      const value = clampWidth(Math.round(next), limits);
      setWidth(value);
      try {
        localStorage.setItem(limits.key, String(value));
      } catch {
        return;
      }
    },
    [limits],
  );
  return [width, change];
}

export default function ListResizer({
  width,
  limits,
  onChange,
  label = "Resize the patient list",
  panelAfter = false,
}) {
  const toward = panelAfter ? -1 : 1;
  const drag = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const move = (ev) => onChange(startWidth + toward * (ev.clientX - startX));
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      document.body.classList.remove("bc-resizing");
    };
    document.body.classList.add("bc-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };
  const keys = {
    ArrowLeft: () => onChange(width - toward * KEY_STEP),
    ArrowRight: () => onChange(width + toward * KEY_STEP),
    Home: () => onChange(limits.min),
    End: () => onChange(limits.max),
  };
  return (
    <div
      className="bc-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={drag}
      onDoubleClick={() => onChange(limits.initial)}
      onKeyDown={(e) => {
        if (!keys[e.key]) return;
        e.preventDefault();
        keys[e.key]();
      }}
    >
      <span className="bc-resizer__grip" aria-hidden="true" />
    </div>
  );
}
