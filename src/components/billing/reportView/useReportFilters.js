import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { DEFAULT_RANGE, RANGES } from "../reportRanges";
import { rangeLabel } from "../dashboard/dashboardText";

const EMPTY = {
  from: "",
  to: "",
  period: "",
  category: "",
  sub_category: "",
  group: "",
  subgroup: "",
  consultant: "",
  user: "",
  scope: "",
};

const FILTER_KEYS = Object.keys(EMPTY);
const LINK_KEYS = ["range", ...FILTER_KEYS];

function filtersFrom(params, today, report) {
  const asked = params.get("range");
  const dated = params.has("from") || params.has("to");
  let preset = RANGES.find((r) => r.key === (asked || (dated ? "custom" : DEFAULT_RANGE.key)));
  if (!preset || (preset.openOnly && report && !report.open_start)) preset = DEFAULT_RANGE;
  const filters = Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) ?? ""]));
  if (!today) return { rangeKey: preset.key, filters };
  if (preset.range)
    return { rangeKey: preset.key, filters: { ...filters, ...preset.range(today) } };
  const fallback = DEFAULT_RANGE.range(today);
  return {
    rangeKey: preset.key,
    filters: {
      ...filters,
      to: filters.to || today,
      from: filters.from || (report?.open_start ? "" : fallback.from),
    },
  };
}

const sentFor = (report, filters) => {
  if (!report) return {};
  const keys = ["from", "to", ...report.filters];
  return Object.fromEntries(keys.map((key) => [key, filters[key] ?? ""]));
};

export default function useReportFilters(catalog, { only = null } = {}) {
  const [params, setParams] = useSearchParams();

  const reports = (catalog?.reports ?? []).filter((r) => (only ? r.key === only : !r.standalone));
  const asked = params.get("report");
  const report = reports.find((r) => r.key === asked) ?? reports[0] ?? null;
  const today = catalog?.today;
  const { rangeKey, filters } = useMemo(
    () => filtersFrom(params, today, report),
    [params, today, report],
  );

  const sent = useMemo(() => sentFor(report, filters), [report, filters]);
  const ready = Boolean(report && filters.to);

  const update = (patch) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  const setFilter = (key, value, dated = false) =>
    update(
      dated
        ? { range: "custom", from: filters.from, to: filters.to, [key]: value }
        : { [key]: value },
    );

  const cleared = !LINK_KEYS.some((key) => params.get(key));
  const clearFilters = () =>
    setParams((current) => {
      const next = new URLSearchParams();
      if (current.get("report")) next.set("report", current.get("report"));
      return next;
    });

  const pickRange = (key) =>
    update(
      key === "custom"
        ? { range: key, from: filters.from, to: filters.to }
        : { range: key, from: "", to: "" },
    );

  const choose = (key) => {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set("report", key);
      return next;
    });
  };

  const pickedDates =
    filters.from && filters.to
      ? rangeLabel(filters.from, filters.to)
      : filters.to
        ? `Up to ${rangeLabel(filters.to, filters.to)}`
        : "";

  return {
    reports,
    report,
    filters,
    sent,
    ready,
    rangeKey,
    pickedDates,
    cleared,
    setFilter,
    clearFilters,
    pickRange,
    choose,
  };
}
