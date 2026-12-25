import { useId, useState } from "react";
import {
  useCreateAppServiceOption,
  useUpdateAppServiceOption,
} from "../../queries/hooks/useAppServiceOptions";
import { requestErrorOf, rupees } from "./format";
import AppDialog, { AppField } from "./AppDialog";
import DiscountItemPicker from "./DiscountItemPicker";
import Dropdown from "../ui/Dropdown";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch";
import TextArea from "../ui/TextArea.jsx";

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
  parent_id: String((option ? option.parent_id : parentId) ?? ""),
  item: option?.service_item_id
    ? {
        id: option.service_item_id,
        name: option.item_name,
        code: option.item_code,
        base_price: option.item_price,
      }
    : null,
  is_active: option ? !!option.is_active : false,
});

function bodyOf(form, { inHouse, grouped }) {
  const group = grouped && form.plan === "group";
  return {
    name: form.name.trim(),
    description: textOrNull(form.description),
    plan: inHouse ? "single" : form.plan,
    sessions: inHouse || group ? null : numberOrNull(form.sessions),
    price: group ? null : numberOrNull(form.price),
    service_item_id: inHouse ? (form.item?.id ?? null) : null,
    parent_id: grouped && !group && form.parent_id !== "" ? Number(form.parent_id) : null,
    is_active: form.is_active,
  };
}

const PLAN_HINT = {
  group: "Holds other options",
  single: "Patient picks one date",
  package: "Patient picks start and end",
};

export default function AppServiceOptionForm({ service, option, parentId, groups = [], onClose }) {
  const editing = Boolean(option);
  const { inHouse, grouped } = service;
  const [initial] = useState(() => formOf(option, parentId));
  const [form, setForm] = useState(initial);
  const [picking, setPicking] = useState(!option);
  const [error, setError] = useState("");
  const create = useCreateAppServiceOption();
  const update = useUpdateAppServiceOption();
  const busy = create.isPending || update.isPending;
  const id = useId();
  const isGroup = grouped && form.plan === "group";
  const plans = (grouped ? ["group", "single", "package"] : ["single", "package"]).filter(
    (p) => p !== "package" || service.packages !== false,
  );

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const pick = (item) => {
    setPicking(false);
    setForm((f) => ({
      ...f,
      item,
      name: f.name.trim() && f.item ? f.name : item.name,
    }));
  };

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

  return (
    <AppDialog
      title={editing ? `Edit ${option.name}` : inHouse ? "Add a test" : "Add an option"}
      subtitle={service.label}
      error={error}
      dirty={form !== initial}
      busy={busy}
      ready={Boolean(ready)}
      submitLabel={editing ? "Save changes" : inHouse ? "Add test" : "Add option"}
      onSubmit={submit}
      onClose={() => onClose()}
    >
      {inHouse ? (
        <div className="app-dialog__block">
          {form.item ? <h3 className="app-dialog__label">Test in the billing master</h3> : null}
          {form.item ? (
            <div className="app-picked">
              <div className="app-picked__text">
                <strong>{form.item.name}</strong>
                <span>{form.item.code || "No code"}</span>
              </div>
              <div className="app-picked__price">
                {rupees(form.item.base_price)}
                <span>catalogue price</span>
              </div>
              {picking ? null : (
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini"
                  onClick={() => setPicking(true)}
                >
                  Change test
                </button>
              )}
            </div>
          ) : null}
          {picking ? (
            <DiscountItemPicker
              label={form.item ? "Find another test" : "Find the test in the billing master"}
              placeholder={
                service.id === "xray"
                  ? "Search by test name or code, e.g. chest"
                  : "Search by test name or code, e.g. ABI"
              }
              chosenIds={form.item ? [form.item.id] : []}
              onPick={pick}
            />
          ) : null}
        </div>
      ) : null}

      {!inHouse && service.plans !== false ? (
        <fieldset className="app-plans">
          <legend>Type</legend>
          <div className="app-plans__list">
            {plans.map((p) => (
              <label key={p} className="app-plans__item">
                <input
                  type="radio"
                  name={`${id}-plan`}
                  value={p}
                  checked={form.plan === p}
                  onChange={set("plan")}
                />
                <span>
                  <strong>{service.planLabels?.[p] ?? PLAN_LABEL[p]}</strong>
                  <small>{service.planHints?.[p] ?? PLAN_HINT[p]}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <AppField id={`${id}-name`} label="Name shown to the patient" required wide>
        <input
          id={`${id}-name`}
          className="jb-assign"
          maxLength={120}
          placeholder={service.namePlaceholder}
          value={form.name}
          onChange={set("name")}
          required
        />
      </AppField>

      {grouped && !isGroup ? (
        <AppField id={`${id}-parent`} label="Inside group">
          <Dropdown
            id={`${id}-parent`}
            value={form.parent_id}
            options={[
              { value: "", label: "No group" },
              ...groups
                .filter((g) => g.id !== option?.id)
                .map((g) => ({ value: String(g.id), label: g.name })),
            ]}
            onChange={(parent_id) => setForm((f) => ({ ...f, parent_id }))}
          />
        </AppField>
      ) : null}
      {!isGroup ? (
        <AppField
          id={`${id}-price`}
          label={inHouse ? "Price in the app (₹)" : "Price (₹)"}
          hint={
            inHouse
              ? "Every patient sees this price. Leave empty to use the catalogue price for the patient's category."
              : "Leave blank to show “Price on request”."
          }
          wide={inHouse}
        >
          <input
            id={`${id}-price`}
            className="jb-assign"
            type="number"
            min="0"
            max="1000000"
            step="0.01"
            placeholder={
              inHouse && form.item?.base_price != null
                ? `Catalogue price: ${rupees(form.item.base_price)}`
                : undefined
            }
            value={form.price}
            onChange={set("price")}
            aria-describedby={`${id}-price-hint`}
          />
        </AppField>
      ) : null}
      {!inHouse && form.plan === "package" ? (
        <AppField id={`${id}-sessions`} label="Sessions or days" hint="Shown to the patient.">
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
        </AppField>
      ) : null}

      <AppField id={`${id}-desc`} label="Details (optional)" wide>
        <TextArea
          id={`${id}-desc`}
          className="jb-assign"
          maxLength={300}
          rows={2}
          placeholder="e.g. Come fasting for 4 hours"
          value={form.description}
          onChange={set("description")}
        />
      </AppField>

      <div className="app-dialog__switch">
        <div className="info-tip-row">
          <strong>Show in the app</strong>
          <InfoTip label="showing it in the app">Patients can pick this when they book.</InfoTip>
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
