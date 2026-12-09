import { cloneElement, useId, useState } from "react";
import { useCreateBillingItem, useUpdateBillingItem } from "../../queries/hooks/useBillingMaster";
import { codeTyped, digitsTyped, errorOf, moneyTyped } from "./format";
import useDialog from "./useDialog";
import BillDialogLayer from "./BillDialogLayer";
import AlsoBilledAs from "./AlsoBilledAs";
import {
  FOLLOW_UP_WINDOW_MAX_DAYS,
  FOLLOW_UP_WITHIN_DAYS,
  RECENT_FOLLOW_UP,
} from "../../../shared/billingVocab";

function Field({ label, hint, className = "", children }) {
  const id = useId();
  return (
    <div className={`fset__field ${className}`.trim()}>
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
      {hint ? <small className="flow-muted">{hint}</small> : null}
    </div>
  );
}

const text = (v) => (v === null || v === undefined ? "" : String(v));

const formOf = (item, subgroupId, prefill = {}) => ({
  code: text(item?.code),
  name: text(item?.name),
  subgroup_id: text(item?.subgroup_id ?? subgroupId),
  kind: item?.kind ?? "other",
  base_price: text(item?.base_price),
  unit: item?.unit ?? "each",
  allow_quantity: item?.allow_quantity ?? false,
  max_quantity: text(item?.max_quantity),
  tax_code_id: text(item?.tax_code_id),
  price_includes_tax: item?.price_includes_tax ?? false,
  doctor_id: text(item?.doctor_id),
  visit_type: item?.visit_type === RECENT_FOLLOW_UP ? "Follow Up" : text(item?.visit_type),
  follow_up_within_days: text(
    item?.follow_up_within_days ??
      (item?.visit_type === RECENT_FOLLOW_UP ? FOLLOW_UP_WITHIN_DAYS : null),
  ),
  test_catalog_id: text(item?.test_catalog_id),
  price_per_patient: item?.price_per_patient ?? false,
  is_outsourced: item?.is_outsourced ?? false,
  no_charge: item?.no_charge ?? false,
  ...Object.fromEntries(Object.entries(prefill).map(([key, value]) => [key, text(value)])),
});

const FIXED_PRICE_KINDS = ["test", "consultation"];

const payloadOf = (form) => {
  const consultation = form.kind === "consultation";
  const taxed = Boolean(form.tax_code_id);
  return {
    code: form.code.trim(),
    name: form.name.trim(),
    subgroup_id: Number(form.subgroup_id) || null,
    kind: form.kind,
    base_price: form.no_charge ? "0" : form.base_price.trim(),
    unit: form.unit.trim() || "each",
    allow_quantity: form.allow_quantity,
    max_quantity: form.allow_quantity ? form.max_quantity.trim() || null : null,
    tax_code_id: taxed ? Number(form.tax_code_id) : null,
    price_includes_tax: taxed ? form.price_includes_tax : false,
    doctor_id: consultation && form.doctor_id ? Number(form.doctor_id) : null,
    visit_type: consultation ? form.visit_type || null : null,
    follow_up_within_days:
      consultation && form.visit_type === "Follow Up" && form.follow_up_within_days
        ? Number(form.follow_up_within_days)
        : null,
    test_catalog_id: form.kind === "test" ? form.test_catalog_id || null : null,
    price_per_patient:
      FIXED_PRICE_KINDS.includes(form.kind) || form.no_charge ? false : form.price_per_patient,
    is_outsourced: form.kind === "test" ? form.is_outsourced : false,
    no_charge: form.no_charge,
  };
};

const withCurrent = (options, id, current) =>
  !id || options.some((o) => String(o.id) === String(id)) ? options : [...options, current()];

const TYPED = {
  base_price: moneyTyped,
  code: codeTyped,
  max_quantity: digitsTyped,
  follow_up_within_days: (value) => digitsTyped(value).slice(0, 2),
};

const same = (key, a, b) =>
  key === "base_price" ? Number(a) === Number(b) : String(a ?? "") === String(b ?? "");

export default function ItemDialog({
  item,
  prefill,
  subgroupId,
  groups,
  choices,
  taxCodes,
  onClose,
}) {
  const [initial] = useState(() => formOf(item, subgroupId, prefill));
  const [form, setForm] = useState(initial);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || reason.trim() !== "";
  const requestClose = () => (dirty ? setConfirmDiscard(true) : onClose());
  const ref = useDialog(true, requestClose);
  const create = useCreateBillingItem();
  const update = useUpdateBillingItem();
  const busy = create.isPending || update.isPending;
  const editing = Boolean(item);
  const consultation = form.kind === "consultation";
  const set = (key) => (e) =>
    setForm({
      ...form,
      [key]:
        e.target.type === "checkbox"
          ? e.target.checked
          : TYPED[key]
            ? TYPED[key](e.target.value)
            : e.target.value,
    });

  const setNoCharge = (e) =>
    setForm({
      ...form,
      no_charge: e.target.checked,
      ...(e.target.checked ? { base_price: "0", price_per_patient: false } : {}),
    });

  const before = editing ? payloadOf(formOf(item)) : null;
  const priceChanged =
    editing &&
    form.base_price.trim() !== "" &&
    !same("base_price", form.base_price, item.base_price);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const payload = payloadOf(form);
    try {
      if (!editing) {
        await create.mutateAsync(
          consultation && !payload.subgroup_id ? { ...payload, subgroup_id: undefined } : payload,
        );
        return onClose(`Added ${payload.name}`);
      }
      const changes = Object.fromEntries(
        Object.entries(payload).filter(([key, value]) => !same(key, value, before[key])),
      );
      if (!Object.keys(changes).length) return onClose();
      if (priceChanged) {
        if (!reason.trim()) return setError("Give a reason for the price change");
        changes.reason = reason.trim();
      }
      await update.mutateAsync({ id: item.id, ...changes });
      return onClose(`Saved ${payload.name}`);
    } catch (err) {
      setError(errorOf(err, "Could not save the item"));
    }
  };

  const tests = withCurrent(
    (choices?.tests ?? [])
      .filter((t) => !t.item_id || t.item_id === item?.id)
      .map((t) => ({ id: t.id, label: t.test_name })),
    item?.test_catalog_id,
    () => ({ id: item.test_catalog_id, label: `${item.test_name ?? "Test"} (retired)` }),
  );
  const taxOptions = withCurrent(
    taxCodes.map((t) => ({ id: t.id, label: `${t.code} · ${t.rate_pct}%` })),
    item?.tax_code_id,
    () => ({ id: item.tax_code_id, label: `${item.tax_code ?? "Tax code"} (inactive)` }),
  );
  const consultants = withCurrent(
    (choices?.consultants ?? []).map((d) => ({ id: d.id, label: d.name })),
    item?.doctor_id,
    () => ({ id: item.doctor_id, label: `${item.doctor_name ?? "Doctor"} (inactive)` }),
  );

  return (
    <BillDialogLayer>
      <div className="flow-dialog-backdrop" onClick={requestClose} role="presentation">
        <form
          ref={ref}
          className="flow-card bill-dialog bill-dialog--wide bill-item-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="item-dialog-title"
          onClick={(e) => e.stopPropagation()}
          onSubmit={submit}
        >
          <h2 id="item-dialog-title" className="bill-dialog__title">
            {editing ? `Edit ${item.name}` : "Add item"}
          </h2>
          <h3 className="bill-item__section">Details</h3>
          <div className="bill-form">
            <Field label="Name" className="bill-item__span3">
              <input
                className="jb-assign"
                maxLength={200}
                placeholder="e.g. HbA1c (glycated haemoglobin)"
                value={form.name}
                onChange={set("name")}
                required
              />
            </Field>
            <Field label="Code" hint="No spaces" className="bill-form__code">
              <input
                className="jb-assign"
                maxLength={40}
                placeholder="e.g. LAB-HBA1C"
                value={form.code}
                onChange={set("code")}
                required
              />
            </Field>
            {consultation ? null : (
              <Field
                label="Subgroup"
                hint="Required: every item sits in a subgroup, for reports and pricing rules"
                className="bill-item__span2"
              >
                <select
                  className="jb-assign"
                  value={form.subgroup_id}
                  onChange={set("subgroup_id")}
                  required
                >
                  <option value="">Choose a subgroup</option>
                  {groups.map((g) => (
                    <optgroup key={g.id} label={g.name}>
                      {g.subgroups
                        .filter((s) => s.is_active || String(s.id) === form.subgroup_id)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Kind" className="bill-item__span2">
              <select className="jb-assign" value={form.kind} onChange={set("kind")}>
                {(choices?.kinds ?? [form.kind]).map((k) => (
                  <option key={k} value={k}>
                    {k.charAt(0).toUpperCase() + k.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <h3 className="bill-item__section">Price and tax</h3>
          <div className="bill-form">
            <Field label="Price (₹)">
              <input
                className="jb-assign"
                inputMode="decimal"
                placeholder="e.g. 450"
                value={form.base_price}
                onChange={set("base_price")}
                disabled={form.no_charge}
                required
              />
            </Field>
            <Field label="Unit" hint="What one quantity is">
              <input
                className="jb-assign"
                maxLength={30}
                placeholder="e.g. each, tablet, session"
                value={form.unit}
                onChange={set("unit")}
              />
            </Field>
            <Field label="Tax code" className="bill-item__span2">
              <select className="jb-assign" value={form.tax_code_id} onChange={set("tax_code_id")}>
                <option value="">No tax</option>
                {taxOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            {priceChanged ? (
              <Field
                label="Reason for the price change"
                className="bill-form__reason bill-item__span4"
              >
                <input
                  className="jb-assign"
                  maxLength={500}
                  value={reason}
                  placeholder={`${item.base_price} → ${form.base_price.trim()}`}
                  onChange={(e) => setReason(e.target.value)}
                  required
                />
              </Field>
            ) : null}
          </div>
          <div className="bill-item__options">
            <label className="fset__check">
              <input
                type="checkbox"
                checked={form.allow_quantity}
                onChange={set("allow_quantity")}
              />
              Quantity can be more than 1
            </label>
            {form.allow_quantity ? (
              <Field label="Max quantity" className="bill-item__maxqty">
                <input
                  className="jb-assign"
                  inputMode="numeric"
                  maxLength={9}
                  placeholder="No limit"
                  value={form.max_quantity}
                  onChange={set("max_quantity")}
                />
              </Field>
            ) : null}
            {form.tax_code_id ? (
              <label className="fset__check">
                <input
                  type="checkbox"
                  checked={form.price_includes_tax}
                  onChange={set("price_includes_tax")}
                />
                Price includes tax
              </label>
            ) : null}
            <label className="fset__check">
              <input type="checkbox" checked={form.no_charge} onChange={setNoCharge} />
              No charge (always billed at ₹0; a HealthRay bill price is never copied)
            </label>
            {FIXED_PRICE_KINDS.includes(form.kind) || form.no_charge ? null : (
              <label className="fset__check">
                <input
                  type="checkbox"
                  checked={form.price_per_patient}
                  onChange={set("price_per_patient")}
                />
                Price decided per patient (whoever adds it for a patient enters the price)
              </label>
            )}
            {form.kind === "test" ? (
              <label className="fset__check">
                <input
                  type="checkbox"
                  checked={form.is_outsourced}
                  onChange={set("is_outsourced")}
                />
                Outsourced test (sample is sent to an outside lab)
              </label>
            ) : null}
          </div>

          {form.kind === "consultation" ? (
            <>
              <h3 className="bill-item__section">Consultation</h3>
              <div className="bill-form">
                <Field label="Consultant" className="bill-item__span2">
                  <select className="jb-assign" value={form.doctor_id} onChange={set("doctor_id")}>
                    <option value="">Hospital default (any consultant)</option>
                    {consultants.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Visit type" className="bill-item__span2">
                  <select
                    className="jb-assign"
                    value={form.visit_type}
                    onChange={set("visit_type")}
                    required
                  >
                    <option value="">Choose a visit type</option>
                    {(choices?.visitTypes ?? []).map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                {form.visit_type === "Follow Up" ? (
                  <Field
                    label="Follow-up window (days)"
                    hint={`Leave blank for the normal Follow Up fee. Enter 1–${FOLLOW_UP_WINDOW_MAX_DAYS} to use this fee only when the patient's last full-fee visit with this consultant was within that many days.`}
                    className="bill-item__span2"
                  >
                    <input
                      className="jb-assign"
                      inputMode="numeric"
                      value={form.follow_up_within_days}
                      onChange={set("follow_up_within_days")}
                    />
                  </Field>
                ) : null}
              </div>
            </>
          ) : null}

          {form.kind === "test" ? (
            <>
              <h3 className="bill-item__section">Test</h3>
              <div className="bill-form">
                <Field
                  label="Catalogue test"
                  hint="Links the bill line to the test the floor orders"
                  className="bill-item__span4"
                >
                  <select
                    className="jb-assign"
                    value={form.test_catalog_id}
                    onChange={set("test_catalog_id")}
                    required
                  >
                    <option value="">Choose a test</option>
                    {tests.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {editing && item.kind === "test" ? <AlsoBilledAs item={item} /> : null}
            </>
          ) : null}

          {error ? (
            <p className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
          {confirmDiscard ? (
            <div
              key="discard"
              className="bill-dialog__actions bill-dialog__discard"
              role="group"
              aria-label="Discard changes?"
            >
              <span>Discard your changes?</span>
              <button
                type="button"
                className="flow-btn flow-btn-ghost"
                autoFocus
                onClick={() => setConfirmDiscard(false)}
              >
                Keep editing
              </button>
              <button type="button" className="flow-btn flow-btn-red" onClick={() => onClose()}>
                Discard
              </button>
            </div>
          ) : (
            <div key="actions" className="bill-dialog__actions">
              <button type="button" className="flow-btn flow-btn-ghost" onClick={() => onClose()}>
                Cancel
              </button>
              <button type="submit" className="flow-btn flow-btn-primary" disabled={busy}>
                {editing ? "Save" : "Add item"}
              </button>
            </div>
          )}
        </form>
      </div>
    </BillDialogLayer>
  );
}
