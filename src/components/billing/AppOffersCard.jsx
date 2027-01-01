import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import {
  useAppOffers,
  useDeleteAppOffer,
  useUpdateAppOffer,
} from "../../queries/hooks/useAppOffers";
import { toast } from "../../stores/uiStore";
import AppOfferForm, { RULE_LABEL } from "./AppOfferForm";
import AppDeleteDialog from "./AppDeleteDialog";
import { AppListEmpty, AppListError, AppListSkeleton } from "./AppListStates";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch";
import { requestErrorOf } from "./format";
import { formatDate } from "../../../shared/dateFormat.js";
import TableLoading from "../ui/TableLoading";

const valueText = (o) =>
  o.kind === "percent" ? `${Number(o.value)}% off` : `₹${Number(o.value)} off`;

function whenText(o) {
  if (o.rule !== "days_before_appointment") return RULE_LABEL[o.rule];
  const min = o.min_days_before ?? 0;
  if (o.max_days_before == null) return `${min}+ days before the visit`;
  if (min === o.max_days_before) return min === 0 ? "On the visit day" : `${min} days before`;
  return `${min}–${o.max_days_before} days before the visit`;
}

const datesText = (o) =>
  o.valid_from || o.valid_to
    ? `${formatDate(o.valid_from) || "…"} → ${formatDate(o.valid_to) || "…"}`
    : "Any date";

function OfferRow({ offer, onEdit }) {
  const [confirming, setConfirming] = useState(false);
  const update = useUpdateAppOffer();
  const remove = useDeleteAppOffer();
  const attempt = async (work, message, fallback) => {
    try {
      await work();
      toast(message, "success");
    } catch (err) {
      toast(requestErrorOf(err, fallback), "error", 7000);
    }
  };
  return (
    <tr className={offer.is_active ? "" : "fset__row--off"}>
      <td data-label="Offer">
        <strong>{offer.title}</strong>
        {offer.banner_text ? <div className="flow-muted">{offer.banner_text}</div> : null}
      </td>
      <td data-label="Value" className="disc-value">
        {valueText(offer)}
      </td>
      <td data-label="When" className="disc-cell">
        {whenText(offer)}
      </td>
      <td data-label="Categories" className="disc-cell">
        {offer.scheme_codes?.length ? offer.scheme_codes.join(", ") : "All"}
      </td>
      <td data-label="Dates" className="disc-dates">
        {datesText(offer)}
      </td>
      <td data-label="Priority">{offer.priority}</td>
      <td data-label="Show in app">
        <ToggleSwitch
          className="app-switch"
          checked={offer.is_active}
          label={update.isPending ? "Saving…" : offer.is_active ? "On" : "Off"}
          hint={`Show ${offer.title} in the app`}
          disabled={update.isPending}
          onChange={(on) =>
            attempt(
              () => update.mutateAsync({ id: offer.id, is_active: on }),
              on ? `${offer.title} is now in the app` : `${offer.title} is hidden from the app`,
              "Could not change the offer",
            )
          }
        />
      </td>
      <td data-label="" className="bill-items__actions">
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`Edit offer ${offer.title}`}
          title="Edit"
          onClick={onEdit}
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="bill-icon-btn bill-icon-btn--danger"
          aria-label={`Delete offer ${offer.title}`}
          title="Delete"
          onClick={() => setConfirming(true)}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
        {confirming ? (
          <AppDeleteDialog
            title="Delete this offer?"
            subtitle={offer.title}
            onClose={() => setConfirming(false)}
            onDelete={() => remove.mutateAsync(offer.id)}
            busy={remove.isPending}
            done={`Deleted offer ${offer.title}`}
          >
            Patients will no longer get it on new bookings. To hide it for now, switch it off
            instead.
          </AppDeleteDialog>
        ) : null}
      </td>
    </tr>
  );
}

export default function AppOffersCard() {
  const [editing, setEditing] = useState(null);
  const { data: offers = [], isLoading, isFetching, isError, refetch } = useAppOffers();
  const close = (message) => {
    setEditing(null);
    if (message) toast(message, "success");
  };

  return (
    <>
      <div className="flow-card bill-stack">
        <div className="fset__cardhead">
          <h2 className="flow-sec-title">Booking offers</h2>
          <InfoTip label="booking offers">
            Discounts patients see on the MyHealth Genie app when they book lab tests before their
            visit. Only the single best offer applies to a booking — offers never stack. These do
            not change counter bills.
          </InfoTip>
          <span className="fset__count">{offers.length}</span>
          <button
            type="button"
            className="flow-btn flow-btn-primary bill-tree__headbtn"
            onClick={() => setEditing("new")}
          >
            <Plus size={14} aria-hidden="true" /> Add offer
          </button>
        </div>
        {isLoading ? (
          <AppListSkeleton />
        ) : isError ? (
          <AppListError what="the offers" onRetry={refetch} />
        ) : offers.length ? (
          <div className="fset__scroll fset__scroll--wide disc-list">
            <TableLoading loading={isFetching} />
            <table className="flow-table" aria-label="App offers">
              <thead>
                <tr>
                  <th>Offer</th>
                  <th>Value</th>
                  <th>When</th>
                  <th>Categories</th>
                  <th>Dates</th>
                  <th>Priority</th>
                  <th>Show in app</th>
                  <th className="bill-items__actions-head">Actions</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((offer) => (
                  <OfferRow key={offer.id} offer={offer} onEdit={() => setEditing(offer)} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <AppListEmpty title="No offers yet">Add one to give patients a discount.</AppListEmpty>
        )}
      </div>
      {editing ? (
        <AppOfferForm
          key={editing === "new" ? "new" : editing.id}
          offer={editing === "new" ? null : editing}
          onClose={close}
        />
      ) : null}
    </>
  );
}
