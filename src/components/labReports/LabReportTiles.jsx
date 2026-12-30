import {
  BadgePercent,
  CircleCheck,
  Clock,
  FlaskConical,
  Gauge,
  Hourglass,
  IndianRupee,
  Percent,
  Receipt,
  Timer,
  TimerReset,
  Undo2,
  Users,
  Wallet,
} from "lucide-react";
import { fromPaise } from "../billing/format";
import { Tile } from "../giniflow/lab/LabStageTiles";
import { tatDurationText } from "../../../shared/labTat.js";

const TILE_LOOKS = {
  patients: { icon: Users, tone: "collected" },
  ordered: { icon: FlaskConical, tone: "collected" },
  done: { icon: CircleCheck, tone: "reported" },
  pending: { icon: Hourglass, tone: "results" },
  billed_patients: { icon: Users, tone: "collected" },
  bills: { icon: Receipt, tone: "collected" },
  billed: { icon: FlaskConical, tone: "collected" },
  amount: { icon: IndianRupee, tone: "collected" },
  discount: { icon: BadgePercent, tone: "received" },
  tax: { icon: Percent, tone: "received" },
  net_price: { icon: Wallet, tone: "reported" },
  refunded: { icon: Undo2, tone: "results" },
  per_day: { icon: Gauge, tone: "processing" },
  busiest: { icon: Clock, tone: "processing" },
  typical: { icon: Timer, tone: "processing" },
  tat_patients: { icon: Users, tone: "collected" },
  avg_waiting: { icon: Timer, tone: "processing" },
  avg_reporting: { icon: TimerReset, tone: "reported" },
  tat_pending: { icon: Hourglass, tone: "results" },
};

const tileValue = ({ kind, value }) => {
  if (value === null) return "—";
  if (kind === "money") return fromPaise(value);
  if (kind === "duration") return tatDurationText(value);
  return kind === "text" ? value : value.toLocaleString("en-IN");
};

export default function LabReportTiles({ tiles }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label="Totals for this report">
      {tiles.map((tile) => (
        <Tile
          key={tile.key}
          ready
          icon={TILE_LOOKS[tile.key].icon}
          tone={TILE_LOOKS[tile.key].tone}
          label={tile.label}
          sub={tile.sub}
          value={tileValue(tile)}
        />
      ))}
    </div>
  );
}
