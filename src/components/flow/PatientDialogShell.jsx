import { useId } from "react";
import { createPortal } from "react-dom";
import { UserPlus, X } from "lucide-react";
import useDialog from "../billing/useDialog";
import "../../styles/flow.css";
import "./NewPatientModal.css";

export function PatientDialogLayer({ children }) {
  return createPortal(
    <div className="flow-root fset patient-dialog-layer">{children}</div>,
    document.body,
  );
}

export default function PatientDialogShell({
  title,
  subtitle,
  icon: Icon = UserPlus,
  onClose,
  busy = false,
  onSubmit,
  footer = null,
  children,
}) {
  const ref = useDialog(true, () => !busy && onClose());
  const titleId = useId();
  return (
    <div className="flow-dialog-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <form
        ref={ref}
        className="patient-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}
        noValidate
      >
        <header className="patient-dialog__head">
          <span className="patient-dialog__icon" aria-hidden="true">
            <Icon size={18} />
          </span>
          <div className="patient-dialog__heading">
            <h2 id={titleId} className="patient-dialog__title">
              {title}
            </h2>
            {subtitle && <p className="patient-dialog__subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="patient-dialog__close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="patient-dialog__body">{children}</div>
        {footer && <footer className="patient-dialog__foot">{footer}</footer>}
      </form>
    </div>
  );
}
