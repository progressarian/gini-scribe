import { UserPlus } from "lucide-react";
import Ico from "../Ico";

export default function ArrivalToolbar({
  filters,
  filterKey,
  onFilter,
  countOf,
  walkIn,
  onWalkIn,
}) {
  return (
    <div className="rec-toolbar">
      <div className="sq-filters" role="group" aria-label="Filter arrivals by visit type">
        {filters.map((filter) => (
          <button
            key={filter.key}
            type="button"
            className={filterKey === filter.key ? "on" : ""}
            aria-pressed={filterKey === filter.key}
            onClick={() => onFilter(filterKey === filter.key ? "all" : filter.key)}
          >
            {filter.icon && <Ico as={filter.icon} size={12} />} {filter.label}
            <span className="sq-fcount">{countOf(filter)}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="st-btn st-btn-grn rec-toolbar__primary"
        aria-expanded={walkIn}
        onClick={onWalkIn}
      >
        <Ico as={UserPlus} size={14} /> Walk-in
      </button>
    </div>
  );
}
