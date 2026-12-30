import FormField from "../ui/FormField";
import Dropdown from "../ui/Dropdown";
import { APPOINTMENT_STATES, BOOKING_STATUSES, LAB_STATES, PLATFORMS } from "./audience";
import { doctorLabel } from "../../../shared/labOnly.js";
import DatePicker from "../DatePicker.jsx";

const choices = (map, none) => [
  ...(none ? [{ value: "", label: none }] : []),
  ...Object.entries(map).map(([value, label]) => ({ value, label })),
];

function DateField({ label, value, onChange }) {
  return (
    <FormField label={label}>
      <DatePicker
        className="jb-assign"
        value={value}
        onChange={onChange}
        ariaLabel={label}
        yearNav
      />
    </FormField>
  );
}

function Checks({ legend, options, value, onChange }) {
  const toggle = (item) =>
    onChange(value.includes(item) ? value.filter((v) => v !== item) : [...value, item]);
  return (
    <fieldset className="disc-checks">
      <legend>
        {legend}
        {value.length ? ` · ${value.length} chosen` : ""}
      </legend>
      <div className="fset__checks disc-checks__scroll">
        {options.map((o) => (
          <label key={o.value} className="fset__check">
            <input
              type="checkbox"
              checked={value.includes(o.value)}
              onChange={() => toggle(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function AudienceFilters({ value: a, options, onChange }) {
  const set = (key) => (next) => onChange({ [key]: next });
  const type = (key) => (e) => onChange({ [key]: e.target.value });
  const doctors = (options?.doctors ?? []).map((d) => ({
    value: d.id,
    label: doctorLabel(d.name),
  }));

  return (
    <div className="appn-filters">
      <p className="flow-muted">
        A patient must match every filter you set. Leave a filter empty to skip it.
      </p>

      <fieldset className="disc-section">
        <legend>Appointment</legend>
        <div className="bill-form">
          <FormField label="Appointment day" hint="Counted from the day the message is sent.">
            <Dropdown
              value={a.apptWhen}
              options={[
                { value: "", label: "Any or none" },
                { value: "today", label: "Today" },
                { value: "tomorrow", label: "Tomorrow" },
                { value: "range", label: "Between dates" },
              ]}
              onChange={set("apptWhen")}
            />
          </FormField>
          {a.apptWhen === "range" ? (
            <>
              <DateField label="Appointments from" value={a.apptFrom} onChange={set("apptFrom")} />
              <DateField label="Appointments to" value={a.apptTo} onChange={set("apptTo")} />
            </>
          ) : null}
          {a.apptWhen ? (
            <>
              <FormField label="Appointment status">
                <Dropdown
                  value={a.apptState}
                  options={choices(APPOINTMENT_STATES)}
                  onChange={set("apptState")}
                />
              </FormField>
              <FormField label="Doctor">
                <Dropdown
                  value={a.doctorId}
                  options={[{ value: "", label: "Any doctor" }, ...doctors]}
                  onChange={set("doctorId")}
                />
              </FormField>
              <FormField label="Visit type">
                <Dropdown
                  value={a.visitType}
                  options={[
                    { value: "", label: "Any type" },
                    ...(options?.visit_types ?? []).map((v) => ({ value: v, label: v })),
                  ]}
                  onChange={set("visitType")}
                />
              </FormField>
            </>
          ) : null}
        </div>
      </fieldset>

      <fieldset className="disc-section">
        <legend>Request made in the app</legend>
        <div className="bill-form">
          <FormField label="Request status">
            <Dropdown
              value={a.bookingStatus}
              options={choices(BOOKING_STATUSES, "Not used")}
              onChange={set("bookingStatus")}
            />
          </FormField>
          {a.bookingStatus ? (
            <>
              <FormField label="Service">
                <Dropdown
                  value={a.bookingService}
                  options={[{ value: "", label: "Any service" }, ...(options?.services ?? [])]}
                  onChange={set("bookingService")}
                />
              </FormField>
              <DateField
                label="Asked for from"
                value={a.bookingFrom}
                onChange={set("bookingFrom")}
              />
              <DateField label="Asked for to" value={a.bookingTo} onChange={set("bookingTo")} />
            </>
          ) : null}
        </div>
      </fieldset>

      <fieldset className="disc-section">
        <legend>Lab</legend>
        <div className="bill-form">
          <FormField label="Lab status">
            <Dropdown
              value={a.labState}
              options={choices(LAB_STATES, "Not used")}
              onChange={set("labState")}
            />
          </FormField>
          {a.labState ? (
            <>
              <DateField label="Lab date from" value={a.labFrom} onChange={set("labFrom")} />
              <DateField label="Lab date to" value={a.labTo} onChange={set("labTo")} />
            </>
          ) : null}
        </div>
      </fieldset>

      <fieldset className="disc-section">
        <legend>Patient</legend>
        <div className="bill-form">
          <FormField label="Age from">
            <input
              type="number"
              min="0"
              max="120"
              className="jb-assign"
              value={a.ageFrom}
              onChange={type("ageFrom")}
            />
          </FormField>
          <FormField label="Age to">
            <input
              type="number"
              min="0"
              max="120"
              className="jb-assign"
              value={a.ageTo}
              onChange={type("ageTo")}
            />
          </FormField>
          <FormField label="Gender">
            <Dropdown
              value={a.sex}
              options={choices({ Female: "Female", Male: "Male", Other: "Other" }, "Any")}
              onChange={set("sex")}
            />
          </FormField>
          <FormField label="City or area" hint="Looked for in the address.">
            <input className="jb-assign" maxLength={120} value={a.city} onChange={type("city")} />
          </FormField>
          <FormField label="No visit for (days)">
            <input
              type="number"
              min="1"
              max="3650"
              className="jb-assign"
              value={a.notSeenDays}
              onChange={type("notSeenDays")}
            />
          </FormField>
          <FormField label="Phone type">
            <Dropdown
              value={a.platform}
              options={choices(PLATFORMS, "Any phone")}
              onChange={set("platform")}
            />
          </FormField>
          <label className="fset__check">
            <input
              type="checkbox"
              checked={a.noUpcoming}
              onChange={(e) => onChange({ noUpcoming: e.target.checked })}
            />
            No upcoming appointment
          </label>
        </div>
        <div className="appn-lists">
          <Checks
            legend="Billing category"
            options={(options?.schemes ?? []).map((s) => ({ value: s.code, label: s.label }))}
            value={a.schemes}
            onChange={set("schemes")}
          />
          <Checks
            legend="Condition"
            options={options?.diagnoses ?? []}
            value={a.diagnoses}
            onChange={set("diagnoses")}
          />
        </div>
      </fieldset>
    </div>
  );
}
