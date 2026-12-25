import { useId } from "react";
import Ico from "../giniflow/Ico";
import TimeStamp from "../medicineRequests/TimeStamp";
import Dropdown from "../ui/Dropdown";
import { MARKS, REASONS } from "./collectionStates";

export default function MedicineRow({ medicine, mark, disabled, reasonMissing, onMark }) {
  const group = useId();
  const name = medicine.pharmacy_match || medicine.name;
  const dose = [medicine.dose, medicine.frequency, medicine.timing].filter(Boolean).join(" · ");
  const needsReason = Boolean(mark.status) && mark.status !== "given";
  return (
    <li className="mcol-med">
      <div className="mcol-med__what">
        <strong>{name}</strong>
        {medicine.composition ? <small>{medicine.composition}</small> : null}
        {dose ? <span>{dose}</span> : null}
        {medicine.marked_at ? (
          <TimeStamp
            prefix={`Saved${medicine.marked_by ? ` by ${medicine.marked_by}` : ""} ·`}
            at={medicine.marked_at}
          />
        ) : null}
      </div>
      <fieldset className="mcol-marks" disabled={disabled}>
        <legend className="lab-sr">Was {name} given?</legend>
        {MARKS.map(({ key, label, icon, tone }) => (
          <label key={key} data-tone={tone}>
            <input
              type="radio"
              className="lab-sr"
              name={group}
              checked={mark.status === key}
              onChange={() => onMark({ status: key })}
            />
            <Ico as={icon} size={13} /> {label}
          </label>
        ))}
      </fieldset>
      {needsReason ? (
        <div className="mcol-reason">
          <Dropdown
            className="mreq-select"
            value={mark.reason || ""}
            options={REASONS}
            placeholder="Choose a reason"
            disabled={disabled}
            onChange={(reason) => onMark({ reason })}
            ariaLabel={`Reason for ${name}`}
            aria-invalid={reasonMissing || undefined}
            aria-describedby={reasonMissing ? `${group}-error` : undefined}
          />
          <input
            className="mcol-note"
            value={mark.qty_note || ""}
            disabled={disabled}
            aria-label={
              mark.status === "partial" ? `Quantity given of ${name}` : `Note for ${name}`
            }
            placeholder={
              mark.status === "partial" ? "Quantity, for example 15 of 30" : "Note (optional)"
            }
            onChange={(e) => onMark({ qty_note: e.target.value })}
          />
          {reasonMissing ? (
            <p className="mcol-error" id={`${group}-error`} role="alert">
              Choose a reason before saving.
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
