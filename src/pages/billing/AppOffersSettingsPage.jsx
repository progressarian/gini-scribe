import { useState } from "react";
import { Pencil, Power, PowerOff, Trash2 } from "lucide-react";
import {
  useAppOffers,
  useDeleteAppOffer,
  useUpdateAppOffer,
} from "../../queries/hooks/useAppOffers";
import { toast } from "../../stores/uiStore";
import AppOfferForm, { RULE_LABEL } from "../../components/billing/AppOfferForm";
import { requestErrorOf } from "../../components/billing/format";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./discounts.css";
import "./appOffers.css";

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
  o.valid_from || o.valid_to ? `${o.valid_from ?? "…"} → ${o.valid_to ?? "…"}` : "Any date";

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
      <td data-label="Status">
        <span className={`bill-status disc-status--${offer.is_active ? "on" : "off"}`}>
          {offer.is_active ? "Active" : "Inactive"}
        </span>
      </td>
      <td data-label="" className="bill-items__actions">
        {confirming ? (
          <span role="group" className="disc-confirm" aria-label={`Delete offer ${offer.title}?`}>
            <button
              type="button"
              className="flow-btn flow-btn-red flow-btn-mini"
              disabled={remove.isPending}
              onClick={() => {
                setConfirming(false);
                attempt(
                  () => remove.mutateAsync(offer.id),
                  `Deleted offer ${offer.title}`,
                  "Could not delete the offer",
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
              className="bill-icon-btn"
              aria-label={`${offer.is_active ? "Deactivate" : "Activate"} offer ${offer.title}`}
              title={offer.is_active ? "Deactivate" : "Activate"}
              disabled={update.isPending}
              onClick={() =>
                attempt(
                  () => update.mutateAsync({ id: offer.id, is_active: !offer.is_active }),
                  `Offer ${offer.title} ${offer.is_active ? "deactivated" : "activated"}`,
                  "Could not change the offer",
                )
              }
            >
              {offer.is_active ? (
                <PowerOff size={15} aria-hidden="true" />
              ) : (
                <Power size={15} aria-hidden="true" />
              )}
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
          </>
        )}
      </td>
    </tr>
  );
}

export default function AppOffersSettingsPage() {
  const [editing, setEditing] = useState(null);
  const { data: offers = [], isLoading, isError } = useAppOffers();
  const close = (message) => {
    setEditing(null);
    if (message) toast(message, "success");
  };

  return (
    <div className="flow-root fset bill-ui disc-page app-offers">
      <div className="flow-card bill-stack">
        <div className="fset__cardhead">
          <h2 className="flow-sec-title">App offers</h2>
          <span className="fset__count">{offers.length}</span>
          <button
            type="button"
            className="flow-btn flow-btn-primary flow-btn-mini bill-tree__headbtn"
            onClick={() => setEditing("new")}
          >
            + New offer
          </button>
        </div>
        <div className="fset__cardsub">
          Discounts patients see on the MyHealth Genie app when they book lab tests before their
          visit. Only the single best offer applies to a booking — offers never stack. These do not
          change counter bills.
        </div>
        {isLoading ? (
          <div className="fset__cardsub">Loading…</div>
        ) : isError ? (
          <div className="fset__cardsub">Could not load the offers.</div>
        ) : offers.length ? (
          <div className="fset__scroll fset__scroll--wide disc-list">
            <table className="flow-table" aria-label="App offers">
              <thead>
                <tr>
                  <th>Offer</th>
                  <th>Value</th>
                  <th>When</th>
                  <th>Categories</th>
                  <th>Dates</th>
                  <th>Priority</th>
                  <th>Status</th>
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
          <div className="fset__cardsub">No offers yet — add one to start.</div>
        )}
      </div>
      {editing ? (
        <AppOfferForm
          key={editing === "new" ? "new" : editing.id}
          offer={editing === "new" ? null : editing}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
