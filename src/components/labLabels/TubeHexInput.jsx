import { tubeHexTyped } from "../../../shared/labLabels";
import "./labLabels.css";

export default function TubeHexInput({
  value,
  onChange,
  pickerLabel = "Pick the tube colour",
  codeClass = "jb-assign",
  ...field
}) {
  return (
    <div className="lbl-hex">
      <input
        type="color"
        className="lbl-hex__picker"
        aria-label={pickerLabel}
        value={value || "#FFFFFF"}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
      />
      <input
        placeholder="#7B3FA0"
        {...field}
        className={`${codeClass} lbl-hex__code`}
        maxLength={7}
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(tubeHexTyped(e.target.value))}
      />
    </div>
  );
}
