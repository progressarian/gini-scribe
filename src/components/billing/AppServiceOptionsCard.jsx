import { useState } from "react";
import { ChevronDown, ChevronUp, GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import {
  useAppServiceOptions,
  useDeleteAppServiceOption,
  useReorderAppServiceOptions,
  useUpdateAppServiceOption,
} from "../../queries/hooks/useAppServiceOptions";
import useSortableRows from "../../hooks/useSortableRows";
import { toast } from "../../stores/uiStore";
import AppServiceOptionForm, { PLAN_LABEL } from "./AppServiceOptionForm";
import AppDeleteDialog from "./AppDeleteDialog";
import InfoTip from "../ui/InfoTip.jsx";
import { AppListEmpty, AppListError, AppListSkeleton } from "./AppListStates";
import ToggleSwitch from "../ui/ToggleSwitch";
import { requestErrorOf, rupees } from "./format";

// A service may rename the plan types for its own list (planLabels, planHints)
// and drop packages (packages: false). "doctor" uses both: its groups are
// departments and its options are doctors, booked for one day.
export const APP_SERVICES = {
  doctor: {
    id: "doctor",
    label: "Doctors",
    grouped: true,
    packages: false,
    addLabel: "Add department or doctor",
    planLabels: { group: "Department", single: "Doctor" },
    planHints: { group: "Holds its doctors", single: "Patient asks for this doctor" },
    namePlaceholder: "e.g. Dr. Beant Kaur",
    about:
      "Consult a doctor in the app. Departments hold their doctors; the patient picks a department, then the doctor, and the request on Desk requests names that doctor. Put the qualification in Details. Price is optional.",
  },
  xray: {
    id: "xray",
    label: "X-ray",
    inHouse: true,
    namePlaceholder: "e.g. X-ray chest",
    about:
      "X-rays done at Gini. Patients pick the exact view when they request it. They see the catalogue price for their category, unless you set an app price.",
  },
  machine: {
    id: "machine",
    label: "Machine tests",
    inHouse: true,
    namePlaceholder: "e.g. ABI",
    about:
      "Machine room tests done at Gini (ABI, VPT, Fundus, ECG, TMT…). Patients see the catalogue price for their category, unless you set an app price.",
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
    ? o.price != null
      ? rupees(o.price)
      : o.item_price == null
        ? "—"
        : rupees(o.item_price)
    : o.plan === "group"
      ? "—"
      : o.price == null
        ? "On request"
        : rupees(o.price);

function OptionRow({ service, option, child, hiddenByGroup, kids = [], drag, onEdit, onAdd }) {
  const [confirming, setConfirming] = useState(false);
  const update = useUpdateAppServiceOption();
  const remove = useDeleteAppServiceOption();
  const group = option.plan === "group";
  const itemOff = service.inHouse && option.item_active === false;
  const shown = option.is_active && !itemOff && !hiddenByGroup;
  const note = itemOff
    ? "Hidden: switched off in the billing master"
    : option.is_active && hiddenByGroup
      ? "Hidden: its group is off"
      : null;

  const toggle = async (on) => {
    try {
      await update.mutateAsync({ id: option.id, is_active: on });
      toast(
        on ? `${option.name} is switched on` : `${option.name} is hidden from the app`,
        "success",
      );
    } catch (err) {
      toast(requestErrorOf(err, "Could not change it"), "error", 7000);
    }
  };

  return (
    <tr
      {...drag.row}
      className={`app-row${group ? " app-row--group" : ""}${child ? " app-row--child" : ""}${
        shown ? "" : " app-row--off"
      } ${drag.row.className}`}
    >
      <td data-label={service.inHouse ? "Test" : "Option"}>
        <div className="app-row__name">
          {drag.enabled ? (
            <span className="app-row__order">
              <GripVertical className="app-row__grip" size={16} aria-hidden="true" />
              <span className="app-row__moves">
                <button
                  type="button"
                  aria-label={`Move ${option.name} up`}
                  disabled={!drag.onUp}
                  onClick={drag.onUp}
                >
                  <ChevronUp size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${option.name} down`}
                  disabled={!drag.onDown}
                  onClick={drag.onDown}
                >
                  <ChevronDown size={13} aria-hidden="true" />
                </button>
              </span>
            </span>
          ) : child ? (
            <span className="app-row__order app-row__order--none" aria-hidden="true" />
          ) : null}
          <div className="app-row__text">
            <strong>{option.name}</strong>
            {option.description ? <div className="flow-muted">{option.description}</div> : null}
            {service.inHouse && option.item_name && option.item_name !== option.name ? (
              <div className="flow-muted">Billed as {option.item_name}</div>
            ) : null}
            {note ? <div className="app-row__note">{note}</div> : null}
          </div>
        </div>
      </td>
      {service.inHouse ? (
        <td data-label="Code">
          <span className="app-row__code">{option.item_code || "—"}</span>
        </td>
      ) : service.plans === false ? null : (
        <td data-label="Type" className="disc-cell">
          {group ? (
            `Group · ${kids.length} ${kids.length === 1 ? "option" : "options"}`
          ) : (
            <span className={`bill-status app-plan--${option.plan}`}>
              {service.planLabels?.[option.plan] ?? PLAN_LABEL[option.plan]}
              {option.plan === "package" && option.sessions ? ` · ${option.sessions} sessions` : ""}
            </span>
          )}
        </td>
      )}
      <td data-label="Price" className="disc-value app-row__price">
        {priceText(option, service.inHouse)}
        {service.inHouse ? (
          <div className="flow-muted app-row__source">
            {option.price != null
              ? `Catalogue ${option.item_price == null ? "—" : rupees(option.item_price)}`
              : "Catalogue price"}
          </div>
        ) : null}
      </td>
      <td data-label="Show in app">
        <ToggleSwitch
          className="app-switch"
          checked={option.is_active}
          label={update.isPending ? "Saving…" : option.is_active ? "On" : "Off"}
          hint={`Show ${option.name} in the app`}
          disabled={update.isPending}
          onChange={toggle}
        />
      </td>
      <td data-label="" className="bill-items__actions">
        {group ? (
          <button
            type="button"
            className="bill-icon-btn"
            aria-label={`Add an option under ${option.name}`}
            title="Add an option inside"
            onClick={onAdd}
          >
            <Plus size={16} aria-hidden="true" />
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
          className="bill-icon-btn bill-icon-btn--danger"
          aria-label={`Delete ${option.name}`}
          title="Delete"
          onClick={() => setConfirming(true)}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
        {confirming ? (
          <AppDeleteDialog
            title={group ? "Delete this group?" : "Delete this option?"}
            subtitle={option.name}
            onClose={() => setConfirming(false)}
            onDelete={() => remove.mutateAsync(option.id)}
            busy={remove.isPending}
            done={`Deleted ${option.name}`}
          >
            {kids.length
              ? `This also deletes what is inside it: ${kids.map((c) => c.name).join(", ")}. `
              : ""}
            Requests patients already sent keep their name and price. To hide it for now, switch it
            off instead.
          </AppDeleteDialog>
        ) : null}
      </td>
    </tr>
  );
}

// One draggable list: the top level of a service, or the options of one group.
function useOrder(serviceId, parentId, items, onSaved) {
  const reorder = useReorderAppServiceOptions();
  const enabled = items.length > 1;
  const ready = enabled && !reorder.isPending;
  const move = async (from, to) => {
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    try {
      await reorder.mutateAsync({
        service_id: serviceId,
        parent_id: parentId,
        ids: next.map((o) => o.id),
      });
      onSaved(`${moved.name} moved to position ${to + 1} of ${next.length}`);
      toast(`Order saved: ${moved.name} is now number ${to + 1}`, "success");
    } catch (err) {
      toast(requestErrorOf(err, "Could not save the order"), "error", 7000);
    }
  };
  const sortable = useSortableRows(
    items.map((o) => o.id),
    (_id, _to, from, to) => move(from, to),
    ready,
  );
  const stateOf = (index) => {
    const state = sortable.rowState(index);
    return {
      ref: sortable.rowRef(items[index].id),
      style: state.style,
      className: `${sortable.sorting ? "is-sorting" : ""}${
        state.lifted || state.pressed ? " is-lifted" : ""
      }`,
    };
  };
  const controlsOf = (index) => ({
    enabled,
    onUp: ready && index > 0 ? () => move(index, index - 1) : undefined,
    onDown: ready && index < items.length - 1 ? () => move(index, index + 1) : undefined,
  });
  const pressOf = (index) => (enabled ? sortable.onPointerDown(items[index].id) : undefined);
  return { stateOf, controlsOf, pressOf };
}

// A top-level row with whatever sits inside it. It is one <tbody>, so dragging
// a group carries its options along; the options sort only among themselves.
function OptionBlock({ service, option, kids, block, controls, onPress, onSaved, onEdit }) {
  const order = useOrder(service.id, option.id, kids, onSaved);
  return (
    <tbody ref={block.ref} style={block.style} className={`app-block ${block.className}`}>
      <OptionRow
        service={service}
        option={option}
        kids={kids}
        drag={{
          ...controls,
          row: {
            onPointerDown: onPress,
            className: controls.enabled ? "is-draggable" : "",
          },
        }}
        onEdit={() => onEdit({ option })}
        onAdd={() => onEdit({ option: null, parentId: option.id })}
      />
      {kids.map((kid, index) => {
        const { className, ...state } = order.stateOf(index);
        const kidControls = order.controlsOf(index);
        return (
          <OptionRow
            key={kid.id}
            service={service}
            option={kid}
            child
            hiddenByGroup={!option.is_active}
            drag={{
              ...kidControls,
              row: {
                ...state,
                onPointerDown: order.pressOf(index),
                className: `${className}${kidControls.enabled ? " is-draggable" : ""}`,
              },
            }}
            onEdit={() => onEdit({ option: kid })}
          />
        );
      })}
    </tbody>
  );
}

export default function AppServiceOptionsCard({ serviceId }) {
  const service = APP_SERVICES[serviceId];
  const [editing, setEditing] = useState(null);
  const [moved, setMoved] = useState("");
  const { data = [], isLoading, isError, refetch } = useAppServiceOptions();
  const options = data.filter((o) => o.service_id === serviceId);
  const groups = options.filter((o) => o.plan === "group");
  const top = options.filter((o) => o.parent_id == null);
  const order = useOrder(serviceId, null, top, setMoved);
  const close = (message) => {
    setEditing(null);
    if (message) toast(message, "success");
  };
  const typeColumn = !service.inHouse && service.plans !== false;
  const addLabel =
    service.addLabel ??
    (service.inHouse ? "Add test" : service.grouped ? "Add group or option" : "Add option");

  return (
    <>
      <div className="flow-card bill-stack">
        <div className="fset__cardhead">
          <h2 className="flow-sec-title">{service.label}</h2>
          <InfoTip label={service.label}>
            {service.about}
            {options.length > 1 ? " Drag rows to set the order patients see." : ""}
          </InfoTip>
          <span className="fset__count">{options.length}</span>
          <button
            type="button"
            className="flow-btn flow-btn-primary bill-tree__headbtn"
            onClick={() => setEditing({ option: null })}
          >
            <Plus size={14} aria-hidden="true" /> {addLabel}
          </button>
        </div>
        {isLoading ? (
          <AppListSkeleton />
        ) : isError ? (
          <AppListError what="this list" onRetry={refetch} />
        ) : top.length ? (
          <div className="fset__scroll fset__scroll--wide disc-list app-services__list">
            <table className="flow-table" aria-label={`${service.label} options`}>
              <thead>
                <tr>
                  <th>{service.inHouse ? "Test" : "Option"}</th>
                  {service.inHouse ? <th>Code</th> : typeColumn ? <th>Type</th> : null}
                  <th className="app-row__price">{service.inHouse ? "Price in app" : "Price"}</th>
                  <th>Show in app</th>
                  <th className="bill-items__actions-head">Actions</th>
                </tr>
              </thead>
              {top.map((option, index) => (
                <OptionBlock
                  key={option.id}
                  service={service}
                  option={option}
                  kids={options.filter((o) => o.parent_id === option.id)}
                  block={order.stateOf(index)}
                  controls={order.controlsOf(index)}
                  onPress={order.pressOf(index)}
                  onSaved={setMoved}
                  onEdit={setEditing}
                />
              ))}
            </table>
          </div>
        ) : (
          <AppListEmpty title={`No ${service.label} options yet`}>
            Use “{addLabel}” to add the first one. Patients can request {service.label} without
            picking an option until then.
          </AppListEmpty>
        )}
        <p className="app-announce" aria-live="polite">
          {moved}
        </p>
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
