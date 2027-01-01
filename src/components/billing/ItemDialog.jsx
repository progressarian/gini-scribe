import { cloneElement, useId, useState } from "react";
import { useCreateBillingItem, useUpdateBillingItem } from "../../queries/hooks/useBillingMaster";
import { codeTyped, digitsTyped, errorOf, moneyTyped } from "./format";
import useDialog from "./useDialog";
import Checkbox from "../ui/Checkbox";
import Dropdown from "../ui/Dropdown";
import InfoTip from "../ui/InfoTip";
import BillDialogLayer from "./BillDialogLayer";
import AlsoBilledAs from "./AlsoBilledAs";
import {
  FOLLOW_UP_WINDOW_MAX_DAYS,
  FOLLOW_UP_WITHIN_DAYS,
  RECENT_FOLLOW_UP,
} from "../../../shared/billingVocab";
import { doctorLabel } from "../../../shared/labOnly.js";

function Option({ label, hint, checked, onChange }) {
  return (
    <div className="bill-item__opt">
      <label className="fset__check">
        <Checkbox checked={checked} onChange={onChange} />
        {label}
      </label>
      {hint ? <InfoTip label={label}>{hint}</InfoTip> : null}
    </div>
  );
}

function Field({ label, hint, className = "", children }) {
  const id = useId();
  return (
    <div className={`fset__field ${className}`.trim()}>
      <div className="bill-item__label">
        <label id={`${id}-label`} htmlFor={id}>
          {label}
        </label>
        {hint ? <InfoTip label={label}>{hint}</InfoTip> : null}
      </div>
      {cloneElement(children, { id })}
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
  allow_quantity: item?.allow_quantity ?? true,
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

const counted = (n) => `${n} uncollected ${n === 1 ? "order" : "orders"}`;

const savedMessage = (name, lab) => {
  if (!lab) return `Saved ${name}`;
  const removed = lab.removed ? `, ${counted(lab.removed)} taken off today's lab list` : "";
  const kept = lab.kept ? `, ${lab.kept} already in progress kept in the lab` : "";
  return `Saved ${name} as a billing charge${removed}${kept}`;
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
  const linkedTest = choices?.tests?.find((t) => t.id === item?.test_catalog_id);
  const leavesLab = item?.kind === "test" && form.kind !== "test" && linkedTest?.category === "lab";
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

  const pick = (key) => (value) => setForm({ ...form, [key]: value });

  const setNoCharge = (checked) =>
    setForm({
      ...form,
      no_charge: checked,
      ...(checked ? { base_price: "0", price_per_patient: false } : {}),
    });

  const missing = () => {
    if (!consultation && !form.subgroup_id) return "Choose a subgroup";
    if (consultation && !form.visit_type) return "Choose a visit type";
    if (form.kind === "test" && !form.test_catalog_id) return "Choose a catalogue test";
    return "";
  };

  const before = editing ? payloadOf(formOf(item)) : null;
  const priceChanged =
    editing &&
    form.base_price.trim() !== "" &&
    !same("base_price", form.base_price, item.base_price);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const gap = missing();
    if (gap) return setError(gap);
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
      const saved = await update.mutateAsync({ id: item.id, ...changes });
      return onClose(savedMessage(payload.name, saved.lab));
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
    (choices?.consultants ?? []).map((d) => ({ id: d.id, label: doctorLabel(d.name) })),
    item?.doctor_id,
    () => ({
      id: item.doctor_id,
      label: `${doctorLabel(item.doctor_name) ?? "Doctor"} (inactive)`,
    }),
  );

  const choice = ({ id, label }) => ({ value: String(id), label });
  const subgroupOptions = [
    { value: "", label: "Choose a subgroup" },
    ...groups.flatMap((g) =>
      g.subgroups
        .filter((sub) => sub.is_active || String(sub.id) === form.subgroup_id)
        .map((sub) => ({ value: String(sub.id), label: sub.name, group: g.name })),
    ),
  ];
  const kindOptions = (choices?.kinds ?? [form.kind]).map((k) => ({
    value: k,
    label: k.charAt(0).toUpperCase() + k.slice(1),
  }));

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
                <Dropdown
                  value={form.subgroup_id}
                  options={subgroupOptions}
                  onChange={pick("subgroup_id")}
                />
              </Field>
            )}
            <Field label="Kind" className={consultation ? "bill-item__span4" : "bill-item__span2"}>
              <Dropdown value={form.kind} options={kindOptions} onChange={pick("kind")} />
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
              <Dropdown
                value={form.tax_code_id}
                options={[{ value: "", label: "No tax" }, ...taxOptions.map(choice)]}
                onChange={pick("tax_code_id")}
              />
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
            <Option
              label="Quantity can be more than 1"
              hint="The counter can bill several of this item on one line. Leave Max quantity blank for no limit."
              checked={form.allow_quantity}
              onChange={pick("allow_quantity")}
            />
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
              <Option
                label="Price includes tax"
                checked={form.price_includes_tax}
                onChange={pick("price_includes_tax")}
              />
            ) : null}
            <Option
              label="No charge"
              hint="Always billed at ₹0; a HealthRay bill price is never copied."
              checked={form.no_charge}
              onChange={setNoCharge}
            />
            {FIXED_PRICE_KINDS.includes(form.kind) || form.no_charge ? null : (
              <Option
                label="Price decided per patient"
                hint="Whoever adds it for a patient enters the price."
                checked={form.price_per_patient}
                onChange={pick("price_per_patient")}
              />
            )}
            {form.kind === "test" ? (
              <Option
                label="Outsourced test"
                hint="The sample is sent to an outside lab."
                checked={form.is_outsourced}
                onChange={pick("is_outsourced")}
              />
            ) : null}
          </div>

          {form.kind === "consultation" ? (
            <>
              <h3 className="bill-item__section">Consultation</h3>
              <div className="bill-form">
                <Field label="Consultant" className="bill-item__span2">
                  <Dropdown
                    value={form.doctor_id}
                    options={[
                      { value: "", label: "Hospital default (any consultant)" },
                      ...consultants.map(choice),
                    ]}
                    onChange={pick("doctor_id")}
                  />
                </Field>
                <Field label="Visit type" className="bill-item__span2">
                  <Dropdown
                    value={form.visit_type}
                    options={[
                      { value: "", label: "Choose a visit type" },
                      ...(choices?.visitTypes ?? []).map((v) => ({ value: v, label: v })),
                    ]}
                    onChange={pick("visit_type")}
                  />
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
                  <Dropdown
                    value={form.test_catalog_id}
                    options={[{ value: "", label: "Choose a test" }, ...tests.map(choice)]}
                    onChange={pick("test_catalog_id")}
                  />
                </Field>
              </div>
              {editing && item.kind === "test" ? <AlsoBilledAs item={item} /> : null}
            </>
          ) : null}

          {leavesLab ? (
            <p className="bill-dialog__warn" role="status">
              Saving takes {item.name} out of the lab: doctors can no longer order it, and today's
              orders with no sample collected yet drop it. Collected samples and charges already on
              bills stay.
            </p>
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
