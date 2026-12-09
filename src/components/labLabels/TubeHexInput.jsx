import { tubeHexTyped } from "../../../shared/labLabels";

export default function TubeHexInput({ value, onChange, ...field }) {
  return (
    <div className="lbl-hex">
      <input
        type="color"
        className="lbl-hex__picker"
        aria-label="Pick the tube colour"
        value={value || "#FFFFFF"}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
      />
      <input
        {...field}
        className="jb-assign lbl-hex__code"
        maxLength={7}
        placeholder="#7B3FA0"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(tubeHexTyped(e.target.value))}
      />
    </div>
  );
}
