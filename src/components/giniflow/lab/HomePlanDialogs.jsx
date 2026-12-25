import { useId, useState } from "react";
import LoadingRows from "../LoadingRows";
import BillDialogLayer from "../../billing/BillDialogLayer";
import useDialog from "../../billing/useDialog";
import { useHomePlanHistory } from "../../../queries/hooks/useGiniflowLab";
import "../../../styles/flow.css";
import "../../../pages/billing/billing.css";
import "../../../pages/billing/billingUi.css";
import "../cancelRequests.css";
import "./HomePlanPanel.css";
import TextArea from "../../ui/TextArea.jsx";
import { doctorLabel } from "../../../../shared/labOnly.js";

const when = (iso) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });

function DialogShell({ title, onClose, onSubmit, children, actions }) {
  const titleId = useId();
  const ref = useDialog(true, onClose);
  const Tag = onSubmit ? "form" : "div";
  return (
    <BillDialogLayer>
      <div
        className="flow-dialog-backdrop"
        onClick={onClose}
        role="presentation"
        data-popover-layer=""
      >
        <Tag
          ref={ref}
          className="flow-card bill-dialog hp-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(e) => e.stopPropagation()}
          {...(onSubmit
            ? {
                noValidate: true,
                onSubmit: (e) => {
                  e.preventDefault();
                  onSubmit();
                },
              }
            : {})}
        >
          <h2 id={titleId} className="bill-dialog__title">
            {title}
          </h2>
          {children}
          <div className="bill-dialog__actions">{actions}</div>
        </Tag>
      </div>
    </BillDialogLayer>
  );
}

function Who({ row }) {
  return (
    <dl className="cxl-facts">
      <dt>Patient</dt>
      <dd>{[row.name, row.file_no].filter(Boolean).join(" · ")}</dd>
      {row.phone ? (
        <>
          <dt>Phone</dt>
          <dd>{row.phone}</dd>
        </>
      ) : null}
    </dl>
  );
}

export function RefuseDialog({ row, busy, error, onConfirm, onClose }) {
  const reasonId = useId();
  const [reason, setReason] = useState("");
  return (
    <DialogShell
      title="Mark home collection as refused"
      onClose={onClose}
      onSubmit={() => onConfirm(reason.trim())}
      actions={
        <>
          <button type="button" className="flow-btn flow-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="flow-btn flow-btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Mark as refused"}
          </button>
        </>
      }
    >
      <Who row={row} />
      <p className="hp-dialog__note">
        Everyone on this lab list and on the GHM page will see that this patient refused home
        collection. You can withdraw it later.
      </p>
      <label className="hp-dialog__field" htmlFor={reasonId}>
        Reason <span className="hp-dialog__optional">(optional)</span>
      </label>
      <TextArea
        id={reasonId}
        className="hp-dialog__input"
        rows={3}
        maxLength={300}
        value={reason}
        placeholder="For example: will come to GHM for the test"
        onChange={(e) => setReason(e.target.value)}
      />
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
    </DialogShell>
  );
}

export function HistoryDialog({ row, onClose }) {
  const { data, isLoading, isError, refetch } = useHomePlanHistory(row.id, true);
  const rows = data?.rows || [];
  return (
    <DialogShell
      title="Home collection history"
      onClose={onClose}
      actions={
        <button type="button" className="flow-btn flow-btn-ghost" onClick={onClose}>
          Close
        </button>
      }
    >
      <Who row={row} />
      {isLoading ? (
        <LoadingRows type="lines" label="Loading history" />
      ) : isError ? (
        <p className="bill-dialog__error" role="alert">
          Unable to load the history.{" "}
          <button type="button" className="flow-btn flow-btn-ghost" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : !rows.length ? (
        <p className="hp-dialog__note">No changes recorded yet.</p>
      ) : (
        <ol className="hp-history">
          {rows.map((entry) => (
            <li key={entry.id} className="hp-history__item">
              <div className="hp-history__what">{entry.field_label || entry.field}</div>
              <div className="hp-history__change">
                <span className="hp-history__old">{doctorLabel(entry.old_value) || "—"}</span>
                <span className="hp-history__arrow"> → </span>
                <span>{doctorLabel(entry.new_value) || "—"}</span>
              </div>
              <div className="hp-history__meta">
                {entry.changed_by || "System"} · {when(entry.changed_at)}
              </div>
            </li>
          ))}
        </ol>
      )}
    </DialogShell>
  );
}
