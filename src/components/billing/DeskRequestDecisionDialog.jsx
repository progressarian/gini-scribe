import { useId, useState } from "react";
import { Check, X } from "lucide-react";
import {
  useApproveDeskRequest,
  useRejectDeskRequest,
} from "../../queries/hooks/useBillingRequests";
import { REFUND_MODES } from "../../../shared/billingVocab.js";
import { fromPaise, moneyTyped, requestErrorOf } from "./format";
import { refundLegsText, refundModeText } from "./counter/lineText";
import Dropdown from "../ui/Dropdown";
import RequestDialog, { RequestFacts } from "./RequestDialog";
import TextArea from "../ui/TextArea.jsx";

const DEPOSIT_PAY_MODES = ["cash", "card", "upi"];

function RefundSummary({ request }) {
  const preview = request.refund?.preview;
  if (!preview) {
    return request.refund?.preview_error ? (
      <p className="bill-dialog__error">{request.refund.preview_error}</p>
    ) : null;
  }
  return (
    <div className="fset__cardsub">
      <ul className="dreq__lines">
        {preview.lines.map((line) => (
          <li key={line.line_id}>
            {line.bill_name} × {line.quantity} — {fromPaise(line.patient_payable)}
          </li>
        ))}
      </ul>
      <div>
        Credit note for {fromPaise(preview.totals.payable)}.{" "}
        {preview.refund.due > 0
          ? `${fromPaise(preview.refund.due)} goes back to the patient.`
          : "No money goes back."}
        {preview.refund.against_balance > 0
          ? ` ${fromPaise(preview.refund.against_balance)} reduces the balance still owed first.`
          : ""}
      </div>
      {preview.tests_done.length ? (
        <div>
          {preview.tests_done.join(", ")} already done — write your reason in the note to approve.
        </div>
      ) : null}
    </div>
  );
}

export default function DeskRequestDecisionDialog({ request, mode, subject, onClose, onDone }) {
  const approve = useApproveDeskRequest();
  const reject = useRejectDeskRequest();
  const rejecting = mode === "reject";
  const depositRefund = request.kind === "deposit_refund";
  const creditLimit = request.kind === "credit_limit";
  const refund = request.kind === "refund" || depositRefund;
  const decide = rejecting ? reject : approve;
  const asked = request.refund?.requested_mode ?? request.deposit_refund?.requested_mode ?? null;
  const modes = depositRefund ? DEPOSIT_PAY_MODES : REFUND_MODES;
  const [note, setNote] = useState("");
  const [refundMode, setRefundMode] = useState(asked);
  const [modeReason, setModeReason] = useState("");
  const [limit, setLimit] = useState(creditLimit ? String(request.credit_limit.asked / 100) : "");
  const [error, setError] = useState("");
  const limitId = useId();
  const noteId = useId();
  const modeId = useId();
  const modeReasonId = useId();
  const modeChanged = refund && !rejecting && refundMode !== asked;
  const legs = request.refund?.preview?.refund?.legs;

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await decide.mutateAsync(
        rejecting
          ? { id: request.id, note }
          : {
              id: request.id,
              note: note.trim() || undefined,
              ...(creditLimit ? { approved_amount: limit } : {}),
              ...(refund ? { approved_mode: refundMode } : {}),
              ...(modeChanged ? { mode_reason: modeReason.trim() } : {}),
            },
      );
      onDone(rejecting ? `Rejected — ${subject}` : `Approved — ${subject}`);
    } catch (err) {
      setError(
        requestErrorOf(err, rejecting ? "Could not reject the request" : "Could not approve it"),
      );
    }
  };

  const title = rejecting
    ? `Reject request for ${subject}`
    : refund || creditLimit
      ? `Approve ${subject}?`
      : `Bill ${subject} again?`;

  return (
    <RequestDialog
      title={title}
      icon={rejecting ? X : Check}
      danger={rejecting}
      error={error}
      submitLabel={
        decide.isPending
          ? rejecting
            ? "Rejecting…"
            : "Approving…"
          : rejecting
            ? "Reject request"
            : creditLimit
              ? "Approve limit"
              : refund
                ? "Approve refund"
                : "Approve request"
      }
      submitDisabled={
        decide.isPending ||
        (modeChanged && !modeReason.trim()) ||
        (creditLimit && !rejecting && !Number(limit))
      }
      onClose={onClose}
      onSubmit={submit}
    >
      <RequestFacts
        facts={[
          [
            "Patient",
            [request.patient?.name, request.patient?.file_no].filter(Boolean).join(" · "),
          ],
          ["Bill", request.bill_no],
          ["Asked by", request.requested_by?.name],
          ...(creditLimit
            ? [
                ["Credit used now", fromPaise(request.credit_limit.owed)],
                [
                  "Usual limit",
                  request.credit_limit.standard === null
                    ? "Not set"
                    : fromPaise(request.credit_limit.standard),
                ],
              ]
            : []),
        ]}
      />
      <p className="fset__cardsub">
        {rejecting
          ? "The desk sees this note, so say why — a rejection without a note is refused."
          : creditLimit
            ? "This patient may use credit up to the new limit on hospital bills until an admin removes it. It must be approved by someone other than the person who asked, or by an admin."
            : depositRefund
              ? `Approving lets the desk pay ${fromPaise(request.deposit_refund.amount)} back from ${request.patient?.name ?? "the patient"}'s deposit. It must be approved by someone other than the person who asked, or by an admin.`
              : refund && refundMode === "deposit"
                ? "Approving makes the credit note now and keeps the money as this patient's deposit — nothing is paid out at the counter."
                : refund
                  ? "Approving makes the credit note now. The desk then pays the money back from its counter."
                  : "The desk may add this item to the visit once more. One approval allows one extra line."}
      </p>
      <p className="dreq__quote">{request.reason}</p>
      {refund && !depositRefund ? <RefundSummary request={request} /> : null}
      {refund && !rejecting ? (
        <>
          <div className="fset__field">
            <label htmlFor={modeId} id={`${modeId}-label`}>
              Money goes back as
            </label>
            <Dropdown
              id={modeId}
              value={refundMode}
              onChange={setRefundMode}
              options={modes.map((value) => ({
                value,
                label: `${refundModeText(value)}${value === asked ? " (asked for)" : ""}`,
              }))}
            />
            {refundMode === "as_paid" && legs?.length ? (
              <div className="dreq__muted">{refundLegsText(legs, fromPaise)}</div>
            ) : null}
          </div>
          {modeChanged ? (
            <div className="fset__field">
              <label htmlFor={modeReasonId}>Why another way than the desk asked</label>
              <TextArea
                id={modeReasonId}
                className="jb-assign"
                rows={2}
                maxLength={1000}
                value={modeReason}
                onChange={(e) => setModeReason(e.target.value)}
              />
            </div>
          ) : null}
        </>
      ) : null}
      {creditLimit && !rejecting ? (
        <div className="fset__field">
          <label htmlFor={limitId}>New limit for this patient (₹)</label>
          <input
            id={limitId}
            className="jb-assign"
            inputMode="decimal"
            required
            value={limit}
            onChange={(e) => setLimit(moneyTyped(e.target.value))}
          />
        </div>
      ) : null}
      <div className="fset__field">
        <label htmlFor={noteId}>{rejecting ? "Note" : "Note for the desk"}</label>
        <TextArea
          id={noteId}
          className="jb-assign"
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </RequestDialog>
  );
}
