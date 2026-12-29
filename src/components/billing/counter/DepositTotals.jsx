import { IndianRupee, Lock, PiggyBank, Users } from "lucide-react";
import { fromPaise } from "../format";
import { Tile } from "./shift/CollectionTotals";

export default function DepositTotals({ label, balance, held, available, patients }) {
  return (
    <dl className="shc-tiles" aria-label={label}>
      <Tile
        strong
        icon={IndianRupee}
        label="Free to use"
        value={fromPaise(available)}
        notes={["for bills or to pay back"]}
      />
      <Tile
        icon={PiggyBank}
        label="Balance"
        value={fromPaise(balance)}
        notes={["held by the hospital"]}
        empty={!balance}
      />
      <Tile
        icon={Lock}
        label="Held for pay back"
        value={fromPaise(held)}
        notes={["refund asked, not paid yet"]}
        empty={!held}
      />
      {patients === undefined ? null : (
        <Tile
          icon={Users}
          label="Patients"
          value={patients.toLocaleString("en-IN")}
          notes={["with a deposit"]}
          empty={!patients}
        />
      )}
    </dl>
  );
}
