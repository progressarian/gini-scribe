import { useId } from "react";
import DatePicker from "../DatePicker";
import Dropdown from "../ui/Dropdown";

export const DATE_FIELD_STYLE = {
  height: 36,
  padding: "0 32px 0 34px",
  borderRadius: 8,
  border: "1px solid var(--ui-field)",
  fontSize: 13,
  color: "var(--ui-ink)",
};

export function Choice({ label, value, onChange, options, anyLabel, listClassName }) {
  const id = useId();
  const listed = options.map((option) => ({ ...option, value: String(option.value) }));
  const choices = anyLabel == null ? listed : [{ value: "", label: anyLabel }, ...listed];
  return (
    <div className="fset__field brep-field">
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      <Dropdown
        id={id}
        value={String(value ?? "")}
        options={choices}
        onChange={onChange}
        listClassName={listClassName}
      />
    </div>
  );
}

export function DateField({ label, value, onChange, minDate, maxDate, clearable = true }) {
  const id = useId();
  return (
    <div className="fset__field brep-field">
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      <DatePicker
        id={id}
        value={value}
        onChange={onChange}
        minDate={minDate}
        maxDate={maxDate}
        clearable={clearable}
        placeholder="Choose a date"
        style={DATE_FIELD_STYLE}
      />
    </div>
  );
}
