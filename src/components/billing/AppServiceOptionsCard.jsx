import { useState } from "react";
import { Pencil, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import {
  useAppServiceOptions,
  useDeleteAppServiceOption,
  useUpdateAppServiceOption,
} from "../../queries/hooks/useAppServiceOptions";
import { toast } from "../../stores/uiStore";
import AppServiceOptionForm, { PLAN_LABEL } from "./AppServiceOptionForm";
import { requestErrorOf, rupees } from "./format";

export const APP_SERVICES = {
  xray: {
    id: "xray",
    label: "X-ray",
    inHouse: true,
    namePlaceholder: "e.g. X-ray chest",
    about:
      "X-rays done at Gini. Patients pick the exact view when they request it, and see the billing master rate for their category.",
  },
  machine: {
    id: "machine",
    label: "Machine tests",
    inHouse: true,
    namePlaceholder: "e.g. ABI",
    about:
      "Machine room tests done at Gini (ABI, VPT, Fundus, ECG, TMT…). Priced from the billing master for the patient's category.",
  },
  mri: {
    id: "mri",
    label: "MRI scan",
    plans: false,
    namePlaceholder: "e.g. MRI brain plain",
    about:
      "MRI types patients can ask for. Done with a partner, so the team calls to confirm. Price is optional.",
  },
  ct: {
    id: "ct",
    label: "CT scan",
    plans: false,
    namePlaceholder: "e.g. CT chest (HRCT)",
    about:
      "CT types patients can ask for. Done with a partner, so the team calls to confirm. Price is optional.",
  },
  physio: {
    id: "physio",
    label: "Physiotherapy",
    namePlaceholder: "e.g. 10-session package",
    about:
      "One-day sessions and packages. For a package the patient picks a start and an end date.",
  },
  homecare: {
    id: "homecare",
    label: "Home care",
    grouped: true,
    namePlaceholder: "e.g. Injection",
    about:
      "Groups such as MO at home and Nursing at home, each with the options inside them (Injection, Patient care…). Each option can be one day or a package.",
  },
};

const priceText = (o, inHouse) =>
  inHouse
    ? o.item_price == null
      ? "—"
      : `${rupees(o.item_price)} base`
    : o.plan === "group"
      ? "—"
      : o.price == null
        ? "On request"
        : rupees(o.price);

function OptionRow({ service, option, child, onEdit, onAdd }) {
  const [confirming, setConfirming] = useState(false);
  const update = useUpdateAppServiceOption();
  const remove = useDeleteAppServiceOption();
  const attempt = async (work, message, fallback) => {
    try {
      await work();
      toast(message, "success");
    } catch (err) {
      toast(requestErrorOf(err, fallback), "error", 7000);
    }
  };
  const group = option.plan === "group";
  const itemOff = service.inHouse && option.item_active === false;
  return (
    <tr className={option.is_active && !itemOff ? "" : "fset__row--off"}>
      <td data-label={service.inHouse ? "Test" : "Option"}>
        <strong>
          {child ? <span aria-hidden="true">↳ </span> : null}
          {option.name}
        </strong>
        {option.description ? <div className="flow-muted">{option.description}</div> : null}
        {service.inHouse && option.item_name && option.item_name !== option.name ? (
          <div className="flow-muted">Billed as {option.item_name}</div>
        ) : null}
      </td>
      {service.inHouse ? (
        <td data-label="Code" className="disc-cell">
          {option.item_code || "—"}
        </td>
      ) : service.plans === false ? null : (
        <td data-label="Type" className="disc-cell">
          {PLAN_LABEL[option.plan]}
          {option.plan === "package" && option.sessions ? ` · ${option.sessions} sessions` : ""}
        </td>
      )}
      <td data-label="Price" className="disc-value">
        {priceText(option, service.inHouse)}
      </td>
      <td data-label="Order">{option.sort_order}</td>
      <td data-label="Status">
        <span className={`bill-status disc-status--${option.is_active && !itemOff ? "on" : "off"}`}>
          {itemOff ? "Item off in master" : option.is_active ? "Active" : "Inactive"}
        </span>
      </td>
      <td data-label="" className="bill-items__actions">
        {confirming ? (
          <span role="group" className="disc-confirm" aria-label={`Delete ${option.name}?`}>
            <button
              type="button"
              className="flow-btn flow-btn-red flow-btn-mini"
              disabled={remove.isPending}
              onClick={() => {
                setConfirming(false);
                attempt(
                  () => remove.mutateAsync(option.id),
                  `Deleted ${option.name}`,
                  "Could not delete it",
                );
              }}
            >
              Confirm delete
            </button>
            <button
              type="button"
              className="flow-btn flow-btn-ghost flow-btn-mini"
              autoFocus
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </span>
        ) : (
          <>
            {group ? (
              <button
                type="button"
                className="bill-icon-btn"
                aria-label={`Add an option under ${option.name}`}
                title="Add an option inside"
                onClick={onAdd}
              >
                <Plus size={15} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="bill-icon-btn"
              aria-label={`Edit ${option.name}`}
              title="Edit"
              onClick={onEdit}
            >
              <Pencil size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="bill-icon-btn"
              aria-label={`${option.is_active ? "Deactivate" : "Activate"} ${option.name}`}
              title={option.is_active ? "Deactivate" : "Activate"}
              disabled={update.isPending}
              onClick={() =>
                attempt(
                  () => update.mutateAsync({ id: option.id, is_active: !option.is_active }),
                  `${option.name} ${option.is_active ? "deactivated" : "activated"}`,
                  "Could not change it",
                )
              }
            >
              {option.is_active ? (
                <PowerOff size={15} aria-hidden="true" />
              ) : (
                <Power size={15} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="bill-icon-btn bill-icon-btn--danger"
              aria-label={`Delete ${option.name}`}
              title={group ? "Delete the group and everything in it" : "Delete"}
              onClick={() => setConfirming(true)}
            >
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </>
        )}
      </td>
    </tr>
  );
}

// Top-level rows in order, each group followed by what sits inside it.
function ordered(options) {
  const top = options.filter((o) => o.parent_id == null);
  return top.flatMap((o) => [
    { option: o, child: false },
    ...options.filter((c) => c.parent_id === o.id).map((c) => ({ option: c, child: true })),
  ]);
}

export default function AppServiceOptionsCard({ serviceId }) {
  const service = APP_SERVICES[serviceId];
  const [editing, setEditing] = useState(null);
  const { data = [], isLoading, isError } = useAppServiceOptions();
  const options = data.filter((o) => o.service_id === serviceId);
  const groups = options.filter((o) => o.plan === "group");
  const rows = ordered(options);
  const close = (message) => {
    setEditing(null);
    if (message) toast(message, "success");
  };
  const typeColumn = !service.inHouse && service.plans !== false;

  return (
    <>
      <div className="flow-card bill-stack">
        <div className="fset__cardhead">
          <h2 className="flow-sec-title">{service.label}</h2>
          <span className="fset__count">{options.length}</span>
          <button
            type="button"
            className="flow-btn flow-btn-primary flow-btn-mini bill-tree__headbtn"
            onClick={() => setEditing({ option: null })}
          >
            {service.inHouse
              ? "+ Add test"
              : service.grouped
                ? "+ New group or option"
                : "+ New option"}
          </button>
        </div>
        <div className="fset__cardsub">
          {service.about} Patients see only active rows in the MyHealth Genie app.
        </div>
        {isLoading ? (
          <div className="fset__cardsub">Loading…</div>
        ) : isError ? (
          <div className="fset__cardsub">Could not load the list.</div>
        ) : rows.length ? (
          <div className="fset__scroll fset__scroll--wide disc-list app-services__list">
            <table className="flow-table" aria-label={`${service.label} options`}>
              <thead>
                <tr>
                  <th>{service.inHouse ? "Test" : "Option"}</th>
                  {service.inHouse ? <th>Code</th> : typeColumn ? <th>Type</th> : null}
                  <th>Price</th>
                  <th>Order</th>
                  <th>Status</th>
                  <th className="bill-items__actions-head">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ option, child }) => (
                  <OptionRow
                    key={option.id}
                    service={service}
                    option={option}
                    child={child}
                    onEdit={() => setEditing({ option })}
                    onAdd={() => setEditing({ option: null, parentId: option.id })}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="fset__cardsub">Nothing listed yet — add the first one.</div>
        )}
      </div>
      {editing ? (
        <AppServiceOptionForm
          key={editing.option?.id ?? `new-${editing.parentId ?? ""}`}
          service={service}
          option={editing.option}
          parentId={editing.parentId}
          groups={groups}
          onClose={close}
        />
      ) : null}
    </>
  );
}
