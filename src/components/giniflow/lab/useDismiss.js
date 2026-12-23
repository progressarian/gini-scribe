import { useEffect, useRef } from "react";
import { focusFirst, keepTabInside } from "../../../utils/focusTrap";

const LAYER_ABOVE = "[data-popover-layer], .bill-dialog-layer";
const POPOVER_ABOVE = '[data-popover-layer]:not([aria-modal="true"])';
const MODAL_ABOVE = '.bill-dialog-layer, [aria-modal="true"], .pdf-modal-overlay';

export default function useDismiss(open, onClose, ref, { holdFocus = false } = {}) {
  const opener = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    if (holdFocus) focusFirst(ref.current);
    const layerAbove = () => !!document.querySelector(LAYER_ABOVE);
    const onKey = (e) => {
      if (e.key === "Escape" && !layerAbove()) onClose();
      if (!holdFocus || e.defaultPrevented || document.querySelector(POPOVER_ABOVE)) return;
      keepTabInside([...document.querySelectorAll(MODAL_ABOVE)].at(-1) || ref.current, e);
    };
    const onDown = (e) =>
      ref.current &&
      !ref.current.contains(e.target) &&
      !e.target.closest?.(LAYER_ABOVE) &&
      onClose();
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open, onClose, ref, holdFocus]);
}
