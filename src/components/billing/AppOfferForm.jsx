import { useId, useState } from "react";
import { useCreateAppOffer, useUpdateAppOffer } from "../../queries/hooks/useAppOffers";
import { useBillingCategories } from "../../queries/hooks/useBillingMaster";
import { requestErrorOf } from "./format";
import AppDialog, { AppField as Field } from "./AppDialog";
import Dropdown from "../ui/Dropdown";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch";
import TextArea from "../ui/TextArea.jsx";
import DatePicker from "../DatePicker.jsx";

export const RULE_LABEL = {
  days_before_appointment: "Booked days before the visit",
  date_range: "Between two dates",
  always: "Always",
};

const blankForm = {
  title: "",
  banner_text: "",
  description: "",
  kind: "percent",
  value: "",
  rule: "days_before_appointment",
  min_days_before: "",
  max_days_before: "",
  scheme_codes: [],
  valid_from: "",
  valid_to: "",
  priority: "0",
  is_active: false,
};

const formOf = (offer) =>
  offer
    ? {
        title: offer.title ?? "",
        banner_text: offer.banner_text ?? "",
        description: offer.description ?? "",
        kind: offer.kind,
        value: String(offer.value ?? ""),
        rule: offer.rule,
        min_days_before: offer.min_days_before == null ? "" : String(offer.min_days_before),
        max_days_before: offer.max_days_before == null ? "" : String(offer.max_days_before),
        scheme_codes: offer.scheme_codes ?? [],
        valid_from: offer.valid_from ?? "",
        valid_to: offer.valid_to ?? "",
        priority: String(offer.priority ?? 0),
        is_active: !!offer.is_active,
      }
    : blankForm;

const numberOrNull = (text) => (String(text).trim() === "" ? null : Number(text));
const textOrNull = (text) => (String(text).trim() === "" ? null : String(text).trim());

const bodyOf = (form) => ({
  title: form.title.trim(),
  banner_text: textOrNull(form.banner_text),
  description: textOrNull(form.description),
  kind: form.kind,
  value: Number(form.value),
  rule: form.rule,
  min_days_before:
    form.rule === "days_before_appointment" ? numberOrNull(form.min_days_before) : null,
  max_days_before:
    form.rule === "days_before_appointment" ? numberOrNull(form.max_days_before) : null,
  scheme_codes: form.scheme_codes.length ? form.scheme_codes : null,
  valid_from: textOrNull(form.valid_from),
  valid_to: textOrNull(form.valid_to),
  priority: Number(form.priority) || 0,
  is_active: form.is_active,
});

export default function AppOfferForm({ offer, onClose }) {
  const editing = Boolean(offer);
  const [initial] = useState(() => formOf(offer));
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const create = useCreateAppOffer();
  const update = useUpdateAppOffer();
  const busy = create.isPending || update.isPending;
  const { data: tree = [] } = useBillingCategories({ activeOnly: true });
  const id = useId();

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const toggleScheme = (code) =>
    setForm((f) => ({
      ...f,
      scheme_codes: f.scheme_codes.includes(code)
        ? f.scheme_codes.filter((c) => c !== code)
        : [...f.scheme_codes, code],
    }));

  const categories = [
    { code: "general", label: "General (no category)" },
    ...tree.flatMap((top) => [
      { code: top.code, label: top.label },
      ...(top.sub_categories ?? []).map((s) => ({ code: s.code, label: `— ${s.label}` })),
    ]),
  ];

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const body = bodyOf(form);
      if (editing) await update.mutateAsync({ id: offer.id, ...body });
      else await create.mutateAsync(body);
      onClose(editing ? `Saved offer ${body.title}` : `Added offer ${body.title}`);
    } catch (err) {
      setError(requestErrorOf(err, "Could not save the offer"));
    }
  };

  return (
    <AppDialog
      title={editing ? `Edit ${offer.title}` : "Add an offer"}
      subtitle="Booking offers"
      error={error}
      dirty={form !== initial}
      busy={busy}
      ready={Boolean(form.title.trim() && String(form.value).trim())}
      submitLabel={editing ? "Save changes" : "Add offer"}
      onSubmit={submit}
      onClose={() => onClose()}
    >
      <fieldset className="disc-section">
        <legend>What the patient sees</legend>
        <div className="bill-form">
          <Field id={`${id}-title-in`} wide label="Title" required>
            <input
              id={`${id}-title-in`}
              className="jb-assign"
              maxLength={120}
              placeholder="e.g. Early bird — 7+ days before visit"
              value={form.title}
              onChange={set("title")}
              required
            />
          </Field>
          <Field
            id={`${id}-banner`}
            wide
            label="Banner text"
            hint="One line shown on the bill in the app."
          >
            <input
              id={`${id}-banner`}
              className="jb-assign"
              maxLength={160}
              placeholder="e.g. 20% off when you book 7+ days before your visit"
              value={form.banner_text}
              onChange={set("banner_text")}
              aria-describedby={`${id}-banner-hint`}
            />
          </Field>
          <Field id={`${id}-desc`} wide label="Details (optional)">
            <TextArea
              id={`${id}-desc`}
              className="jb-assign"
              maxLength={500}
              rows={2}
              value={form.description}
              onChange={set("description")}
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="disc-section">
        <legend>Discount</legend>
        <div className="bill-form">
          <Field id={`${id}-kind`} label="Type">
            <Dropdown
              id={`${id}-kind`}
              value={form.kind}
              options={[
                { value: "percent", label: "Percent off" },
                { value: "flat", label: "Flat ₹ off" },
              ]}
              onChange={(kind) => setForm((f) => ({ ...f, kind }))}
            />
          </Field>
          <Field id={`${id}-value`} label={form.kind === "percent" ? "Percent" : "Amount (₹)"}>
            <input
              id={`${id}-value`}
              className="jb-assign"
              type="number"
              min="1"
              max={form.kind === "percent" ? 100 : 100000}
              step="0.01"
              value={form.value}
              onChange={set("value")}
              required
            />
          </Field>
        </div>
      </fieldset>

      <fieldset className="disc-section">
        <legend>When it applies</legend>
        <div className="bill-form">
          <Field id={`${id}-rule`} label="Rule">
            <Dropdown
              id={`${id}-rule`}
              value={form.rule}
              options={Object.entries(RULE_LABEL).map(([value, label]) => ({ value, label }))}
              onChange={(rule) => setForm((f) => ({ ...f, rule }))}
            />
          </Field>
          {form.rule === "days_before_appointment" ? (
            <>
              <Field
                id={`${id}-min`}
                label="From days before"
                hint="0 means booked on the visit day."
              >
                <input
                  id={`${id}-min`}
                  className="jb-assign"
                  type="number"
                  min="0"
                  max="365"
                  value={form.min_days_before}
                  onChange={set("min_days_before")}
                  aria-describedby={`${id}-min-hint`}
                />
              </Field>
              <Field id={`${id}-max`} label="To days before" hint="Blank means no upper limit.">
                <input
                  id={`${id}-max`}
                  className="jb-assign"
                  type="number"
                  min="0"
                  max="365"
                  value={form.max_days_before}
                  onChange={set("max_days_before")}
                  aria-describedby={`${id}-max-hint`}
                />
              </Field>
            </>
          ) : null}
          <Field id={`${id}-from`} label="Valid from">
            <DatePicker
              id={`${id}-from`}
              className="jb-assign"
              value={form.valid_from}
              onChange={(day) => set("valid_from")({ target: { value: day } })}
              yearNav
            />
          </Field>
          <Field id={`${id}-to`} label="Valid to">
            <DatePicker
              id={`${id}-to`}
              className="jb-assign"
              value={form.valid_to}
              onChange={(day) => set("valid_to")({ target: { value: day } })}
              yearNav
            />
          </Field>
          <Field
            id={`${id}-prio`}
            label="Priority"
            hint="Only the best offer applies; on a tie the higher priority wins."
          >
            <input
              id={`${id}-prio`}
              className="jb-assign"
              type="number"
              min="0"
              max="1000"
              value={form.priority}
              onChange={set("priority")}
              aria-describedby={`${id}-prio-hint`}
            />
          </Field>
        </div>
        <fieldset className="disc-checks">
          <legend>Categories</legend>
          <small className="flow-muted">Nothing chosen means every patient category.</small>
          <div className="fset__checks disc-checks__scroll">
            {categories.map((c) => (
              <label key={c.code}>
                <input
                  type="checkbox"
                  checked={form.scheme_codes.includes(c.code)}
                  onChange={() => toggleScheme(c.code)}
                />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
      </fieldset>

      <div className="app-dialog__switch">
        <div className="info-tip-row">
          <strong>Show in the app</strong>
          <InfoTip label="showing the offer in the app">
            Patients get this offer when they book.
          </InfoTip>
        </div>
        <ToggleSwitch
          checked={form.is_active}
          label={form.is_active ? "On" : "Off"}
          hint="Show in the app"
          onChange={(on) => setForm((f) => ({ ...f, is_active: on }))}
        />
      </div>
    </AppDialog>
  );
}
