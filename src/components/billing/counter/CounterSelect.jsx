import { useId } from "react";
import Dropdown from "../../ui/Dropdown";

const titled = (option) => ({
  title: typeof option.label === "string" ? option.label : undefined,
  ...option,
  value: String(option.value),
});

export default function CounterSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder,
  className = "",
  ...props
}) {
  const current = String(value ?? "");
  const list = options.map(titled);
  const shown = list.find((option) => option.value === current)?.label ?? placeholder;
  return (
    <Dropdown
      {...props}
      className={`bc-dd ${className}`.trim()}
      value={current}
      options={list}
      placeholder={placeholder}
      ariaLabel={ariaLabel ? [ariaLabel, shown].filter(Boolean).join(": ") : undefined}
      onChange={(next) => {
        if (next !== current) onChange(next);
      }}
    />
  );
}

export function CounterSelectField({ label, className = "", children, ...props }) {
  const id = useId();
  return (
    <div className={`bc-field ${className}`.trim()}>
      <label className="bc-field__lbl" id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      <CounterSelect id={id} {...props} />
      {children}
    </div>
  );
}
