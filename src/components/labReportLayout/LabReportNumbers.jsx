import RxField from "../rxLayout/RxField.jsx";

export default function LabReportNumbers({ fields, values, limits, step, onChange }) {
  return (
    <div className="rxf__pair">
      {fields.map(({ key, label }) => (
        <RxField
          key={key}
          label={label}
          type="number"
          inputMode="decimal"
          required
          min={limits[key].min}
          max={limits[key].max}
          step={step}
          value={values[key]}
          onChange={(value) => onChange({ [key]: value })}
        />
      ))}
    </div>
  );
}
