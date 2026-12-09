import { useId } from "react";

export const DATE_FIELD_STYLE = {
  height: 36,
  padding: "0 32px 0 34px",
  borderRadius: 8,
  border: "1px solid var(--ui-field)",
  fontSize: 13,
  color: "var(--ui-ink)",
};

export function Choice({ label, value, onChange, options, anyLabel }) {
  const id = useId();
  return (
    <div className="fset__field brep-field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="jb-assign"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{anyLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function DateField({ label, value, onChange }) {
  const id = useId();
  return (
    <div className="fset__field brep-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="date"
        className="jb-assign"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
