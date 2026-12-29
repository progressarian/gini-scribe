import { Clock, CreditCard, HandCoins, IndianRupee, PiggyBank, Users } from "lucide-react";
import {
  DEPOSITS_HINT,
  DEPOSITS_LABEL,
  DUE_HINT,
  DUE_LABEL,
  PAY_LATER_CREDIT_HINT,
  PAY_LATER_CREDIT_LABEL,
  PAY_LATER_RECEIVED_HINT,
  PAY_LATER_RECEIVED_LABEL,
  UPI_APP_UNKNOWN,
  upiAppText,
} from "../../../../../shared/billingVocab.js";
import { count, money } from "../../dashboard/dashboardText";
import { SHIFT_MODE_LABEL } from "../lineText";
import { MODE_ICON } from "./modeIcons";

export function Tile({ icon: Icon, label, value, notes = [], strong, empty, title }) {
  const look = strong ? " shc-tile--net" : empty ? " shc-tile--empty" : "";
  return (
    <div className={`shc-tile${look}`} title={title}>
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
    <div role="group" aria-label="Collection totals">
      <dl className="shc-tiles" aria-label="Money collected">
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
      </dl>
      <dl className="shc-tiles shc-tiles--more" aria-label="Deposits, pay later and dues">
        <Tile
          icon={PiggyBank}
          label={`${DEPOSITS_LABEL} taken`}
          title={DEPOSITS_HINT}
          value={money(total.deposits_taken)}
          empty={!total.deposits_taken && !total.deposits_used && !total.kept_as_deposit}
          notes={[
            "included in net",
            total.deposits_used
              ? `${money(total.deposits_used)} of bills paid from deposits`
              : null,
            total.kept_as_deposit
              ? `${money(total.kept_as_deposit)} of refunds kept as deposit`
              : null,
          ]}
        />
        <Tile
          icon={HandCoins}
          label={PAY_LATER_RECEIVED_LABEL}
          value={money(total.pay_later_received)}
          title={PAY_LATER_RECEIVED_HINT}
          empty={!total.pay_later_received}
          notes={["included in net"]}
        />
        <Tile
          icon={CreditCard}
          label={PAY_LATER_CREDIT_LABEL}
          value={money(total.pay_later_credit)}
          title={PAY_LATER_CREDIT_HINT}
          empty={!total.pay_later_credit}
          notes={["given as credit, still open"]}
        />
        <Tile
          icon={Clock}
          label={DUE_LABEL}
          value={money(total.due)}
          title={DUE_HINT}
          empty={!total.due}
          notes={["bills not finalised yet"]}
        />
        <Tile
          icon={Users}
          label="Patients"
          value={count(total.patients)}
          notes={[`${count(total.payments)} payment${total.payments === 1 ? "" : "s"}`]}
        />
      </dl>
    </div>
  );
}
