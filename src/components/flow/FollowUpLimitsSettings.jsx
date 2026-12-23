import { useEffect, useState } from "react";
import { toast } from "../../stores/uiStore";
import InfoTip from "../ui/InfoTip.jsx";
import { useFollowUpLimits, useSaveFollowUpLimits } from "../../queries/hooks/useFollowUpLoad";
import DailyLimitFields, { pairChanged, pairForm, parsePair } from "./DailyLimitFields";

const GROUPS = [
  { key: "physical", legend: "Physical visits", id: "fset-follow-up" },
  { key: "online", legend: "Online visits", id: "fset-follow-up-online" },
];

const formOf = (limits) => ({
  physical: pairForm(limits),
  online: pairForm(limits?.online),
});

export default function FollowUpLimitsSettings() {
  const { data: limits, isLoading, isError, refetch } = useFollowUpLimits();
  const save = useSaveFollowUpLimits();
  const [form, setForm] = useState(formOf(null));
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (limits) setForm(formOf(limits));
  }, [limits]);

  const saved = formOf(limits);
  const dirty = !!limits && GROUPS.some(({ key }) => pairChanged(form[key], saved[key]));

  const setField = (group, field, value) =>
    setForm((f) => ({ ...f, [group]: { ...f[group], [field]: value } }));

  const submit = (e) => {
    e.preventDefault();
    const physical = parsePair(form.physical);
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
        <InfoTip label="follow-ups per day">
          How many follow-up visits can be booked on one date, across the whole hospital. Physical
          and online visits are counted separately. Above the allowed number staff see a warning but
          can still book. At the maximum the date is closed for new follow-ups. Leave a box empty
          for no limit.
        </InfoTip>
      </div>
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
            <DailyLimitFields
              key={key}
              id={id}
              legend={legend}
              value={form[key]}
              errors={errors[key]}
              disabled={busy}
              onChange={(field, value) => setField(key, field, value)}
            />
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
