import { useEffect } from "react";
import AnchoredPopover from "../../ui/AnchoredPopover";

export default function CardPopover({
  anchorRef,
  popoverRef,
  title,
  patient,
  label,
  role = "dialog",
  className = "",
  children,
}) {
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      popoverRef.current?.querySelector("[data-first-focus]")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [popoverRef]);

  return (
    <AnchoredPopover
      anchorRef={anchorRef}
      popoverRef={popoverRef}
      align="right"
      keepOnScreen
      className="gf gf-layer mgr-room"
    >
      <div className={`pc-menu ${className}`.trim()} role={role} aria-label={label}>
        <div className="pcm-hd">
          {title}
          <span className="pcm-who">{patient}</span>
        </div>
        {children}
      </div>
    </AnchoredPopover>
  );
}
