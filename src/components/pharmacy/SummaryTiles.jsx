import { Link } from "react-router-dom";
import Ico from "../giniflow/Ico";

function SummaryTile({ icon, label, value, note, to, tone }) {
  return (
    <div className="phs-tile phx-tile" data-tone={tone}>
      <dt>
        <span className="phx-tile__icon">
          <Ico as={icon} size={14} />
        </span>
        {label}
      </dt>
      <dd>{to ? <Link to={to}>{value}</Link> : value}</dd>
      {note ? <dd className="phd-note">{note}</dd> : null}
    </div>
  );
}

export default function SummaryTiles({ tiles, className = "" }) {
  return (
    <dl className={`phs-tiles ${className}`.trim()}>
      {tiles.map((tile) => (
        <SummaryTile key={tile.label} {...tile} />
      ))}
    </dl>
  );
}
