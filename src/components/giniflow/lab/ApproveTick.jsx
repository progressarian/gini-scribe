import Checkbox from "../../ui/Checkbox";

export default function ApproveTick({ label, values, onTick, disabled = false }) {
  const free = values.filter((value) => !value.follows);
  const picked = values.filter((value) => value.picked).length;
  const all = picked === values.length;
  return (
    <label
      className="lr-tick"
      title={free.length ? label : "Approved together with the values it is worked out from"}
    >
      <Checkbox
        aria-label={label}
        checked={all}
        indeterminate={picked > 0 && !all}
        disabled={disabled || !free.length}
        onChange={() => onTick(free, !all)}
      />
    </label>
  );
}
