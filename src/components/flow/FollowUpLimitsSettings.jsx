import { useEffect, useState } from "react";
import { toast } from "../../stores/uiStore";
import { useFollowUpLimits, useSaveFollowUpLimits } from "../../queries/hooks/useFollowUpLoad";

const MAX_LIMIT = 10000;
const textOf = (n) => (n == null ? "" : String(n));

const GROUPS = [
  { key: "physical", legend: "Physical visits", prefix: "", id: "fset-follow-up" },
  { key: "online", legend: "Online visits", prefix: "Online ", id: "fset-follow-up-online" },
];

const formOf = (limits) => ({
  physical: { allowed: textOf(limits?.allowedPerDay), max: textOf(limits?.maxPerDay) },
  online: {
    allowed: textOf(limits?.online?.allowedPerDay),
    max: textOf(limits?.online?.maxPerDay),
  },
});

function parseLimit(text, label) {
  const trimmed = text.trim();
  if (!trimmed) return { value: null };
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    return { error: `${label} must be a whole number from 1 to ${MAX_LIMIT}, or left empty.` };
  }
  return { value: n };
}

function parsePair(pair, prefix) {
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

export default function FollowUpLimitsSettings() {
  const { data: limits, isLoading, isError, refetch } = useFollowUpLimits();
  const save = useSaveFollowUpLimits();
  const [form, setForm] = useState(formOf(null));
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (limits) setForm(formOf(limits));
  }, [limits]);

  const saved = formOf(limits);
  const dirty =
    !!limits &&
    GROUPS.some(
      ({ key }) =>
        form[key].allowed.trim() !== saved[key].allowed || form[key].max.trim() !== saved[key].max,
    );

  const setField = (group, field, value) =>
    setForm((f) => ({ ...f, [group]: { ...f[group], [field]: value } }));

  const submit = (e) => {
    e.preventDefault();
    const physical = parsePair(form.physical, "");
    const online = parsePair(form.online, "Online ");
    const next = { physical: physical.errors, online: online.errors };
    setErrors(next);
    if (GROUPS.some(({ key }) => next[key].allowed || next[key].max)) return;
    save.mutate(
      { ...physical.value, online: online.value },
      {
        onSuccess: () => toast("Follow-up limits saved", "success"),
        onError: (err) => toast(err?.response?.data?.error || "Could not save the limits", "error"),
      },
    );
  };

  const busy = isLoading || save.isPending;

  return (
    <section className="flow-card fset__section" aria-labelledby="fset-follow-up-title">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title" id="fset-follow-up-title">
          Follow-ups per day
        </h2>
      </div>
      <p className="fset__cardsub">
        How many follow-up visits can be booked on one date, across the whole hospital. Physical and
        online visits are counted separately. Above the allowed number staff see a warning but can
        still book. At the maximum the date is closed for new follow-ups. Leave a box empty for no
        limit.
      </p>
      {isError ? (
        <p className="fset__hint" role="alert">
          Unable to load the follow-up limits.{" "}
          <button type="button" className="flow-btn" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <form className="fset__limits-form" onSubmit={submit} noValidate>
          {GROUPS.map(({ key, legend, id }) => (
            <fieldset key={key} className="fset__limits-group">
              <legend className="fset__limits-legend">{legend}</legend>
              <div className="fset__machine-grid fset__limits">
                <LimitInput
                  id={`${id}-allowed`}
                  label="Allowed per day"
                  value={form[key].allowed}
                  error={errors[key]?.allowed}
                  disabled={busy}
                  onChange={(v) => setField(key, "allowed", v)}
                />
                <LimitInput
                  id={`${id}-max`}
                  label="Max per day"
                  value={form[key].max}
                  error={errors[key]?.max}
                  disabled={busy}
                  onChange={(v) => setField(key, "max", v)}
                />
              </div>
            </fieldset>
          ))}
          <div className="fset__limits-actions">
            <button className="flow-btn flow-btn-primary" type="submit" disabled={busy || !dirty}>
              {save.isPending ? "Saving…" : "Save limits"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
