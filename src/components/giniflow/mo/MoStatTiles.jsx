import { Layers } from "lucide-react";
import { Tile } from "../lab/LabStageTiles";
import { MO_GROUPS } from "./moDisplay";

export default function MoStatTiles({ ready, loading, counts, total, filter, onFilter }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label="Filter my patients">
      <Tile
        ready={ready}
        loading={loading}
        icon={Layers}
        tone="all"
        value={total}
        label="All patients"
        sub="every stage"
        pressed={filter === "all"}
        onPress={() => onFilter("all")}
      />
      {MO_GROUPS.map((group) => (
        <Tile
          key={group.key}
          ready={ready}
          loading={loading}
          icon={group.icon}
          tone={group.key}
          value={counts[group.key]}
          label={group.title}
          sub={group.sub}
          pressed={filter === group.key}
          onPress={() => onFilter(filter === group.key ? "all" : group.key)}
        />
      ))}
    </div>
  );
}
