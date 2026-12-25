import ToggleSwitch from "../ui/ToggleSwitch.jsx";

export default function LabReportToggles({ options, values, onChange }) {
  return (
    <div className="rxf__field">
      <div className="rxf__toggles">
        {options.map(({ key, label, disabled, hint }) => (
          <ToggleSwitch
            key={key}
            label={label}
            checked={values[key]}
            disabled={disabled}
            hint={hint}
            onChange={(checked) => onChange({ [key]: checked })}
          />
        ))}
      </div>
    </div>
  );
}
