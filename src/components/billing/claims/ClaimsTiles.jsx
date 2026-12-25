import { ListChecks } from "lucide-react";
import { Tile } from "../../giniflow/lab/LabStageTiles";
import { fromPaise } from "../format";
import { TILES } from "../reportView/reportDisplay";
import { billsText } from "./claimText";

const tilesOf = (tab, totals, chosen) =>
  tab === "pending"
    ? [
        {
          ...TILES.outstanding,
          label: "Pending amount",
          sub: billsText(totals.count),
          value: fromPaise(totals.amount),
        },
        {
          icon: ListChecks,
          tone: "all",
          label: "Selected to clear",
          sub: billsText(chosen.count),
          value: fromPaise(chosen.amount),
        },
      ]
    : [
        {
          ...TILES.paid,
          label: "Cleared amount",
          sub: billsText(totals.count),
          value: fromPaise(totals.amount),
        },
      ];

export default function ClaimsTiles({ tab, totals, chosen }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label="Totals for these claims">
      {tilesOf(tab, totals, chosen).map((tile) => (
        <Tile key={tile.label} ready {...tile} />
      ))}
    </div>
  );
}
