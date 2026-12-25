import { DateChoice, SelectField, TimeChoice } from "./AuditFields";
import { PRESETS } from "./auditState";

export default function AuditRange({ state, today, onRange }) {
  const presetKey =
    PRESETS.find((r) => {
      const range = r.range(today);
      return range.from === state.from && range.to === state.to;
    })?.key ?? "custom";
  return (
    <fieldset className="audit-range">
      <legend className="sr-only">Bill date and time</legend>
      <SelectField
        label="Period"
        value={presetKey}
        onChange={(key) => {
          const preset = PRESETS.find((r) => r.key === key);
          if (preset) onRange(preset.range(today));
        }}
        options={[
          ...PRESETS.map((r) => ({ value: r.key, label: r.label })),
          { value: "custom", label: "Custom range" },
        ]}
      />
      <DateChoice
        label="Start date"
        value={state.from}
        maxDate={today}
        onChange={(from) => onRange({ from })}
      />
      <TimeChoice
        label="Start time"
        value={state.from_time}
        onChange={(from_time) => onRange({ from_time })}
      />
      <DateChoice
        label="End date"
        value={state.to}
        minDate={state.from || undefined}
        maxDate={today}
        onChange={(to) => onRange({ to })}
      />
      <TimeChoice
        label="End time"
        value={state.to_time}
        onChange={(to_time) => onRange({ to_time })}
      />
    </fieldset>
  );
}
