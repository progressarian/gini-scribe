import { useId, useRef, useState } from "react";
import { Info } from "lucide-react";
import AnchoredPopover from "./AnchoredPopover";
import "./InfoTip.css";

export default function InfoTip({ label, trigger, children }) {
  const ref = useRef(null);
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const show = () => setOpen(true);
  const hide = () => setOpen(false);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={trigger ? "info-tip info-tip--text" : "info-tip"}
        aria-label={trigger ? undefined : `About ${label}`}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={show}
        onKeyDown={(e) => e.key === "Escape" && hide()}
      >
        {trigger ?? <Info size={15} aria-hidden="true" />}
      </button>
      {open ? (
        <AnchoredPopover anchorRef={ref} gap={6}>
          <div id={tipId} role="tooltip" className="info-tip__box">
            {children}
          </div>
        </AnchoredPopover>
      ) : null}
    </>
  );
}
