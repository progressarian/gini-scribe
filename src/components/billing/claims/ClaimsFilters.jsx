import { useId } from "react";
import FilterPopover from "../FilterPopover";
import { Choice, DateField } from "../ReportFields";
import { NO_FILTERS } from "./claimText";

export default function ClaimsFilters({ tab, filters, options, onChange }) {
  const pick = (key) => (value) => onChange({ ...filters, [key]: value });
  const set = (key) => (e) => pick(key)(e.target.value);
  const id = useId();
  const active = [
    "from",
    "to",
    "category",
    "doctor_id",
    "payer",
    ...(tab === "cleared" ? ["reference"] : []),
  ].filter((key) => filters[key]).length;
  return (
    <div
      className="flow-root fset bill-ui bill-ui--brand brpt-filters"
      role="search"
      aria-label="Claim filters"
    >
      <FilterPopover active={active} cleared={!active} onClear={() => onChange(NO_FILTERS)}>
        <DateField label="Bill date from" value={filters.from} onChange={pick("from")} />
        <DateField label="Bill date to" value={filters.to} onChange={pick("to")} />
        <Choice
          label="Sub-category"
          value={filters.category}
          onChange={pick("category")}
          anyLabel="All"
          options={options?.categories ?? []}
        />
        <Choice
          label="Doctor"
          value={filters.doctor_id}
          onChange={pick("doctor_id")}
          anyLabel="All"
          options={options?.doctors ?? []}
        />
        <Choice
          label="Payer"
          value={filters.payer}
          onChange={pick("payer")}
          anyLabel="All"
          options={options?.payers ?? []}
        />
        {tab === "cleared" ? (
          <div className="fset__field">
            <label htmlFor={`${id}-ref`}>Reference</label>
            <input
              id={`${id}-ref`}
              type="search"
              className="jb-assign"
              placeholder="UTR"
              maxLength={60}
              value={filters.reference}
              onChange={set("reference")}
            />
          </div>
        ) : null}
      </FilterPopover>
    </div>
  );
}
