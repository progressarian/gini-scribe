const MAX_LIMIT = 10000;
const textOf = (n) => (n == null ? "" : String(n));

export const pairForm = (limits) => ({
  allowed: textOf(limits?.allowedPerDay),
  max: textOf(limits?.maxPerDay),
});

export const pairChanged = (form, saved) =>
  form.allowed.trim() !== saved.allowed || form.max.trim() !== saved.max;

function parseLimit(text, label) {
  const trimmed = text.trim();
  if (!trimmed) return { value: null };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    return { error: `${label} must be a whole number from 1 to ${MAX_LIMIT}, or left empty.` };
  }
  return { value: n };
}

export function parsePair(pair, prefix = "") {
  const allowed = parseLimit(pair.allowed, `${prefix}Allowed per day`);
  const max = parseLimit(pair.max, `${prefix}Max per day`);
  const errors = { allowed: allowed.error, max: max.error };
  if (!errors.allowed && !errors.max && allowed.value && max.value && allowed.value > max.value) {
    errors.allowed = `${prefix}Allowed per day can't be more than ${prefix}Max per day.`;
  }
  return { value: { allowedPerDay: allowed.value, maxPerDay: max.value }, errors };
}

function LimitInput({ id, label, value, error, disabled, onChange }) {
  return (
    <div className="fset__field fset__field--limit">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="jb-assign"
        type="number"
        inputMode="numeric"
        min="1"
        max={MAX_LIMIT}
        placeholder="No limit"
        disabled={disabled}
        value={value}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && (
        <small className="fset__error" id={`${id}-error`}>
          {error}
        </small>
      )}
    </div>
  );
}

export default function DailyLimitFields({ id, legend, value, errors, disabled, onChange }) {
  return (
    <fieldset className="fset__limits-group">
      <legend className="fset__limits-legend">{legend}</legend>
      <div className="fset__machine-grid fset__limits">
        <LimitInput
          id={`${id}-allowed`}
          label="Allowed per day"
          value={value.allowed}
          error={errors?.allowed}
          disabled={disabled}
          onChange={(v) => onChange("allowed", v)}
        />
        <LimitInput
          id={`${id}-max`}
          label="Max per day"
          value={value.max}
          error={errors?.max}
          disabled={disabled}
          onChange={(v) => onChange("max", v)}
        />
      </div>
    </fieldset>
  );
}
