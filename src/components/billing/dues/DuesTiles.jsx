import { Tile } from "../../giniflow/lab/LabStageTiles";
import { fromPaise } from "../format";
import { TILES } from "../reportView/reportDisplay";

const tilesOf = (totals) => [
  {
    ...TILES.outstanding,
    label: "Total due",
    value: fromPaise(totals.outstanding),
  },
  {
    ...TILES.payable,
    label: "Patient pays",
    sub: totals.credited > 0 ? `after ${fromPaise(totals.credited)} credited` : TILES.payable.sub,
    value: fromPaise(Math.max(0, totals.payable - totals.credited)),
  },
  {
    ...TILES.paid,
    label: "Paid",
    sub: totals.refunded > 0 ? `after ${fromPaise(totals.refunded)} refunded` : TILES.paid.sub,
    value: fromPaise(totals.paid - totals.refunded),
  },
];

export default function DuesTiles({ totals }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label="Totals for these dues">
      {tilesOf(totals).map((tile) => (
        <Tile key={tile.label} ready {...tile} />
      ))}
    </div>
  );
}
