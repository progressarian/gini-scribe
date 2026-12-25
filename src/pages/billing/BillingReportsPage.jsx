import { useId, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { ChartColumn, Download } from "lucide-react";
import {
  useBillingReport,
  useBillingReportCatalog,
  useBillingReportExport,
} from "../../queries/hooks/useBillingReports";
import { errorOf } from "../../components/billing/format";
import { saveBlob } from "../../components/billing/importText";
import { toast } from "../../stores/uiStore";
import { DEFAULT_RANGE, RANGES } from "../../components/billing/reportRanges";
import { rangeLabel } from "../../components/billing/dashboard/dashboardText";
import {
  HIDDEN_SECTIONS,
  REPORT_ICON,
  REPORT_ICONS,
} from "../../components/billing/reportView/reportDisplay";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import ReportFilters from "../../components/billing/reportView/ReportFilters";
import ReportSection from "../../components/billing/reportView/ReportSection";
import ReportTiles from "../../components/billing/reportView/ReportTiles";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import LabViewTabs from "../../components/giniflow/lab/LabViewTabs";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "../../components/billing/reportView/reports.css";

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

export default function BillingReportsPage() {
  const catalog = useBillingReportCatalog();
  const [params, setParams] = useSearchParams();
  const download = useBillingReportExport();
  const panelId = useId();

  const reports = catalog.data?.reports ?? [];
  const asked = params.get("report");
  const report = reports.find((r) => r.key === asked) ?? reports[0] ?? null;
  const today = catalog.data?.today;
  const { rangeKey, filters } = useMemo(
    () => filtersFrom(params, today, report),
    [params, today, report],
  );

  const sent = useMemo(() => sentFor(report, filters), [report, filters]);
  const ready = Boolean(report && filters.to);
  const result = useBillingReport(report?.key, sent, { enabled: ready });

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

  const exportFile = () =>
    download.mutate(
      { key: report.key, filters: sent },
      {
        onSuccess: (file) => {
          saveBlob(file);
          toast(`Downloaded ${file.fileName}`, "success");
        },
        onError: (e) => toast(errorOf(e, "Could not download the report"), "error"),
      },
    );

  const pickedDates =
    filters.from && filters.to
      ? rangeLabel(filters.from, filters.to)
      : filters.to
        ? `Up to ${rangeLabel(filters.to, filters.to)}`
        : "";
  const tabs = reports.map((r) => ({
    key: r.key,
    label: r.title,
    icon: REPORT_ICONS[r.key] ?? REPORT_ICON,
  }));

  return (
    <div className="gf lab-room brpt">
      <StationBar
        icon={<Ico as={ChartColumn} size={16} />}
        title="Billing reports"
        sub={pickedDates}
        showStations={false}
        tools={
          report ? (
            <>
              <ReportFilters
                catalog={catalog.data}
                report={report}
                filters={filters}
                setFilter={setFilter}
                rangeKey={rangeKey}
                pickRange={pickRange}
                onClear={clearFilters}
                cleared={cleared}
              />
              <button
                type="button"
                className="station-bar-btn station-bar-btn--primary"
                onClick={exportFile}
                disabled={!ready || download.isPending}
              >
                <Ico as={Download} />
                {download.isPending ? "Preparing…" : "Download Excel"}
              </button>
            </>
          ) : null
        }
      />
      <div className="scroll">
        <div className="inner">
          {catalog.isLoading ? (
            <div className="lab-stage">
              <LoadingRows label="Loading the billing reports" type="table" rows={6} />
            </div>
          ) : catalog.isError ? (
            <div className="lab-queue">
              <LoadFailed
                title="Unable to load the billing reports"
                error={catalog.error}
                onRetry={catalog.refetch}
              />
            </div>
          ) : (
            <>
              <LabViewTabs
                tabs={tabs}
                view={report?.key}
                onView={choose}
                label="Billing reports"
                panelId={panelId}
              />
              <div
                id={panelId}
                role="tabpanel"
                aria-label={report?.title}
                aria-busy={result.isFetching}
                className={`lab-queue${result.isPlaceholderData ? " is-stale" : ""}`}
              >
                {result.isError ? (
                  <LoadFailed
                    title="Unable to load this report"
                    error={result.error}
                    onRetry={result.refetch}
                  />
                ) : !result.data ? (
                  <div className="lab-stage">
                    <LoadingRows label="Loading the report" type="table" rows={6} />
                  </div>
                ) : (
                  <>
                    <ReportTiles part={result.data.sections[0]} />
                    {result.data.sections
                      .filter((part) => !HIDDEN_SECTIONS.has(part.key))
                      .map((part) => (
                        <ReportSection
                          key={part.key}
                          part={part}
                          icon={REPORT_ICONS[report.key]}
                          onClear={clearFilters}
                          cleared={cleared}
                        />
                      ))}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
