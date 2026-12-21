import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export default function AnchoredPopover({
  anchorRef,
  children,
  align = "left",
  matchWidth = false,
  minWidth = false,
  keepOnScreen = false,
  width,
  gap = 4,
  className = "",
  popoverRef,
  container,
}) {
  const innerRef = useRef(null);
  const ref = popoverRef || innerRef;
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const place = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const a = anchor.getBoundingClientRect();
      const el = ref.current;
      const h = el?.offsetHeight || 0;
      const w = matchWidth ? a.width : width || el?.offsetWidth || 0;
      const below = window.innerHeight - a.bottom;
      const flip = h > 0 && below < h + gap && a.top > below;
      const left = align === "right" ? a.right - w : a.left;
      const under = a.bottom + gap;
      const lowest = Math.max(4, window.innerHeight - h - 4);
      setPos({
        top: flip ? Math.max(4, a.top - h - gap) : keepOnScreen ? Math.min(under, lowest) : under,
        left: Math.min(Math.max(4, left), Math.max(4, window.innerWidth - w - 4)),
        width: matchWidth ? a.width : width,
        minWidth: minWidth ? a.width : undefined,
      });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [anchorRef, ref, align, matchWidth, minWidth, keepOnScreen, width, gap]);

  useEffect(() => {
    if (ref.current) ref.current.style.visibility = pos ? "visible" : "hidden";
  }, [pos, ref]);

  return createPortal(
    <div
      ref={ref}
      className={className}
      data-popover-layer=""
      style={{
        position: "fixed",
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        ...(pos?.width ? { width: pos.width } : null),
        ...(pos?.minWidth ? { minWidth: pos.minWidth } : null),
        zIndex: 1200,
        visibility: pos ? "visible" : "hidden",
      }}
    >
      {children}
    </div>,
    container ?? document.body,
  );
}
