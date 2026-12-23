import { useEffect, useState } from "react";
import { toast } from "../../stores/uiStore";
import InfoTip from "../ui/InfoTip.jsx";
import {
  useHomeCollectionLimits,
  useSaveHomeCollectionLimits,
} from "../../queries/hooks/useHomeCollectionLoad";
import DailyLimitFields, { pairChanged, pairForm, parsePair } from "./DailyLimitFields";

export default function HomeCollectionLimitsSettings() {
  const { data: limits, isLoading, isError, refetch } = useHomeCollectionLimits();
  const save = useSaveHomeCollectionLimits();
  const [form, setForm] = useState(pairForm(null));
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (limits) setForm(pairForm(limits));
  }, [limits]);

  const dirty = !!limits && pairChanged(form, pairForm(limits));
  const busy = isLoading || save.isPending;

  const submit = (e) => {
    e.preventDefault();
    const parsed = parsePair(form);
    setErrors(parsed.errors);
    if (parsed.errors.allowed || parsed.errors.max) return;
    save.mutate(parsed.value, {
      onSuccess: () => toast("Home collection limits saved", "success"),
      onError: (err) => toast(err?.response?.data?.error || "Could not save the limits", "error"),
    });
  };

  return (
    <section className="flow-card fset__section" aria-labelledby="fset-home-collection-title">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title" id="fset-home-collection-title">
          Home collections per day
        </h2>
        <InfoTip label="home collections per day">
          How many patients the lab can visit at home on one date. Samples taken at the hospital are
          not counted. Above the allowed number staff see a warning but can still accept. At the
          maximum the date is closed for staff and in the patient app. Leave a box empty for no
          limit.
        </InfoTip>
      </div>
      {isError ? (
        <p className="fset__hint" role="alert">
          Unable to load the home collection limits.{" "}
          <button type="button" className="flow-btn" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <form className="fset__limits-form" onSubmit={submit} noValidate>
          <DailyLimitFields
            id="fset-home-collection"
            legend="Home visits"
            value={form}
            errors={errors}
            disabled={busy}
            onChange={(field, value) => setForm((f) => ({ ...f, [field]: value }))}
          />
          <div className="fset__limits-actions">
            <button className="flow-btn flow-btn-primary" type="submit" disabled={busy || !dirty}>
              {save.isPending ? "Saving…" : "Save home collection limits"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
