import { ageSex } from "../../components/giniflow/lab/labDisplay";
import { ExternalLink, Phone } from "lucide-react";
import {
  ACTIVE_STATUSES,
  AVAILABILITY_LABEL,
  FOLLOWUP_CALL_STATUSES,
  FOLLOWUP_STATUS_LABEL,
  UNREACHABLE_AFTER,
} from "../../../shared/careFollowups.js";
import Dropdown from "../../components/ui/Dropdown.jsx";
import { callHref, dayText, phoneText } from "./followupText";
import { doctorLabel } from "../../../shared/labOnly.js";

export function PhoneLink({ phone, title, tag }) {
  if (!phone)
    return (
      <span className="cfu-phone cfu-phone--none">
        <Phone size={12} aria-hidden="true" /> No phone number
      </span>
    );
  return (
    <a className="cfu-phone" href={callHref(phone)} title={title}>
      <Phone size={12} aria-hidden="true" /> {phoneText(phone)}
      {tag ? <em>{tag}</em> : null}
    </a>
  );
}

export function PatientCell({ name, phone, fileNo, age, sex, extra }) {
  return (
    <>
      <strong className="cfu-name">{name}</strong>
      <div className="dreq__muted">
        {[fileNo || "No file no", ageSex({ age, sex }), extra].filter(Boolean).join(" · ")}
      </div>
      <PhoneLink phone={phone} title={`Call ${name}`} />
    </>
  );
}

export function StatusBadge({ status }) {
  return (
    <span className={`bill-status cfu-status--${status}`}>{FOLLOWUP_STATUS_LABEL[status]}</span>
  );
}

export function AvailabilityBadge({ value }) {
  return <span className={`bill-status cfu-avail--${value}`}>{AVAILABILITY_LABEL[value]}</span>;
}

export function StatusCell({ item }) {
  return (
    <>
      <StatusBadge status={item.status} />
      {item.booked ? (
        <div className="dreq__muted">
          {doctorLabel(item.booked.doctor)} · {dayText(item.booked.day)}
          {item.booked.slot ? ` ${item.booked.slot}` : ""}
        </div>
      ) : null}
      {item.outcomeReason ? <div className="dreq__muted">{item.outcomeReason}</div> : null}
    </>
  );
}

export function TargetCell({ item }) {
  const { desk } = item;
  return (
    <>
      <div className="cfu-what">{item.target}</div>
      <AvailabilityBadge value={item.availability} />
      {item.detail ? <p className="cfu-note">“{item.detail}”</p> : null}
      {desk ? (
        <div className="cfu-desk">
          <ExternalLink size={12} aria-hidden="true" />
          <span>
            Referrals desk · {desk.statusLabel}
            {desk.letterSentAt ? " · letter sent" : desk.hasLetter ? " · letter ready" : ""}
          </span>
        </div>
      ) : null}
    </>
  );
}

export function CallStatusCell({ item, onLog, busy }) {
  const active = ACTIVE_STATUSES.includes(item.status);
  const unreachable =
    active && item.attempts >= UNREACHABLE_AFTER && item.lastCall?.status !== "called";
  return (
    <div className="cfu-call">
      <Dropdown
        value={item.lastCall?.status || "pending"}
        options={FOLLOWUP_CALL_STATUSES}
        onChange={(value) => value !== "pending" && onLog(item, value)}
        variant="color"
        disabled={!active || busy}
        title={active ? undefined : "Closed — reopen it to log a call"}
        ariaLabel={`Call status for ${item.patient.name}`}
      />
      {item.attempts > 0 && (
        <span className="cfu-calls">
          {item.attempts} {item.attempts === 1 ? "call" : "calls"}
          {item.lastCall?.at ? ` · last ${dayText(item.lastCall.at)}` : ""}
        </span>
      )}
      {unreachable && <span className="cfu-overdue">{item.attempts} tries — no answer</span>}
    </div>
  );
}
