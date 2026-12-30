import Dropdown from "../../ui/Dropdown";
import FilterPopover from "../FilterPopover";
import { Choice, DateField } from "../ReportFields";
import { RANGES } from "../reportRanges";
import { doctorLabel } from "../../../../shared/labOnly.js";
import { LAB_TAT_DEFAULT_SCOPE, LAB_TAT_SCOPES } from "../../../../shared/labTat.js";

const SCOPE_OPTIONS = LAB_TAT_SCOPES.map((scope) => ({
  value: scope.key === LAB_TAT_DEFAULT_SCOPE ? "" : scope.key,
  label: scope.label,
}));

const PERIOD_LABELS = { none: "Whole range", day: "Day", week: "Week", month: "Month" };

export default function ReportFilters({
  catalog,
  report,
  filters,
  setFilter,
  rangeKey,
  pickRange,
  onClear,
  cleared,
}) {
  const labels = catalog.filter_labels;
  const allowed = new Set(report.filters);
  const options = catalog.options;
  const parents = options.categories.filter((c) => !c.parent_code);
  const subs = options.categories.filter(
    (c) => c.parent_code && (!filters.category || c.parent_code === filters.category),
  );
  const subgroups = options.subgroups.filter(
    (s) => !filters.group || s.group_code.toLowerCase() === filters.group.toLowerCase(),
  );
  const ranges = RANGES.filter((r) => !r.openOnly || report.open_start);
  const active = report.filters.filter((key) => key !== "scope" && filters[key]).length;
  return (
    <div className="flow-root fset bill-ui brpt-filters" role="search" aria-label="Report filters">
      <Dropdown
        ariaLabel="Dates"
        value={rangeKey}
        options={ranges.map((r) => ({ value: r.key, label: r.label }))}
        onChange={pickRange}
      />
      {allowed.has("scope") ? (
        <Dropdown
          ariaLabel={labels.scope}
          value={filters.scope === LAB_TAT_DEFAULT_SCOPE ? "" : filters.scope}
          options={SCOPE_OPTIONS}
          onChange={(v) => setFilter("scope", v)}
        />
      ) : null}
      <FilterPopover active={active} cleared={cleared} onClear={onClear}>
        <DateField
          label={labels.from}
          value={filters.from}
          onChange={(v) => setFilter("from", v, true)}
        />
        <DateField
          label={labels.to}
          value={filters.to}
          onChange={(v) => setFilter("to", v, true)}
        />
        {allowed.has("period") ? (
          <Choice
            label={labels.period}
            value={filters.period === report.period ? "" : filters.period}
            onChange={(v) => setFilter("period", v)}
            anyLabel={PERIOD_LABELS[report.period]}
            options={catalog.periods
              .filter((p) => p !== report.period)
              .map((p) => ({ value: p, label: PERIOD_LABELS[p] ?? p }))}
          />
        ) : null}
        {allowed.has("category") ? (
          <Choice
            label={labels.category}
            value={filters.category}
            onChange={(v) => {
              setFilter("category", v);
              setFilter("sub_category", "");
            }}
            anyLabel="All categories"
            options={parents.map((c) => ({ value: c.code, label: c.label }))}
          />
        ) : null}
        {allowed.has("sub_category") ? (
          <Choice
            label={labels.sub_category}
            value={filters.sub_category}
            onChange={(v) => setFilter("sub_category", v)}
            anyLabel="All sub-categories"
            options={subs.map((c) => ({ value: c.code, label: c.label }))}
          />
        ) : null}
        {allowed.has("group") ? (
          <Choice
            label={labels.group}
            value={filters.group}
            onChange={(v) => {
              setFilter("group", v);
              setFilter("subgroup", "");
            }}
            anyLabel="All groups"
            options={options.groups.map((g) => ({ value: g.code, label: g.name }))}
          />
        ) : null}
        {allowed.has("subgroup") ? (
          <Choice
            label={labels.subgroup}
            value={filters.subgroup}
            onChange={(v) => setFilter("subgroup", v)}
            anyLabel="All subgroups"
            options={subgroups.map((s) => ({ value: s.code, label: s.name }))}
          />
        ) : null}
        {allowed.has("consultant") ? (
          <Choice
            label={labels.consultant}
            value={filters.consultant}
            onChange={(v) => setFilter("consultant", v)}
            anyLabel="All consultants"
            options={options.consultants.map((d) => ({
              value: String(d.id),
              label: doctorLabel(d.name),
            }))}
          />
        ) : null}
        {allowed.has("user") ? (
          <Choice
            label={labels.user}
            value={filters.user}
            onChange={(v) => setFilter("user", v)}
            anyLabel="Everyone"
            options={options.users.map((u) => ({ value: String(u.id), label: u.name }))}
          />
        ) : null}
      </FilterPopover>
    </div>
  );
}
