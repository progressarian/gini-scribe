import { cloneElement, useId } from "react";
import InfoTip from "./InfoTip";
import "./FormField.css";

export default function FormField({
  label,
  hint,
  info,
  error,
  required = false,
  className = "",
  children,
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const infoId = info ? `${id}-info` : undefined;
  const describedBy = [hintId, infoId, errorId].filter(Boolean).join(" ") || undefined;
  const caption = (
    <label htmlFor={id} id={`${id}-label`}>
      {label}
      {required ? (
        <span className="form-field__required" aria-hidden="true">
          {" "}
          *
        </span>
      ) : null}
    </label>
  );
  return (
    <div className={`fset__field ${className}`.trim()}>
      {info ? (
        <div className="form-field__caption">
          {caption}
          <InfoTip label="this field">{info}</InfoTip>
          <span id={infoId} hidden>
            {info}
          </span>
        </div>
      ) : (
        caption
      )}
      {cloneElement(children, {
        id,
        required,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy,
      })}
      {hint ? (
        <small id={hintId} className="flow-muted">
          {hint}
        </small>
      ) : null}
      {error ? (
        <small id={errorId} className="form-field__error" role="alert">
          {error}
        </small>
      ) : null}
    </div>
  );
}
