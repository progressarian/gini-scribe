import { Clock, CreditCard, HandCoins, IndianRupee, Users } from "lucide-react";
import {
  DUE_LABEL,
  PAY_LATER_CREDIT_LABEL,
  PAY_LATER_RECEIVED_LABEL,
  UPI_APP_UNKNOWN,
  upiAppText,
} from "../../../../../shared/billingVocab.js";
import { count, money } from "../../dashboard/dashboardText";
import { SHIFT_MODE_LABEL } from "../lineText";
import { MODE_ICON } from "./modeIcons";

function Tile({ icon: Icon, label, value, notes = [], strong }) {
  return (
    <div className={`shc-tile${strong ? " shc-tile--net" : ""}`}>
      <dt>
        <span className="shc-icon">
          <Icon size={15} aria-hidden="true" />
        </span>
        {label}
      </dt>
      <dd className="shc-tile__value">{value}</dd>
      {notes.filter(Boolean).map((note) => (
        <dd key={note} className="shc-tile__note">
          {note}
        </dd>
      ))}
    </div>
  );
}

export default function CollectionTotals({ total }) {
  const modes = Object.entries(SHIFT_MODE_LABEL).filter(
    ([mode]) => mode !== "neft" || total.taken.neft || total.paid_back.neft,
  );
  const appNotes = total.upi_apps.map(
    ({ app, amount }) => `${upiAppText(app) ?? UPI_APP_UNKNOWN} ${money(amount)}`,
  );
  return (
    <dl className="shc-tiles" aria-label="Collection totals">
      <Tile
        strong
        icon={IndianRupee}
        label="Net collected"
        value={money(total.net)}
        notes={[
          total.refunded
            ? `after ${money(total.refunded)} refunds (${count(total.refunds)})`
            : "no refunds paid back",
        ]}
      />
      {modes.map(([mode, label]) => (
        <Tile
          key={mode}
          icon={MODE_ICON[mode]}
          label={label}
          value={money(total.taken[mode] - total.paid_back[mode])}
          notes={[
            total.paid_back[mode]
              ? `${money(total.taken[mode])} taken − ${money(total.paid_back[mode])} paid back`
              : null,
            ...(mode === "upi" ? appNotes : []),
          ]}
        />
      ))}
      <Tile
        icon={HandCoins}
        label={PAY_LATER_RECEIVED_LABEL}
        value={money(total.pay_later_received)}
        notes={["already in net collected"]}
      />
      <Tile
        icon={CreditCard}
        label={PAY_LATER_CREDIT_LABEL}
        value={money(total.pay_later_credit)}
        notes={["given as credit, still open"]}
      />
      <Tile
        icon={Clock}
        label={DUE_LABEL}
        value={money(total.due)}
        notes={["bills not finalised yet"]}
      />
      <Tile
        icon={Users}
        label="Patients"
        value={count(total.patients)}
        notes={[`${count(total.payments)} payment${total.payments === 1 ? "" : "s"}`]}
      />
    </dl>
  );
}
