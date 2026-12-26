import { useCallback, useId, useMemo, useState } from "react";
import { Search } from "lucide-react";
import FilterPopover from "./FilterPopover";
import { Choice, DateField } from "./ReportFields";
import { rangeLabel } from "../../../shared/billingDashboardText.js";
import "../ui/SearchBox.css";

export const todayInIndia = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export const STATUS_ALL = "all";

export function useRequestFilters({ status = STATUS_ALL } = {}) {
  const defaults = useMemo(() => {
    const today = todayInIndia();
    return { status, kind: "", from: today, to: today, q: "" };
  }, [status]);
  const [value, setValue] = useState(defaults);
  const set = useCallback((patch) => setValue((current) => ({ ...current, ...patch })), []);
  const reset = useCallback(() => setValue(defaults), [defaults]);
  const isDefault = Object.keys(defaults).every((key) => value[key] === defaults[key]);
  return { value, set, reset, isDefault, today: defaults.from };
}

export default function RequestFilters({ filters, statuses, kinds, searchPlaceholder, onChange }) {
  const ids = {
    q: useId(),
  };
  const { value } = filters;
  const statusShown = statuses.some(([key]) => key === value.status) ? value.status : STATUS_ALL;
  const change = (patch) => {
    filters.set(patch);
    onChange?.();
  };
  const today = todayInIndia();

  const active =
    (value.kind ? 1 : 0) +
    (statusShown !== STATUS_ALL ? 1 : 0) +
    (value.from !== today || value.to !== today ? 1 : 0);

  return (
    <div className="cxl-filters cxl-filters--compact" role="search" aria-label="Filter requests">
      <label className="sr-only" htmlFor={ids.q}>
        Search
      </label>
      <div className="sbox cxl-filters__q">
        <Search className="sbox__icon" size={15} aria-hidden="true" />
        <input
          id={ids.q}
          type="search"
          className="sbox__input"
          placeholder={searchPlaceholder}
          value={value.q}
          maxLength={100}
          onChange={(e) => change({ q: e.target.value })}
        />
      </div>
      <FilterPopover
        active={active}
        cleared={filters.isDefault}
        onClear={() => {
          filters.reset();
          onChange?.();
        }}
      >
        <Choice
          label="Status"
          listClassName="doc-dd-soft"
          value={statusShown}
          onChange={(next) => change({ status: next })}
          options={statuses.map(([key, label]) => ({ value: key, label }))}
        />
        {kinds ? (
          <Choice
            label="Kind"
            listClassName="doc-dd-soft"
            value={value.kind}
            onChange={(kind) => change({ kind })}
            options={kinds.map(([key, label]) => ({ value: key, label }))}
          />
        ) : null}
        <DateField
          label="From"
          value={value.from}
          maxDate={value.to || undefined}
          onChange={(from) => change({ from })}
        />
        <DateField
          label="To"
          value={value.to}
          minDate={value.from || undefined}
          onChange={(to) => change({ to })}
        />
      </FilterPopover>
      {value.from !== today || value.to !== today ? (
        <button
          type="button"
          className="flow-btn flow-btn-mini flow-btn-ghost"
          onClick={() => change({ from: today, to: today })}
        >
          Today
        </button>
      ) : null}
      <span className="cxl-filters__dates">
        {[
          value.from && value.to ? rangeLabel(value.from, value.to) : "All dates",
          statuses.find(([key]) => key === statusShown && key !== STATUS_ALL)?.[1],
          kinds?.find(([key]) => key && key === value.kind)?.[1],
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </div>
  );
}
