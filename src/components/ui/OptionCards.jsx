import { useId } from "react";
import "./OptionCards.css";

export default function OptionCards({
  legend,
  hint = null,
  meta = null,
  options,
  value,
  onSelect,
  disabled = false,
  compact = false,
}) {
  const uid = useId();
  return (
    <fieldset className={`optc${compact ? " optc--compact" : ""}`} disabled={disabled}>
      <legend className="optc__legend">{legend}</legend>
      {(hint || meta) && (
        <div className="optc__top">
          {hint && <p className="optc__hint">{hint}</p>}
          {meta && <span className="optc__meta">{meta}</span>}
        </div>
      )}
      <div className="optc__options">
        {options.map((o) => {
          const inputId = `${uid}-${o.value}`;
          const descId = o.description ? `${inputId}-desc` : undefined;
          return (
            <div
              key={o.value}
              className={`optc__option${value === o.value ? " is-selected" : ""}${
                o.disabled ? " is-disabled" : ""
              }`}
            >
              <input
                type="radio"
                id={inputId}
                name={`${uid}-choice`}
                value={o.value}
                checked={value === o.value}
                disabled={o.disabled}
                aria-describedby={descId}
                onChange={() => onSelect(o.value)}
              />
              <span className="optc__body">
                <label className="optc__title" htmlFor={inputId}>
                  {o.icon && <o.icon size={14} aria-hidden="true" className="optc__icon" />}
                  {o.label}
                </label>
                {o.description && (
                  <span className="optc__desc" id={descId}>
                    {o.description}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
