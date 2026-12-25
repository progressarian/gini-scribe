import { useId } from "react";
import { Info, Ticket } from "lucide-react";
import "./tokenQueue.css";
import { doctorLabel } from "../../../shared/labOnly.js";

export default function CheckInTokenField({ value, onChange, error, doctorName, disabled }) {
  const inputId = useId();
  const tipId = useId();
  const errorId = useId();
  return (
    <div className="ci-token">
      <span className="ci-token__icon">
        <Ticket size={18} aria-hidden="true" />
      </span>
      <label className="ci-token__label" htmlFor={inputId}>
        Token number
      </label>
      <button
        type="button"
        className="ci-token__info"
        aria-label="About the token number"
        aria-describedby={tipId}
        onClick={(e) => e.currentTarget.focus()}
      >
        <Info size={15} aria-hidden="true" />
      </button>
      <span id={tipId} className="ci-token__tip" role="tooltip">
        <strong>{doctorLabel(doctorName)}’s token queue</strong>
        <span>Enter 0 for an emergency — the patient goes to the top.</span>
        <span>The lowest token sees the Chief Endocrinologist first.</span>
        <span>The same token goes by arrival. Patients without a token follow.</span>
        <span>Optional. It is saved when you check the patient in.</span>
        <span>You can change it later on the Chief tokens tab.</span>
      </span>
      <span className="tq-token__note">0 = emergency</span>
      <input
        id={inputId}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        className="tq-token__input ci-token__input"
        placeholder="e.g. 12"
        value={value}
        disabled={disabled}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : tipId}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && (
        <span id={errorId} className="ci-token__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
