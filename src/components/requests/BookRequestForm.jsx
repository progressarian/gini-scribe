import { useId } from "react";
import { ServicePrice } from "./RequestPrice";
import Dropdown from "../ui/Dropdown";
import OptionCards from "../ui/OptionCards";
import {
  ARRIVAL_TIME_RANGES,
  slotOptions,
  slotReason,
  useDayAvailability,
  useSlotCatalog,
} from "../../lib/slotAvailability.js";
import { capacityNote } from "../../../shared/slotCapacity.js";
import "./BookRequestForm.css";

const NOTE_MAX = 300;

const slotBadge = (s) => {
  if (!s.available) return { badge: slotReason(s), badgeTone: "high" };
  const note = capacityNote(s);
  return note ? { badge: note, badgeTone: note.includes("full") ? "mid" : "low" } : {};
};

export default function BookRequestForm({
  request,
  booking,
  onChange,
  doctors,
  visitTypes,
  longDate,
  error,
  lab = false,
}) {
  const uid = useId();
  const doctorId = `${uid}-doctor`;
  const slotId = `${uid}-slot`;
  const noteId = `${uid}-note`;
  const catalog = useSlotCatalog();
  const slots = useDayAvailability(lab ? "" : booking.doctor_name, request.requested_date, {
    fileNo: request.file_no,
    visitType: booking.visit_type,
  });
  const set = (patch) => onChange((b) => ({ ...b, ...patch }));

  const doctorOptions = [
    { value: "", label: `No doctor — book as "${request.service_name}"` },
    ...doctors.map((d) => ({ value: d, label: d })),
  ];
  const slotChoices = slotOptions(slots, catalog.length ? catalog : ARRIVAL_TIME_RANGES);
  const slotList = [
    { value: "", label: "No slot yet — settle it on the call" },
    ...slotChoices.map((s) => ({
      value: s.slot_label,
      label: s.slot_label,
      disabled: !s.available,
      ...slotBadge(s),
    })),
  ];
  const slotKnown = slotList.some((o) => o.value === booking.time_slot);

  return (
    <div className="brf">
      <section className="brf-patient" aria-label="Request">
        <div className="brf-patient__who">
          <strong>{request.patient_name || "—"}</strong>
          <span>
            {request.file_no || "No file no"}
            {request.phone ? ` · ${request.phone}` : ""}
          </span>
        </div>
        <dl className="brf-patient__what">
          <div>
            <dt>Service</dt>
            <dd>
              {request.service_name}
              {request.option_name ? (
                <small className="dcr-sub">{request.option_name}</small>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Price offered</dt>
            <dd>
              <ServicePrice request={request} />
            </dd>
          </div>
          <div>
            <dt>Date asked for</dt>
            <dd>
              {longDate(request.requested_date)}
              {request.plan === "package" && request.end_date ? (
                <small className="dcr-sub">to {longDate(request.end_date)}</small>
              ) : null}
            </dd>
          </div>
        </dl>
      </section>

      <p className="brf-hint">
        {lab
          ? "The patient sees it as accepted in the app. It is not booked on /ghm."
          : "Books it on /ghm for the day the patient asked for. Fill in what you know; the rest can be settled when you call."}
      </p>

      {!lab && (
        <>
          <div className="brf-grid">
            <div className="brf-field">
              <label htmlFor={doctorId} id={`${doctorId}-label`}>
                Doctor <span className="brf-optional">optional</span>
              </label>
              <Dropdown
                id={doctorId}
                className="brf-dd"
                value={booking.doctor_name}
                options={doctorOptions}
                onChange={(doctor_name) => set({ doctor_name, time_slot: "" })}
              />
            </div>

            <div className="brf-field">
              <label htmlFor={slotId} id={`${slotId}-label`}>
                Time slot <span className="brf-optional">optional</span>
              </label>
              <Dropdown
                id={slotId}
                className="brf-dd"
                value={slotKnown ? booking.time_slot : ""}
                options={slotList}
                onChange={(time_slot) => set({ time_slot })}
              />
              <small className="brf-help">
                {booking.doctor_name
                  ? slots
                    ? `${booking.doctor_name}'s day on ${longDate(request.requested_date)}`
                    : "Availability not found for this doctor — all slots shown"
                  : "Pick a doctor to see who has room that day"}
              </small>
            </div>
          </div>

          <OptionCards
            compact
            legend="Visit type"
            options={visitTypes.map((v) => ({ value: v, label: v }))}
            value={booking.visit_type}
            onSelect={(visit_type) => set({ visit_type })}
          />
        </>
      )}

      <div className="brf-field">
        <label htmlFor={noteId}>
          {lab ? "Note for the patient" : "Note for /ghm"}{" "}
          <span className="brf-optional">optional</span>
        </label>
        <textarea
          id={noteId}
          className="brf-note"
          rows={2}
          maxLength={NOTE_MAX}
          value={booking.note}
          onChange={(e) => set({ note: e.target.value })}
          placeholder={
            lab ? "e.g. Come fasting. Bring your old reports." : "e.g. Bring old reports"
          }
        />
        <small className="brf-help brf-count">
          {booking.note.length}/{NOTE_MAX}
        </small>
      </div>

      {error && (
        <div className="brf-error" role="alert">
          <p>{error.message}</p>
          {error.code === "duplicate_booking" && (
            <label className="brf-check">
              <input
                type="checkbox"
                checked={booking.allow_duplicate}
                onChange={(e) => set({ allow_duplicate: e.target.checked })}
              />
              Book even if already booked that day
            </label>
          )}
        </div>
      )}
    </div>
  );
}
