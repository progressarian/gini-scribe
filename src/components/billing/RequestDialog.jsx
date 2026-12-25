import { Fragment, useId } from "react";
import Ico from "../giniflow/Ico";
import BillDialogLayer from "./BillDialogLayer";
import useDialog from "./useDialog";
import "../../styles/flow.css";
import "../../pages/flow/FlowSettings.css";
import "../../pages/billing/billing.css";
import "../../pages/billing/billingUi.css";
import "../giniflow/cancelRequests.css";
import "../../pages/billing/deskRequests.css";

export function RequestFacts({ facts }) {
  const shown = facts.filter(([, value]) => value);
  if (!shown.length) return null;
  return (
    <dl className="cxl-facts">
      {shown.map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

export default function RequestDialog({
  title,
  icon,
  danger = false,
  wide = false,
  noValidate = false,
  error,
  errorId,
  cancelLabel = "Cancel",
  submitLabel,
  submitDisabled = false,
  onCancel,
  onClose,
  onSubmit,
  children,
}) {
  const ref = useDialog(true, onClose);
  const titleId = useId();
  return (
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={onClose} role="presentation">
        <form
          ref={ref}
          className={`flow-card bill-dialog dreq-dialog${wide ? " bill-dialog--wide" : ""}${
            danger ? " dreq-dialog--danger" : ""
          }`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(e) => e.stopPropagation()}
          onSubmit={onSubmit}
          noValidate={noValidate}
        >
          <header className="dreq-dialog__head">
            <span className="dreq-dialog__icon">
              <Ico as={icon} size={18} />
            </span>
            <h2 id={titleId} className="bill-dialog__title">
              {title}
            </h2>
          </header>
          {children}
          {error ? (
            <p id={errorId} className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="bill-dialog__actions">
            <button type="button" className="flow-btn flow-btn-ghost" onClick={onCancel ?? onClose}>
              {cancelLabel}
            </button>
            <button
              type="submit"
              className={`flow-btn ${danger ? "flow-btn-red" : "flow-btn-primary"}`}
              disabled={submitDisabled}
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </BillDialogLayer>
  );
}
