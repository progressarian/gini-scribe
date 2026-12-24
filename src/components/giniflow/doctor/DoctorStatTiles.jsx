import {
  CircleCheck,
  ClipboardCheck,
  FileX,
  Hourglass,
  Layers,
  Stethoscope,
  Timer,
} from "lucide-react";
import { Tile } from "../lab/LabStageTiles";

const FILTERS = [
  { key: "all", count: "total", icon: Layers, label: "All patients", sub: "every stage" },
  { key: "withMe", count: "withMe", icon: Stethoscope, label: "With me now", sub: "in visit" },
  {
    key: "resultsReady",
    count: "resultsReady",
    icon: ClipboardCheck,
    label: "Results ready",
    sub: "waiting for me",
  },
  {
    key: "pipeline",
    count: "pipeline",
    icon: Hourglass,
    label: "In pipeline",
    sub: "not ready yet",
  },
  { key: "done", count: "completed", icon: CircleCheck, label: "Completed", sub: "consulted" },
];

export default function DoctorStatTiles({ ready, loading, counts, filter, onFilter }) {
  const state = { ready, loading };
  return (
    <div className="stats lab-tiles" role="group" aria-label="Filter the patient list">
      {FILTERS.map((tile) => (
        <Tile
          key={tile.key}
          {...state}
          icon={tile.icon}
          tone={tile.key}
          value={counts[tile.count] ?? 0}
          label={tile.label}
          sub={tile.sub}
          pressed={filter === tile.key}
          onPress={() => onFilter(filter === tile.key ? "all" : tile.key)}
        />
      ))}
      <Tile
        {...state}
        icon={FileX}
        tone="missing"
        value={counts.missingResults ?? 0}
        label="Missing results"
        sub="can't proceed"
      />
      <Tile
        {...state}
        icon={Timer}
        tone="average"
        value={counts.avgVisitMinutes == null ? "—" : `${counts.avgVisitMinutes}m`}
        label="Avg visit time"
        sub={counts.visitBudgetMinutes ? `target ${counts.visitBudgetMinutes}m` : "per consult"}
      />
    </div>
  );
}
