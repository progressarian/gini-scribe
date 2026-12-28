import { useCallback, useEffect, useRef, useState } from "react";
import { CircleUserRound, KeyRound, LogOut } from "lucide-react";
import { staffRoleLabel } from "../../../shared/staffRoles";
import useDismissOnOutside from "../../hooks/useDismissOnOutside";
import AnchoredPopover from "../ui/AnchoredPopover";
import ChangePinDialog from "./ChangePinDialog";
import "./header.css";

export default function AccountMenu({ user, onLogout, sidebar = false, onTip }) {
  const buttonRef = useRef(null);
  const popupRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [changingPin, setChangingPin] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useDismissOnOutside([buttonRef, popupRef], close, open);

  useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => popupRef.current?.querySelector("button")?.focus());
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, close]);

  const closePinDialog = useCallback(() => {
    setChangingPin(false);
    buttonRef.current?.focus();
  }, []);

  if (!user) return null;
  const name = user.name || "My account";

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={sidebar ? "tab-btn tab-btn--inactive" : "hdr-user"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Account: ${name}`}
        title={onTip ? undefined : name}
        onClick={() => {
          onTip?.(null);
          setOpen((was) => !was);
        }}
        onMouseEnter={(e) => onTip?.(name, e.currentTarget)}
        onMouseLeave={() => onTip?.(null)}
      >
        <CircleUserRound
          size={18}
          className={sidebar ? "tab-btn__icon" : "hdr-user__icon"}
          aria-hidden="true"
        />
        <span className={sidebar ? "tab-btn__label" : "hdr-user__name"}>{name}</span>
      </button>
      {open ? (
        <AnchoredPopover
          anchorRef={buttonRef}
          popoverRef={popupRef}
          align={sidebar ? "left" : "right"}
          width={260}
        >
          <div className="hdr-account" role="dialog" aria-label="Your account">
            <div className="hdr-account__who">
              <p className="hdr-account__name">{name}</p>
              <p className="hdr-account__role">{staffRoleLabel(user.role)}</p>
            </div>
            <button
              type="button"
              className="hdr-account__action"
              onClick={() => {
                close();
                setChangingPin(true);
              }}
            >
              <KeyRound size={16} aria-hidden="true" />
              Change PIN
            </button>
            <button
              type="button"
              className="hdr-account__action hdr-account__action--logout"
              onClick={onLogout}
            >
              <LogOut size={16} aria-hidden="true" />
              Logout
            </button>
          </div>
        </AnchoredPopover>
      ) : null}
      {changingPin ? <ChangePinDialog onClose={closePinDialog} /> : null}
    </>
  );
}
