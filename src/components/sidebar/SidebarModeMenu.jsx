import { useCallback, useEffect, useRef } from "react";
import { Check, PanelLeft, PanelLeftClose, PanelLeftOpen, SquareMousePointer } from "lucide-react";
import AnchoredPopover from "../ui/AnchoredPopover";
import useDismissOnOutside from "../../hooks/useDismissOnOutside";
import { SIDEBAR_MODES } from "../../hooks/useSidebarMode";

const OPTIONS = [
  { value: SIDEBAR_MODES.OPEN, label: "Open", icon: PanelLeftOpen },
  { value: SIDEBAR_MODES.CLOSED, label: "Closed", icon: PanelLeftClose },
  { value: SIDEBAR_MODES.HOVER, label: "Open on hover", icon: SquareMousePointer },
];

export default function SidebarModeMenu({ mode, onChange, open, onOpenChange }) {
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  useDismissOnOutside([buttonRef, menuRef], close, open);
  const current = OPTIONS.find((option) => option.value === mode);

  useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() =>
      menuRef.current?.querySelector('[aria-checked="true"]')?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const finish = () => {
    close();
    buttonRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      finish();
      return;
    }
    if (e.key === "Tab") {
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = [...menuRef.current.querySelectorAll("button")];
    const step = e.key === "ArrowDown" ? 1 : -1;
    const next = buttons.indexOf(document.activeElement) + step;
    buttons[(next + buttons.length) % buttons.length].focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="tab-btn tab-btn--inactive"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Sidebar: ${current.label}`}
        title="Sidebar display"
        onClick={() => onOpenChange(!open)}
      >
        <PanelLeft size={18} className="tab-btn__icon" aria-hidden="true" />
        <span className="tab-btn__label">Sidebar: {current.label}</span>
      </button>
      {open ? (
        <AnchoredPopover anchorRef={buttonRef} popoverRef={menuRef} width={190}>
          <div
            className="side-mode"
            role="menu"
            tabIndex={-1}
            aria-label="Sidebar display"
            onKeyDown={onKeyDown}
          >
            {OPTIONS.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={value === mode}
                className="side-mode__option"
                onClick={() => {
                  onChange(value);
                  finish();
                }}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
                {value === mode ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </AnchoredPopover>
      ) : null}
    </>
  );
}
