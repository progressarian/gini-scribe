import { useId } from "react";
import "./ToggleSwitch.css";

export default function ToggleSwitch({
  checked,
  onChange,
  label,
  ariaLabel,
  hint,
  disabled = false,
  className = "",
}) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-describedby={hint ? `${id}-hint` : undefined}
      disabled={disabled}
      className={`tgl${checked ? " is-on" : ""}${className ? ` ${className}` : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="tgl__track" aria-hidden="true">
        <span className="tgl__knob" />
      </span>
      <span className="tgl__label">{label}</span>
      {hint ? (
        <span id={`${id}-hint`} className="tgl__hint">
          {hint}
        </span>
      ) : null}
    </button>
  );
}
