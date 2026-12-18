import { useId, useState } from "react";
import {
  useCreateAppServiceOption,
  useUpdateAppServiceOption,
} from "../../queries/hooks/useAppServiceOptions";
import { requestErrorOf, rupees } from "./format";
import useDialog from "./useDialog";
import BillDialogLayer from "./BillDialogLayer";
import DiscountItemPicker from "./DiscountItemPicker";

export const PLAN_LABEL = {
  group: "Group",
  single: "One day",
  package: "Package",
};

const numberOrNull = (text) => (String(text).trim() === "" ? null : Number(text));
const textOrNull = (text) => (String(text).trim() === "" ? null : String(text).trim());

const formOf = (option, parentId) => ({
  name: option?.name ?? "",
  description: option?.description ?? "",
  plan: option?.plan ?? "single",
  sessions: option?.sessions == null ? "" : String(option.sessions),
  price: option?.price == null ? "" : String(option.price),
  parent_id: option ? (option.parent_id ?? "") : (parentId ?? ""),
  item: option?.service_item_id
    ? {
        id: option.service_item_id,
        name: option.item_name,
        code: option.item_code,
        base_price: option.item_price,
      }
    : null,
  sort_order: String(option?.sort_order ?? 0),
  is_active: option ? !!option.is_active : false,
});

function bodyOf(form, { inHouse, grouped }) {
  const group = grouped && form.plan === "group";
  return {
    name: form.name.trim(),
    description: textOrNull(form.description),
    plan: inHouse ? "single" : form.plan,
    sessions: inHouse || group ? null : numberOrNull(form.sessions),
    price: inHouse || group ? null : numberOrNull(form.price),
    service_item_id: inHouse ? (form.item?.id ?? null) : null,
    parent_id: grouped && !group && form.parent_id !== "" ? Number(form.parent_id) : null,
    sort_order: Number(form.sort_order) || 0,
    is_active: form.is_active,
  };
}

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

export default function AppServiceOptionForm({ service, option, parentId, groups = [], onClose }) {
  const editing = Boolean(option);
  const { inHouse, grouped } = service;
  const [form, setForm] = useState(() => formOf(option, parentId));
  const [error, setError] = useState("");
  const create = useCreateAppServiceOption();
  const update = useUpdateAppServiceOption();
  const busy = create.isPending || update.isPending;
  const ref = useDialog(true, () => onClose());
  const id = useId();
  const isGroup = grouped && form.plan === "group";
  const plans = grouped ? ["group", "single", "package"] : ["single", "package"];

  const set = (key) => (e) =>
    setForm((f) => ({
      ...f,
      [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value,
    }));

  const pick = (item) =>
    setForm((f) => ({
      ...f,
      item,
      name: f.name.trim() && f.item ? f.name : item.name,
    }));

  const ready = form.name.trim() && (!inHouse || form.item);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const body = bodyOf(form, service);
      if (editing) await update.mutateAsync({ id: option.id, ...body });
      else await create.mutateAsync({ service_id: service.id, ...body });
      onClose(editing ? `Saved ${body.name}` : `Added ${body.name} to ${service.label}`);
    } catch (err) {
      setError(requestErrorOf(err, "Could not save the option"));
    }
  };

  const title = editing
    ? `Edit ${option.name}`
    : inHouse
      ? `Add a test to ${service.label}`
      : `New ${service.label} option`;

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
            {title}
          </h2>

          {inHouse ? (
            <fieldset className="disc-section">
              <legend>Test from the billing master</legend>
              {form.item ? (
                <p className="fset__hint">
                  <strong>{form.item.name}</strong>
                  {form.item.code ? ` · ${form.item.code}` : ""} · {rupees(form.item.base_price)}{" "}
                  base price. Patients see the rate for their category.
                </p>
              ) : (
                <p className="fset__hint">Search the billing master and add the test.</p>
              )}
              <DiscountItemPicker
                label={form.item ? "Change the test" : "Find the test"}
                placeholder={
                  service.id === "xray" ? "e.g. X-RAY CHEST PA or RAD-" : "e.g. ABI, Fundus or MAC-"
                }
                chosenIds={form.item ? [form.item.id] : []}
                onPick={pick}
              />
            </fieldset>
          ) : null}

          <fieldset className="disc-section">
            <legend>What the patient sees</legend>
            <div className="bill-form">
              <Field id={`${id}-name`} label="Name">
                <input
                  id={`${id}-name`}
                  className="jb-assign"
                  maxLength={120}
                  placeholder={service.namePlaceholder}
                  value={form.name}
                  onChange={set("name")}
                  required
                />
              </Field>
              <Field id={`${id}-desc`} label="Details (optional)">
                <textarea
                  id={`${id}-desc`}
                  className="jb-assign"
                  maxLength={300}
                  rows={2}
                  value={form.description}
                  onChange={set("description")}
                />
              </Field>
            </div>
          </fieldset>

          {inHouse ? null : (
            <fieldset className="disc-section">
              <legend>Plan and price</legend>
              <div className="bill-form">
                {service.plans === false ? null : (
                  <Field
                    id={`${id}-plan`}
                    label="Type"
                    hint={
                      isGroup
                        ? "A group only holds options, e.g. Nursing at home."
                        : form.plan === "package"
                          ? "The patient picks a start and an end date."
                          : "The patient picks one date."
                    }
                  >
                    <select
                      id={`${id}-plan`}
                      className="jb-assign"
                      value={form.plan}
                      onChange={set("plan")}
                      aria-describedby={`${id}-plan-hint`}
                    >
                      {plans.map((p) => (
                        <option key={p} value={p}>
                          {PLAN_LABEL[p]}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {grouped && !isGroup ? (
                  <Field id={`${id}-parent`} label="Under">
                    <select
                      id={`${id}-parent`}
                      className="jb-assign"
                      value={form.parent_id}
                      onChange={set("parent_id")}
                    >
                      <option value="">No group</option>
                      {groups
                        .filter((g) => g.id !== option?.id)
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                ) : null}
                {isGroup ? null : (
                  <>
                    {form.plan === "package" ? (
                      <Field
                        id={`${id}-sessions`}
                        label="Sessions / days"
                        hint="Shown to the patient, e.g. 10 sessions."
                      >
                        <input
                          id={`${id}-sessions`}
                          className="jb-assign"
                          type="number"
                          min="1"
                          max="365"
                          value={form.sessions}
                          onChange={set("sessions")}
                          aria-describedby={`${id}-sessions-hint`}
                        />
                      </Field>
                    ) : null}
                    <Field
                      id={`${id}-price`}
                      label="Price (₹)"
                      hint="Leave blank to show “Price on request”."
                    >
                      <input
                        id={`${id}-price`}
                        className="jb-assign"
                        type="number"
                        min="0"
                        max="1000000"
                        step="0.01"
                        value={form.price}
                        onChange={set("price")}
                        aria-describedby={`${id}-price-hint`}
                      />
                    </Field>
                  </>
                )}
              </div>
            </fieldset>
          )}

          <fieldset className="disc-section">
            <legend>Listing</legend>
            <div className="bill-form">
              <Field id={`${id}-sort`} label="Order" hint="Lower numbers show first.">
                <input
                  id={`${id}-sort`}
                  className="jb-assign"
                  type="number"
                  min="0"
                  max="10000"
                  value={form.sort_order}
                  onChange={set("sort_order")}
                  aria-describedby={`${id}-sort-hint`}
                />
              </Field>
            </div>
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
            <button type="submit" className="flow-btn flow-btn-primary" disabled={busy || !ready}>
              {editing ? "Save" : "Add"}
            </button>
          </div>
        </form>
      </div>
    </BillDialogLayer>
  );
}
