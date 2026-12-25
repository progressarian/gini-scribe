import { cloneElement, useId } from "react";

export default function Field({ label, required = false, hint, error, className = "", children }) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div className={`bc-field ${className}`.trim()}>
      <label className="bc-field__lbl" id={`${id}-label`} htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {cloneElement(children, {
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
      })}
      {hint ? (
        <span className="bc-hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span className="bc-err" id={`${id}-error`} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
