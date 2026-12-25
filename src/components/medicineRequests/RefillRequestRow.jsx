import { useState } from "react";
import { Check, PackageCheck, X } from "lucide-react";
import Ico from "../giniflow/Ico";
import RejectForm from "./RejectForm";
import StatusTag from "./StatusTag";
import TimeStamp from "./TimeStamp";
import { REFILL_STATES, stateIn } from "./requestStates";
import { patientName } from "./requestText";

function RefillItem({ item }) {
  const detail = [item.dose, item.timing].filter(Boolean).join(" · ");
  return (
    <li className="mreq-item">
      <span className="mreq-qty">
        {item.quantity}
        <span aria-hidden="true">×</span>
      </span>
      <span className="mreq-item__name">
        {item.medication_name}
        {detail ? <small>{detail}</small> : null}
      </span>
    </li>
  );
}

export default function RefillRequestRow({ request, onDecide }) {
  const [rejecting, setRejecting] = useState(false);
  const [saving, setSaving] = useState(null);
  const { status } = request;
  const name = patientName(request);
  const state = stateIn(REFILL_STATES, status, "pending");

  const decide = async (next, reason) => {
    setSaving(next);
    const saved = await onDecide(request, next, reason);
    setSaving(null);
    if (saved) setRejecting(false);
  };

  return (
    <li className="mreq-row">
      <div className="mreq-row__body">
        <div className="mreq-row__head">
          <StatusTag state={state} />
          <TimeStamp prefix="Requested" at={request.requested_at} />
          {status !== "pending" ? (
            <TimeStamp prefix={`· ${state.label}`} at={request.status_updated_at} />
          ) : null}
        </div>
        <ul className="mreq-items">
          {(request.items || []).map((item) => (
            <RefillItem key={item.id} item={item} />
          ))}
        </ul>
        {request.notes ? (
          <p className="mreq-note">
            <strong>Patient note</strong>
            {request.notes}
          </p>
        ) : null}
        {status === "rejected" && request.reject_reason ? (
          <p className="mreq-note" data-tone="red">
            <strong>Reason for rejecting</strong>
            {request.reject_reason}
          </p>
        ) : null}
        {rejecting ? (
          <RejectForm
            placeholder="For example: out of stock, prescription expired"
            busy={saving === "rejected"}
            onCancel={() => setRejecting(false)}
            onConfirm={(reason) => decide("rejected", reason)}
          />
        ) : null}
      </div>
      {status === "fulfilled" || rejecting ? null : (
        <div className="mreq-actions">
          {status !== "rejected" ? (
            <button
              type="button"
              className="mreq-btn mreq-btn--danger"
              disabled={Boolean(saving)}
              aria-label={`Reject the refill of ${name}`}
              onClick={() => setRejecting(true)}
            >
              <Ico as={X} /> Reject
            </button>
          ) : null}
          <button
            type="button"
            className={`mreq-btn${status === "approved" ? " mreq-btn--primary" : ""}`}
            disabled={Boolean(saving)}
            aria-label={`Mark the refill of ${name} fulfilled`}
            onClick={() => decide("fulfilled")}
          >
            <Ico as={PackageCheck} /> {saving === "fulfilled" ? "Saving…" : "Mark fulfilled"}
          </button>
          {status !== "approved" ? (
            <button
              type="button"
              className="mreq-btn mreq-btn--primary"
              disabled={Boolean(saving)}
              aria-label={`Approve the refill of ${name}`}
              onClick={() => decide("approved")}
            >
              <Ico as={Check} /> {saving === "approved" ? "Approving…" : "Approve"}
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}
