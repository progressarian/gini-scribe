import { useState } from "react";
import { Building2, Check, House, MapPin, X } from "lucide-react";
import { initialOf } from "../chat/chatText";
import Ico from "../giniflow/Ico";
import LabRequestBill from "../requests/LabRequestBill";
import { addressOf } from "../requests/labAppRequestShared";
import LabRequestDecision from "./LabRequestDecision";
import { stateOf } from "./labRequestStates";

const dateText = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : "";

export default function LabRequestCard({ request, decidesHome, onDecide, onApproveHome }) {
  const [decision, setDecision] = useState(null);
  const home = request.collection_type === "home";
  const quoted = request.pricing === "quoted";
  const blocked = home && !decidesHome;
  const name = request.patient_name || `Patient #${request.patient_id}`;
  const state = stateOf(request.status);
  return (
    <article className="labreq-card" aria-label={`Lab request of ${name}`}>
      <header className="labreq-card__head">
        <span className="labreq-avatar" aria-hidden="true">
          {initialOf(name)}
        </span>
        <div className="labreq-card__who">
          <h3>{name}</h3>
          <p>
            {[request.patient_file_no, `Requested ${dateText(request.created_at)}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="labreq-card__tags">
          {state ? (
            <span className="labreq-tag" data-state={state.key}>
              <Ico as={state.icon} size={12} /> {state.label}
            </span>
          ) : null}
          <span className="labreq-tag" data-state={home ? "home" : "hospital"}>
            <Ico as={home ? House : Building2} size={12} />
            {home ? "Home collection" : "At hospital"}
          </span>
        </div>
      </header>

      <LabRequestBill
        req={request}
        tag={quoted ? "Shown to patient in app" : "Estimate · today's rates"}
        quoted={quoted}
      >
        {request.preferred_collection_date ? (
          <p className="lrb__visit">
            Preferred collection: {dateText(request.preferred_collection_date)}
          </p>
        ) : null}
      </LabRequestBill>

      {home ? (
        <p className="labreq-address">
          <Ico as={MapPin} size={14} />
          <span>
            <strong>Collection address</strong>
            {addressOf(request) || "No address given"}
          </span>
        </p>
      ) : null}

      {request.status !== "pending" && request.review_note ? (
        <p className="labreq-note" data-state={request.status}>
          <strong>{request.reviewed_by || "Doctor"}:</strong> {request.review_note}
        </p>
      ) : null}

      {request.status !== "pending" ? null : decision ? (
        <LabRequestDecision
          key={decision}
          decision={decision}
          onCancel={() => setDecision(null)}
          onConfirm={(status, note) => onDecide(request, status, note)}
        />
      ) : (
        <>
          {blocked ? (
            <p className="labreq-blocked">The lab admin or reception approves home collections.</p>
          ) : null}
          <div className="labreq-actions">
            <button
              type="button"
              className="station-bar-btn labreq-reject"
              onClick={() => setDecision("rejected")}
            >
              <Ico as={X} /> Reject
            </button>
            <button
              type="button"
              className="station-bar-btn station-bar-btn--primary"
              disabled={blocked}
              onClick={() => (home ? onApproveHome(request) : setDecision("approved"))}
            >
              <Ico as={Check} /> Approve
            </button>
          </div>
        </>
      )}
    </article>
  );
}
