import { useId, useRef } from "react";
import { LoaderCircle, X } from "lucide-react";
import useDialog from "./useDialog";
import BillDialogLayer from "./BillDialogLayer";

export function AppField({ id, label, hint, required = false, wide = false, children }) {
  return (
    <div className={`fset__field${wide ? " app-field--wide" : ""}`}>
      <label htmlFor={id} id={`${id}-label`}>
        {label}
        {required ? (
          <span className="app-field__req" aria-hidden="true">
            {" "}
            *
          </span>
        ) : null}
      </label>
      {children}
      {hint ? (
        <small id={`${id}-hint`} className="flow-muted">
          {hint}
        </small>
      ) : null}
    </div>
  );
}

// The popup used across /settings/app. The title and buttons stay put while the
// fields scroll. Clicking outside never throws away a half-filled form.
export default function AppDialog({
  title,
  subtitle,
  error,
  dirty = false,
  busy = false,
  ready = true,
  danger = false,
  submitLabel,
  onSubmit,
  onClose,
  children,
}) {
  const id = useId();
  const close = () => {
    if (!busy) onClose();
  };
  const ref = useDialog(true, close);
  const pressedOutside = useRef(false);

  return (
    <BillDialogLayer>
      <div
        className="flow-dialog-backdrop app-dialog__backdrop"
        role="presentation"
        onPointerDown={(e) => {
          e.stopPropagation();
          pressedOutside.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (pressedOutside.current && e.target === e.currentTarget && !dirty) close();
        }}
      >
        <form
          ref={ref}
          className={`flow-card bill-dialog app-dialog${danger ? " app-dialog--small" : ""}`}
          role={danger ? "alertdialog" : "dialog"}
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          aria-describedby={danger ? `${id}-body` : undefined}
          onSubmit={(e) => {
            e.stopPropagation();
            onSubmit(e);
          }}
        >
          <header className="app-dialog__head">
            {subtitle ? <p className="app-dialog__sub">{subtitle}</p> : null}
            <h2 id={`${id}-title`} className="app-dialog__title">
              {title}
            </h2>
          </header>
          <div id={`${id}-body`} className="app-dialog__body">
            {children}
          </div>
          <footer className="app-dialog__foot">
            {error ? (
              <p className="app-dialog__error" role="alert">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`flow-btn ${danger ? "flow-btn-red" : "flow-btn-primary"}`}
              disabled={busy || !ready}
            >
              {busy ? <LoaderCircle className="app-spin" size={15} aria-hidden="true" /> : null}
              {busy ? (danger ? "Deleting…" : "Saving…") : submitLabel}
            </button>
          </footer>
          <button
            type="button"
            className="bill-icon-btn app-dialog__close"
            aria-label="Close"
            disabled={busy}
            onClick={close}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </form>
      </div>
    </BillDialogLayer>
  );
}
