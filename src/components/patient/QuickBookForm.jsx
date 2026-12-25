import { useEffect, useState } from "react";
import { CalendarPlus, X } from "lucide-react";
import Ico from "../giniflow/Ico";
import FormField from "../ui/FormField.jsx";
import LabSection from "../giniflow/lab/LabSection";
import { MOBILE_HINT, PHONE_DIGITS, isValidMobile, toEntryDigits } from "../../../shared/phone.js";
import {
  isClinicalDoctor,
  slotOptionLabel,
  slotOptions,
  useDayAvailability,
  useSlotCatalog,
} from "../../lib/slotAvailability.js";
import useAuthStore from "../../stores/authStore.js";
import useVisitStore from "../../stores/visitStore.js";
import { toast } from "../../stores/uiStore.js";
import api from "../../services/api.js";
import "./PatientListFilters.css";
import "./QuickBookForm.css";
import { doctorLabel } from "../../../shared/labOnly.js";

const VISIT_TYPES = ["OPD", "Follow-up", "Lab"];
const NO_PATIENT = { name: "", file_no: "", phone: "" };

const today = () => new Date().toISOString().split("T")[0];

function bookingErrors(patient, form) {
  const phone = patient.phone.trim();
  const errors = {
    name: !patient.name.trim() && "Enter the patient's name.",
    phone: Boolean(phone) && !isValidMobile(phone) && MOBILE_HINT,
    dt: (!form.dt && "Choose a date.") || (form.dt < today() && "Date cannot be in the past."),
    doc: !form.doc && "Choose a doctor.",
  };
  return Object.values(errors).some(Boolean) ? errors : null;
}

export default function QuickBookForm({ onClose }) {
  const { doctorsList } = useAuthStore();
  const { quickBookPatient, setQuickBookPatient, bookForm, setBookForm } = useVisitStore();
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const slotCatalog = useSlotCatalog();
  const slots = useDayAvailability(bookForm.doc, bookForm.dt, {
    fileNo: quickBookPatient.file_no?.trim() || null,
    visitType: bookForm.ty,
  });

  useEffect(() => {
    if (!slots || !bookForm.tm) return;
    const chosen = slots.find((slot) => slot.slot_label === bookForm.tm);
    if (chosen && !chosen.available) setBookForm({ ...bookForm, tm: "" });
  }, [slots]);

  const setPatient = (key, value) => {
    setQuickBookPatient({ ...quickBookPatient, [key]: value });
    setErrors((current) => ({ ...current, [key]: false }));
  };
  const setBooking = (key, value) => {
    setBookForm({ ...bookForm, [key]: value });
    setErrors((current) => ({ ...current, [key]: false }));
  };

  const book = async (e) => {
    e.preventDefault();
    const problems = bookingErrors(quickBookPatient, bookForm);
    setErrors(problems ?? {});
    if (problems) return;
    setSaving(true);
    try {
      await api.post("/api/appointments", {
        patient_name: quickBookPatient.name,
        file_no: quickBookPatient.file_no,
        phone: quickBookPatient.phone,
        doctor_name: bookForm.doc,
        appointment_date: bookForm.dt,
        time_slot: bookForm.tm || null,
        visit_type: bookForm.ty || "OPD",
      });
      toast("Appointment booked", "success");
      setQuickBookPatient(NO_PATIENT);
      onClose();
    } catch (err) {
      setErrors({ msg: err.response?.data?.error || "Failed to book appointment" });
      setSaving(false);
    }
  };

  return (
    <LabSection
      icon={CalendarPlus}
      tone="entry"
      title="Book Appointment"
      action={
        <button type="button" className="lab-stage__action" onClick={onClose}>
          <Ico as={X} size={13} /> Close
        </button>
      }
    >
      <form className="qbook" onSubmit={book} noValidate>
        <div className="qbook__grid">
          <FormField className="qbook__field" label="Patient name" required error={errors.name}>
            <input
              className="plf__input"
              value={quickBookPatient.name}
              onChange={(e) => setPatient("name", e.target.value)}
              placeholder="Patient name *"
            />
          </FormField>
          <FormField className="qbook__field" label="File No">
            <input
              className="plf__input"
              value={quickBookPatient.file_no}
              onChange={(e) => setPatient("file_no", e.target.value)}
              placeholder="File No"
            />
          </FormField>
          <FormField className="qbook__field" label="Phone" error={errors.phone}>
            <input
              className="plf__input"
              value={quickBookPatient.phone}
              onChange={(e) => setPatient("phone", toEntryDigits(e.target.value))}
              inputMode="numeric"
              autoComplete="tel"
              maxLength={PHONE_DIGITS}
              placeholder="Phone (10-digit)"
              title={MOBILE_HINT}
            />
          </FormField>
          <FormField className="qbook__field" label="Date" required error={errors.dt}>
            <input
              type="date"
              className="plf__input"
              value={bookForm.dt}
              min={today()}
              onChange={(e) => setBooking("dt", e.target.value)}
            />
          </FormField>
          <FormField className="qbook__field" label="Doctor" required error={errors.doc}>
            <select
              className="plf__input"
              value={bookForm.doc}
              onChange={(e) => setBooking("doc", e.target.value)}
            >
              <option value="" disabled>
                Select Doctor *
              </option>
              {doctorsList.filter(isClinicalDoctor).map((d) => (
                <option key={d.id} value={d.short_name || d.name}>
                  {doctorLabel(d.name)}
                </option>
              ))}
            </select>
          </FormField>
          <FormField className="qbook__field" label="Time slot">
            <select
              className="plf__input"
              value={bookForm.tm}
              onChange={(e) => setBooking("tm", e.target.value)}
              disabled={!bookForm.doc}
            >
              <option value="">{bookForm.doc ? "Time slot" : "Pick doctor first"}</option>
              {slotOptions(slots, slotCatalog).map((slot) => (
                <option key={slot.slot_label} value={slot.slot_label} disabled={!slot.available}>
                  {slotOptionLabel(slot)}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        {errors.msg && (
          <p className="qbook__error" role="alert">
            {errors.msg}
          </p>
        )}
        <div className="qbook__foot">
          <div className="qbook__types" role="group" aria-label="Visit type">
            {VISIT_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className="st-btn st-btn-g"
                aria-pressed={bookForm.ty === type}
                onClick={() => setBooking("ty", type)}
              >
                {type}
              </button>
            ))}
          </div>
          <button type="submit" className="st-btn st-btn-tl" disabled={saving}>
            {saving ? "Booking…" : "Book"}
          </button>
        </div>
      </form>
    </LabSection>
  );
}
