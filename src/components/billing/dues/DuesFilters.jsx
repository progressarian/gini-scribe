import { useId } from "react";
import { DUE_SORTS } from "../../../../shared/billingVocab";
import Dropdown from "../../ui/Dropdown";
import FilterPopover from "../FilterPopover";
import { Choice, DateField } from "../ReportFields";
import { NO_FILTERS, activeFilters, isCleared } from "./duesFilterState";

const SORTS = DUE_SORTS.map((sort) => ({ value: sort.key, label: sort.label }));
const YES_NO = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

function AmountField({ label, value, onChange }) {
  const id = useId();
  return (
    <div className="fset__field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        className="jb-assign"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        min={0}
        step="0.01"
        inputMode="decimal"
      />
    </div>
  );
}

export default function DuesFilters({ filters, options, onChange }) {
  const pick = (key) => (value) => onChange({ ...filters, [key]: value });
  const subs = (options?.sub_categories ?? []).filter(
    (sub) => !filters.category || sub.parent === filters.category,
  );
  return (
    <div className="flow-root fset bill-ui brpt-filters" role="search" aria-label="Dues filters">
      <Dropdown ariaLabel="Sort" value={filters.sort} options={SORTS} onChange={pick("sort")} />
      <FilterPopover
        active={activeFilters(filters)}
        cleared={isCleared(filters)}
        onClear={() => onChange(NO_FILTERS)}
      >
        <DateField label="Bill date from" value={filters.from} onChange={pick("from")} />
        <DateField label="Bill date to" value={filters.to} onChange={pick("to")} />
        <Choice
          label="Category"
          value={filters.category}
          onChange={(category) => onChange({ ...filters, category, sub_category: "" })}
          anyLabel="All"
          options={options?.categories ?? []}
        />
        <Choice
          label="Sub-category"
          value={filters.sub_category}
          onChange={pick("sub_category")}
          anyLabel="All"
          options={subs}
        />
        <AmountField label="Due at least (₹)" value={filters.min} onChange={pick("min")} />
        <AmountField label="Due at most (₹)" value={filters.max} onChange={pick("max")} />
        <Choice
          label="Pay later"
          value={filters.pay_later}
          onChange={pick("pay_later")}
          anyLabel="All"
          options={YES_NO}
        />
      </FilterPopover>
    </div>
  );
}
