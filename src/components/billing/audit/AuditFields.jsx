import DatePicker from "../../DatePicker";
import Dropdown from "../../ui/Dropdown";
import TimePicker from "../../ui/TimePicker";
import { DATE_FIELD_STYLE } from "../ReportFields";

export function SelectField({ label, value, onChange, options, anyLabel, multiple }) {
  const choices = anyLabel === undefined ? options : [{ value: "", label: anyLabel }, ...options];
  return (
    <div className="fset__field brep-field audit-select">
      <span aria-hidden="true">{label}</span>
      <Dropdown
        value={value}
        options={choices}
        onChange={onChange}
        ariaLabel={label}
        multiple={multiple}
      />
    </div>
  );
}

export function DateChoice({ label, value, onChange, minDate, maxDate }) {
  return (
    <div className="fset__field brep-field audit-select">
      <span aria-hidden="true">{label}</span>
      <DatePicker
        value={value}
        onChange={onChange}
        minDate={minDate}
        maxDate={maxDate}
        clearable={false}
        placeholder="Choose a date"
        ariaLabel={label}
        style={DATE_FIELD_STYLE}
      />
    </div>
  );
}

export function TimeChoice({ label, value, onChange }) {
  return (
    <div className="fset__field brep-field audit-select">
      <span aria-hidden="true">{label}</span>
      <TimePicker value={value} onChange={onChange} ariaLabel={label} tone="brand" />
    </div>
  );
}
