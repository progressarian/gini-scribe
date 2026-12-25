import { Tile } from "../../giniflow/lab/LabStageTiles";
import { fromPaise } from "../format";
import { TILES } from "./reportDisplay";

export default function ReportTiles({ part }) {
  if (!part?.total || !part.rows.length) return null;
  const shown = part.columns.filter((column) => column.kind === "money" && TILES[column.key]);
  if (!shown.length) return null;
  return (
    <div className="stats lab-tiles" role="group" aria-label="Totals for this report">
      {shown.map((column) => {
        const { icon, tone, sub } = TILES[column.key];
        return (
          <Tile
            key={column.key}
            ready
            icon={icon}
            tone={tone}
            label={column.label}
            sub={sub}
            value={fromPaise(part.total[column.key])}
          />
        );
      })}
    </div>
  );
}
