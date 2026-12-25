import { useId, useState } from "react";
import { Check, Pill, Stethoscope, X } from "lucide-react";
import { initialOf } from "../chat/chatText";
import Ico from "../giniflow/Ico";
import RejectForm from "../medicineRequests/RejectForm";
import StatusTag from "../medicineRequests/StatusTag";
import TimeStamp from "../medicineRequests/TimeStamp";
import { DOSE_STATES, stateIn } from "../medicineRequests/requestStates";
import { patientName } from "../medicineRequests/requestText";
import "../../styles/giniflow-theme.css";
import "../medicineRequests/medicineRequests.css";

const DOCTOR_STARTED = { label: "Started by doctor", icon: Stethoscope, tone: "blue" };

function RequestTags({ request }) {
  return (
    <div className="mreq-card__tags">
      {request.initiated_by === "doctor" ? <StatusTag state={DOCTOR_STARTED} /> : null}
      <StatusTag state={stateIn(DOSE_STATES, request.status, "pending")} />
    </div>
  );
}

export default function DoseChangeRequestCard({ request, onDecide, compact = false }) {
  const [doctorNote, setDoctorNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const noteId = useId();
  const status = request.status || "pending";
  const pending = status === "pending";
  const name = patientName(request);

  const decide = async (decision) => {
    if (busy) return;
    setBusy(true);
    await onDecide({ ...decision, doctor_note: doctorNote.trim() || undefined });
    setBusy(false);
  };

  return (
    <article
      className="gf-tokens mreq-card"
      aria-label={`Dose change request${compact ? "" : ` of ${name}`}: ${request.medication_name || "Medicine"}`}
    >
      {compact ? null : (
        <header className="mreq-card__head">
          <span className="mreq-avatar" aria-hidden="true">
            {initialOf(request.patient_name)}
          </span>
          <div className="mreq-card__who">
            <h3>{name}</h3>
            <p>
              {[request.patient_file_no && `File ${request.patient_file_no}`, request.patient_phone]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <RequestTags request={request} />
        </header>
      )}

      <div className="mreq-med">
        <span className="mreq-med__icon">
          <Ico as={Pill} size={15} />
        </span>
        <p className="mreq-title">
          {request.medication_name || "Medicine"}
          <TimeStamp prefix="Requested" at={request.requested_at} />
        </p>
        {compact ? <RequestTags request={request} /> : null}
      </div>

      {request.patient_reason ? (
        <p className="mreq-note">
          <strong>Patient note</strong>
          {request.patient_reason}
        </p>
      ) : (
        <p className="mreq-hint">The patient did not add a note.</p>
      )}
      {!pending && request.doctor_note ? (
        <p className="mreq-note" data-tone="blue">
          <strong>Doctor note</strong>
          {request.doctor_note}
        </p>
      ) : null}
      {status === "rejected" && request.reject_reason ? (
        <p className="mreq-note" data-tone="red">
          <strong>Reason for rejecting</strong>
          {request.reject_reason}
        </p>
      ) : null}

      {pending ? (
        <div className="mreq-form">
          <label htmlFor={noteId}>Note for the patient (optional)</label>
          <input
            id={noteId}
            value={doctorNote}
            aria-describedby={`${noteId}-hint`}
            onChange={(e) => setDoctorNote(e.target.value)}
            placeholder="For example: we will change the dose at your next visit"
          />
          <p className="mreq-hint" id={`${noteId}-hint`}>
            Approving only accepts the request. Change the actual dose on the patient's visit page.
          </p>
          {rejecting ? (
            <RejectForm
              placeholder="For example: not safe right now, see the doctor first"
              busy={busy}
              onCancel={() => setRejecting(false)}
              onConfirm={(reason) =>
                decide({ status: "rejected", reject_reason: reason || undefined })
              }
            />
          ) : (
            <div className="mreq-actions">
              <button
                type="button"
                className="mreq-btn mreq-btn--danger"
                disabled={busy}
                onClick={() => setRejecting(true)}
              >
                <Ico as={X} /> Reject
              </button>
              <button
                type="button"
                className="mreq-btn mreq-btn--primary"
                disabled={busy}
                onClick={() => decide({ status: "approved" })}
              >
                <Ico as={Check} /> {busy ? "Approving…" : "Approve"}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </article>
  );
}
