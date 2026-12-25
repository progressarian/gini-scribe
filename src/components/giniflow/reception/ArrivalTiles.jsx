import { Ban, CircleCheckBig, Hospital, Hourglass, Layers } from "lucide-react";
import { Tile } from "../lab/LabStageTiles";

export const ARRIVAL_SECTION = {
  all: "all",
  expected: "expected",
  floor: "floor",
  done: "done",
  notComing: "notComing",
};

export const ARRIVAL_SECTION_ICONS = {
  [ARRIVAL_SECTION.expected]: Hourglass,
  [ARRIVAL_SECTION.floor]: Hospital,
  [ARRIVAL_SECTION.done]: CircleCheckBig,
  [ARRIVAL_SECTION.notComing]: Ban,
};

export default function ArrivalTiles({ ready, loading, counts, section, onSection }) {
  const left = counts.onFloorLeft ?? 0;
  const tiles = [
    {
      key: ARRIVAL_SECTION.all,
      icon: Layers,
      label: "All",
      sub: "booked today",
      value: counts.expected + counts.onFloor + counts.notComing,
    },
    {
      key: ARRIVAL_SECTION.expected,
      label: "Expected",
      sub: "not here yet",
      value: counts.expected,
    },
    {
      key: ARRIVAL_SECTION.floor,
      label: "On the floor",
      sub: counts.onFloorAway > 0 ? `${counts.onFloorAway} on break` : "in the hospital now",
      value: counts.onFloor - left,
    },
    {
      key: ARRIVAL_SECTION.done,
      label: "Done",
      sub: "visit finished today",
      value: left,
    },
    {
      key: ARRIVAL_SECTION.notComing,
      label: "Not coming",
      sub: "no-show or cancelled",
      value: counts.notComing,
    },
  ];
  return (
    <div className="stats lab-tiles" role="group" aria-label="Filter arrivals by status">
      {tiles.map((tile) => {
        const on = section === tile.key;
        return (
          <Tile
            key={tile.key}
            ready={ready}
            loading={loading}
            icon={tile.icon || ARRIVAL_SECTION_ICONS[tile.key]}
            tone={tile.key}
            value={tile.value}
            label={tile.label}
            sub={tile.sub}
            pressed={on}
            onPress={() => onSection(on ? ARRIVAL_SECTION.all : tile.key)}
          />
        );
      })}
    </div>
  );
}
