import { useId } from "react";
import { ServicePrice } from "./RequestPrice";
import Dropdown from "../ui/Dropdown";
import OptionCards from "../ui/OptionCards";
import LoadDatePicker from "../giniflow/LoadDatePicker.jsx";
import {
  ARRIVAL_TIME_RANGES,
  patientSlotOption,
  slotOptions,
  useDayAvailability,
  useSlotCatalog,
} from "../../lib/slotAvailability.js";
import { bookingMonthQuery } from "../../queries/hooks/useBookingMonth.js";
import "./BookRequestForm.css";
import TextArea from "../ui/TextArea.jsx";
import { doctorLabel } from "../../../shared/labOnly.js";

const NOTE_MAX = 300;

export default function BookRequestForm({
  request,
  booking,
  onChange,
  doctors,
  visitTypes,
  longDate,
  today,
  lastDate,
  hint,
  error,
  lab = false,
}) {
  const uid = useId();
  const doctorId = `${uid}-doctor`;
  const slotId = `${uid}-slot`;
  const noteId = `${uid}-note`;
  const catalog = useSlotCatalog();
  const slots = useDayAvailability(lab ? "" : booking.doctor_name, booking.date, {
    fileNo: request.file_no,
    visitType: booking.visit_type,
  });
  const set = (patch) => onChange((b) => ({ ...b, ...patch }));

  const doctorOptions = [
    {
      value: "",
      label:
        request.category === "doctor"
          ? "Choose a doctor"
          : `No doctor — book as "${request.service_name}"`,
    },
    ...doctors.map((d) => ({ value: d, label: doctorLabel(d) })),
  ];
  const slotChoices = slotOptions(slots, catalog.length ? catalog : ARRIVAL_TIME_RANGES);
  const slotList = [
    { value: "", label: "— No time given" },
    ...slotChoices.map((s) => patientSlotOption(s, "")),
  ];
  const needsDoctor = request.category === "doctor";
  const optional = needsDoctor ? null : <span className="brf-optional">optional</span>;
  const loadQuery = (range) =>
    bookingMonthQuery({
      ...range,
      doctor: booking.doctor_name,
      fileNo: request.file_no,
      patientId: request.patient_id,
      visitType: booking.visit_type,
    });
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
          : "The patient gets this doctor, date and time in the app. It is booked on /ghm only when they accept. The slot is not held while you wait."}
      </p>

      {!lab && (
        <>
          <div className="brf-grid">
            <div className="brf-field brf-field--wide">
              <label htmlFor={doctorId} id={`${doctorId}-label`}>
                Doctor {optional}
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
              <span className="brf-label">Date</span>
              <div className="brf-date">
                <LoadDatePicker
                  value={booking.date}
                  label="Booking date"
                  noun="booking"
                  announce={false}
                  clearable={false}
                  minDate={today}
                  maxDate={lastDate}
                  caption="Booked / total places per day"
                  heading={doctorLabel(booking.doctor_name) || "Clinic follow-ups booked"}
                  loadQuery={loadQuery}
                  onChange={(date) => set({ date, time_slot: "" })}
                />
              </div>
              <small className="brf-help">
                {booking.date && booking.date !== request.requested_date
                  ? `Patient asked for ${longDate(request.requested_date)}`
                  : "Open the calendar to see how full each day is"}
              </small>
            </div>

            <div className="brf-field">
              <label htmlFor={slotId} id={`${slotId}-label`}>
                Time slot {optional}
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
                    ? "Booked / total for this patient's type"
                    : "Availability not found for this doctor, so all slots are shown"
                  : "Pick a doctor to see who has room"}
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

      {hint && (
        <p className="brf-summary" role="status">
          {hint}
        </p>
      )}

      <div className="brf-field">
        <label htmlFor={noteId}>
          {lab ? "Note for the patient" : "Note for /ghm"}{" "}
          <span className="brf-optional">optional</span>
        </label>
        <TextArea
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
