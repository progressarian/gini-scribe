import { fmtDate } from "../../utils/helpers";
import { useDoctorChoices } from "../../queries/hooks/usePastedVisit";
import { todayInIndia } from "../billing/RequestFilters";
import CounterDateInput from "../billing/counter/CounterDateInput";
import CounterSelect from "../billing/counter/CounterSelect";
import { initialsOf } from "../billing/counter/PatientHeader";
import TimePicker from "../ui/TimePicker";
import Field from "./Field";
import PatientField, { patientLine } from "./PatientField";
import { VISIT_TYPES, isOtherPerson } from "./visitForm";
import { doctorLabel } from "../../../shared/labOnly.js";

const PRESCRIBERS = ["consultant", "mo", "rx_mo"];

const doctorOptions = (doctors, chosenId) =>
  doctors
    .filter((d) => PRESCRIBERS.includes(String(d.role).toLowerCase()) || d.id === chosenId)
    .map((d) => ({ value: d.id, label: doctorLabel(d.name) }));

export default function VisitHeader({ form, set, result, context, problems, onClose }) {
  const doctors = useDoctorChoices();
  const { header } = result;
  const { existing, newer_date: newerDate } = context ?? {};
  const shown = form.patient ?? header;
  const doctorHint = doctors.isError
    ? "The doctors could not be loaded. Refresh the page."
    : header.doctor_name && !result.doctor_id
      ? `On the prescription: ${header.doctor_name}`
      : undefined;

  return (
    <section className="bc-card bc-head" aria-label="Appointment">
      <div className="bc-head__top">
        <span className="bc-avatar bc-avatar--lg" aria-hidden="true">
          {initialsOf(shown.name)}
        </span>
        <div className="bc-head__who">
          <h2 className="bc-head__name">{shown.name || "Patient not found"}</h2>
          <div className="bc-head__meta">{patientLine(shown)}</div>
        </div>
        <span className={`bc-head__state${form.patient ? "" : " pv-state--todo"}`}>
          {form.patient ? "Patient selected" : "Select the patient"}
        </span>
        <button type="button" className="st-btn st-btn-g bc-head__close" onClick={onClose}>
          ✕ Close
        </button>
      </div>
      <div className="pv-fields">
        <PatientField
          patient={form.patient}
          header={header}
          mismatch={result.mismatch}
          onChange={(patient) => set({ patient })}
          problem={problems.patient}
        />
        <Field label="Doctor" required error={problems.doctor_id} hint={doctorHint}>
          <CounterSelect
            value={form.doctor_id}
            onChange={(id) => set({ doctor_id: Number(id) })}
            placeholder={doctors.isPending ? "Loading doctors…" : "Choose a doctor"}
            options={doctorOptions(doctors.data ?? [], form.doctor_id)}
          />
        </Field>
        <Field label="Visit date" required error={problems.visit_date}>
          <CounterDateInput
            value={form.visit_date}
            onChange={(visit_date) => set({ visit_date })}
            maxDate={todayInIndia()}
          />
        </Field>
        <div className="bc-field">
          <span className="bc-field__lbl">Time</span>
          <TimePicker
            value={form.time}
            onChange={(time) => set({ time })}
            ariaLabel="Visit time"
            placeholder="Not known"
          />
        </div>
        <Field label="Visit type">
          <CounterSelect
            value={form.visit_type}
            onChange={(visit_type) => set({ visit_type })}
            options={VISIT_TYPES.map((type) => ({ value: type, label: type }))}
          />
        </Field>
      </div>
      {isOtherPerson(form.patient, header) ? (
        <p className="bc-err" role="alert">
          The prescription says {patientLine({ ...header, file_no: header.name })}
          {header.file_no ? ` (${header.file_no})` : ""}, but {form.patient.name} is selected. Make
          sure this is the same person.
        </p>
      ) : null}
      {existing ? (
        <p
          className={existing.written_in_scribe ? "bc-err" : "pv-check pv-existing"}
          role={existing.written_in_scribe ? "alert" : "status"}
        >
          {form.patient.name} already has a visit on {fmtDate(form.visit_date)}
          {existing.doctor_name ? ` with ${doctorLabel(existing.doctor_name)}` : ""}.{" "}
          {existing.written_in_scribe
            ? "The doctor wrote that prescription in Scribe, so it can't be updated from here."
            : "Saving will update that visit. Check the patient and date first."}
        </p>
      ) : null}
      {newerDate ? (
        <p className="bc-hint pv-newer" role="status">
          This patient has newer records ({fmtDate(newerDate)}). The medicines will be kept in this
          visit's history and won't change the current medicine list.
        </p>
      ) : null}
    </section>
  );
}
