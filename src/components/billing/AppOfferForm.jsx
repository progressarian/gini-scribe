import { useId, useState } from "react";
import { useCreateAppOffer, useUpdateAppOffer } from "../../queries/hooks/useAppOffers";
import { useBillingCategories } from "../../queries/hooks/useBillingMaster";
import { requestErrorOf } from "./format";
import useDialog from "./useDialog";
import BillDialogLayer from "./BillDialogLayer";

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

function Field({ id, label, hint, children }) {
  return (
    <div className="fset__field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? (
        <small id={`${id}-hint`} className="flow-muted">
          {hint}
        </small>
      ) : null}
    </div>
  );
}

export default function AppOfferForm({ offer, onClose }) {
  const editing = Boolean(offer);
  const [initial] = useState(() => formOf(offer));
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const create = useCreateAppOffer();
  const update = useUpdateAppOffer();
  const busy = create.isPending || update.isPending;
  const { data: tree = [] } = useBillingCategories({ activeOnly: true });
  const ref = useDialog(true, () => onClose());
  const id = useId();

  const set = (key) => (e) =>
    setForm((f) => ({
      ...f,
      [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value,
    }));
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
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={() => onClose()} role="presentation">
        <form
          ref={ref}
          className="flow-card bill-dialog disc-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          onClick={(e) => e.stopPropagation()}
          onSubmit={submit}
        >
          <h2 id={`${id}-title`} className="bill-dialog__title">
            {editing ? `Edit offer ${offer.title}` : "New app offer"}
          </h2>

          <fieldset className="disc-section">
            <legend>What the patient sees</legend>
            <div className="bill-form">
              <Field id={`${id}-title-in`} label="Title">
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
              <Field id={`${id}-desc`} label="Details (optional)">
                <textarea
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
                <select
                  id={`${id}-kind`}
                  className="jb-assign"
                  value={form.kind}
                  onChange={set("kind")}
                >
                  <option value="percent">Percent off</option>
                  <option value="flat">Flat ₹ off</option>
                </select>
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
                <select
                  id={`${id}-rule`}
                  className="jb-assign"
                  value={form.rule}
                  onChange={set("rule")}
                >
                  {Object.entries(RULE_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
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
                <input
                  id={`${id}-from`}
                  className="jb-assign"
                  type="date"
                  value={form.valid_from}
                  onChange={set("valid_from")}
                />
              </Field>
              <Field id={`${id}-to`} label="Valid to">
                <input
                  id={`${id}-to`}
                  className="jb-assign"
                  type="date"
                  value={form.valid_to}
                  onChange={set("valid_to")}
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
            <label className="fset__check">
              <input type="checkbox" checked={form.is_active} onChange={set("is_active")} />
              Active — show to patients now
            </label>
          </fieldset>

          {error ? (
            <p className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="bill-dialog__actions">
            <button type="button" className="flow-btn flow-btn-ghost" onClick={() => onClose()}>
              Cancel
            </button>
            <button
              type="submit"
              className="flow-btn flow-btn-primary"
              disabled={busy || !form.title.trim() || !String(form.value).trim()}
            >
              {editing ? "Save offer" : "Add offer"}
            </button>
          </div>
        </form>
      </div>
    </BillDialogLayer>
  );
}
