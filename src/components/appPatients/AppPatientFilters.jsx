import { useEffect, useState } from "react";
import Dropdown from "../ui/Dropdown";
import FilterPopover from "../ui/FilterPopover";

const PROFILE_OPTIONS = [
  { value: "all", label: "All profiles" },
  { value: "complete", label: "Complete only" },
  { value: "incomplete", label: "Incomplete only" },
];

const SORT_OPTIONS = [
  { value: "created_at", label: "Registered" },
  { value: "name", label: "Name" },
  { value: "dob", label: "Date of birth" },
  { value: "phone", label: "Phone" },
  { value: "profile_complete", label: "Profile status" },
];

const DIR_OPTIONS = [
  { value: "desc", label: "Newest first, or Z to A" },
  { value: "asc", label: "Oldest first, or A to Z" },
];

export const NO_FILTERS = { profile: "all", condition: "", sort: "created_at", dir: "desc" };

export default function AppPatientFilters({ filters, conditions, onApply }) {
  const [draft, setDraft] = useState(filters);
  const conditionOptions = [
    { value: "", label: "All conditions" },
    ...conditions.map((c) => ({ value: c.name, label: `${c.name} (${c.patients})` })),
  ];

  useEffect(() => {
    setDraft(filters);
  }, [filters]);

  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

  return (
    <FilterPopover
      activeCount={(filters.profile !== "all" ? 1 : 0) + (filters.condition ? 1 : 0)}
      onApply={() => onApply(draft)}
      onReset={() => setDraft(NO_FILTERS)}
    >
      <div className="fpop__fld">
        <span>Profile status</span>
        <Dropdown
          value={draft.profile}
          options={PROFILE_OPTIONS}
          onChange={(v) => set("profile", v)}
          ariaLabel="Filter by profile status"
        />
      </div>
      <div className="fpop__fld">
        <span>Condition</span>
        <Dropdown
          value={draft.condition}
          options={conditionOptions}
          onChange={(v) => set("condition", v)}
          ariaLabel="Filter by condition"
        />
      </div>
      <div className="fpop__fld">
        <span>Sort by</span>
        <Dropdown
          value={draft.sort}
          options={SORT_OPTIONS}
          onChange={(v) => set("sort", v)}
          ariaLabel="Sort by"
        />
      </div>
      <div className="fpop__fld">
        <span>Order</span>
        <Dropdown
          value={draft.dir}
          options={DIR_OPTIONS}
          onChange={(v) => set("dir", v)}
          ariaLabel="Sort direction"
        />
      </div>
    </FilterPopover>
  );
}
