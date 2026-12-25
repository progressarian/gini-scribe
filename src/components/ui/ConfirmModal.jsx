// Lightweight confirmation modal for destructive actions (e.g. deleting
// an uploaded document). Pass `open` + handlers; render anywhere in the
// tree (it portals to body). Kept simple on purpose — no focus trap — because it's
// only used for click-initiated deletes that are dismissable with
// Escape / backdrop click.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

const CONFIRM_COLORS = {
  danger: ["#dc2626", "#b91c1c"],
  primary: ["#2563eb", "#1d4ed8"],
  brand: ["var(--gini)", "var(--gini-d)"],
  success: ["#047857", "#065f46"],
  purple: ["#7c3aed", "#6d28d9"],
};

// `message` takes a node, so a dialog that needs to collect something (a
// reason, a note) can pass fields here rather than hand-rolling a second modal.
// `confirmDisabled` / `busy` / `error` support that case; all are optional and
// default to the plain confirm behaviour every existing caller relies on.
export default function ConfirmModal({
  open,
  title = "Are you sure?",
  message,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  variant = "danger",
  onConfirm,
  onCancel,
  confirmDisabled = false,
  busy = false,
  error = null,
  secondaryLabel,
  onSecondary,
  secondaryDisabled = false,
  focusConfirm = false,
  width = 420,
  icon: Icon,
}) {
  const pressedBackdrop = useRef(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape" && !e.target.closest?.('[role="listbox"], .fu-cal')) onCancel?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const [confirmBg, confirmHoverBg] = CONFIRM_COLORS[variant] || CONFIRM_COLORS.primary;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-popover-layer=""
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        const closes = pressedBackdrop.current && e.target === e.currentTarget;
        pressedBackdrop.current = false;
        if (closes) onCancel?.();
      }}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#fff",
          borderRadius: 12,
          padding: "22px 22px 0",
          maxWidth: width,
          width: "100%",
          maxHeight: "calc(100vh - 32px)",
          overflowY: "auto",
          boxShadow: "0 20px 50px rgba(0, 0, 0, 0.25)",
          fontFamily: "inherit",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 16,
            fontWeight: 700,
            marginBottom: Icon ? 14 : 10,
            color: "#0f172a",
          }}
        >
          {Icon ? (
            <span
              aria-hidden="true"
              style={{
                display: "grid",
                placeItems: "center",
                flex: "none",
                width: 36,
                height: 36,
                borderRadius: 10,
                color: confirmBg,
                background: `color-mix(in srgb, ${confirmBg} 10%, white)`,
              }}
            >
              <Icon size={18} />
            </span>
          ) : null}
          <div style={{ minWidth: 0 }}>{title}</div>
        </div>
        {message && (
          <div
            style={{
              fontSize: 13,
              color: "#475569",
              lineHeight: 1.55,
              marginBottom: 8,
              wordBreak: "break-word",
            }}
          >
            {message}
          </div>
        )}
        {error && (
          <div
            style={{
              fontSize: 12,
              color: "#b91c1c",
              lineHeight: 1.5,
              marginBottom: 2,
              wordBreak: "break-word",
            }}
          >
            {error}
          </div>
        )}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            justifyContent: "flex-end",
            position: "sticky",
            bottom: 0,
            zIndex: 1,
            padding: "10px 0 18px",
            background: "#fff",
          }}
        >
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            style={{
              padding: "8px 14px",
              background: "#f1f5f9",
              color: "#334155",
              border: "1px solid #e2e8f0",
              borderRadius: 6,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {cancelLabel}
          </button>
          {onSecondary ? (
            <button
              type="button"
              disabled={secondaryDisabled || busy}
              onClick={onSecondary}
              style={{
                padding: "8px 14px",
                background: "#fff",
                color: "#334155",
                border: "1px solid #cbd5e1",
                borderRadius: 6,
                fontSize: 13,
                fontWeight: 600,
                cursor: secondaryDisabled || busy ? "not-allowed" : "pointer",
                opacity: secondaryDisabled || busy ? 0.55 : 1,
                fontFamily: "inherit",
              }}
            >
              {secondaryLabel}
            </button>
          ) : null}
          {onConfirm ? (
            <button
              type="button"
              autoFocus={focusConfirm}
              onClick={onConfirm}
              disabled={confirmDisabled || busy}
              onMouseEnter={(e) => {
                if (!confirmDisabled && !busy) e.currentTarget.style.background = confirmHoverBg;
              }}
              onMouseLeave={(e) => (e.currentTarget.style.background = confirmBg)}
              style={{
                padding: "8px 14px",
                background: confirmBg,
                color: "#fff",
                border: 0,
                borderRadius: 6,
                fontSize: 13,
                fontWeight: 700,
                cursor: confirmDisabled || busy ? "not-allowed" : "pointer",
                opacity: confirmDisabled || busy ? 0.55 : 1,
                fontFamily: "inherit",
              }}
            >
              {confirmLabel}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
