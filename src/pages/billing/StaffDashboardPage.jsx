import { useMemo } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { Download, RefreshCw } from "lucide-react";
import Shimmer from "../../components/Shimmer";
import { useBillingReportCatalog } from "../../queries/hooks/useBillingReports";
import { useStaffDashboard, useStaffDashboardExport } from "../../queries/hooks/useStaffDashboard";
import { saveBlob } from "../../components/billing/importText";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../../components/billing/format";
import {
  PRESETS,
  rangeProblem,
  readRange,
  shownRange,
} from "../../components/billing/staff/rangeFilters";
import { Choice, DateField } from "../../components/billing/ReportFields";
import FilterPopover from "../../components/billing/FilterPopover";
import StaffTiles from "../../components/billing/staff/StaffTiles";
import StaffTable from "../../components/billing/staff/StaffTable";
import ShiftsTable from "../../components/billing/staff/ShiftsTable";
import StaffExceptions from "../../components/billing/staff/StaffExceptions";
import HoursChart from "../../components/billing/staff/HoursChart";
import "../../styles/flow.css";
import "../flow/FlowSettings.css";
import "../SettingsLayout.css";
import "./billing.css";
import "./billingUi.css";
import "./billingReports.css";
import "./billingDashboard.css";

const IST_TIME = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
});

export default function StaffDashboardPage() {
  const catalog = useBillingReportCatalog();
  const [params, setParams] = useSearchParams();
  const today = catalog.data?.today;
  const filters = useMemo(
    () => ({ ...readRange((key) => params.get(key), today), staff: params.get("staff") || "" }),
    [params, today],
  );
  const problem = today ? rangeProblem(filters, today) : null;
  const sent = useMemo(
    () => ({ from: filters.from, to: filters.to, staff: filters.staff }),
    [filters],
  );
  const result = useStaffDashboard(sent, { enabled: Boolean(today) && !problem });
  const location = useLocation();
  const oldShiftLink = params.get("shift");
  const download = useStaffDashboardExport();
  const downloadNow = () =>
    download.mutate(sent, {
      onSuccess: (file) => {
        saveBlob(file);
        toast(`Downloaded ${file.fileName}`, "success");
      },
      onError: (e) => toast(errorOf(e, "Could not download the staff report"), "error"),
    });

  const setParam = (patch) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });

  const update = (patch) => {
    const merged = { ...filters, ...patch };
    setParam({ range: merged.range, from: merged.from, to: merged.to, staff: merged.staff });
  };

  if (oldShiftLink) return <Navigate to={`/billing/staff/shifts/${oldShiftLink}`} replace />;

  if (catalog.isLoading) {
    return (
      <div className="flow-root fset bill-ui bdash-page">
        <Shimmer type="stats" count={4} />
      </div>
    );
  }
  if (catalog.isError) {
    return (
      <div className="flow-root fset bill-ui bdash-page">
        <div className="flow-card brep-error" role="alert">
          {errorOf(catalog.error, "Could not load the staff dashboard")}
          <button
            type="button"
            className="flow-btn flow-btn-mini"
            onClick={() => catalog.refetch()}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const users = catalog.data.options.users ?? [];
  const data = result.data;
  const cleared = !["range", "from", "to", "staff"].some((key) => params.get(key));
  const staffName = filters.staff
    ? (users.find((u) => String(u.id) === filters.staff)?.name ?? "one person")
    : null;
  return (
    <div className="flow-root fset bill-ui bdash-page">
      <div className="flow-card bdash-head">
        <div className="fset__cardhead">
          <h1 className="flow-sec-title">Staff &amp; shifts</h1>
          <div className="bdash-filters" role="search" aria-label="Staff dashboard filters">
            <label className="sr-only" htmlFor="sd-dates">
              Dates
            </label>
            <select
              id="sd-dates"
              className="jb-assign bdash-range"
              value={filters.range}
              onChange={(e) => {
                const preset = PRESETS.find((p) => p.key === e.target.value);
                update({ range: e.target.value, ...(preset?.range ? preset.range(today) : {}) });
              }}
            >
              {PRESETS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
            {data && !problem ? (
              <span className="bdash-dates" role="status">
                {shownRange(data.filters)} · {staffName ?? "All staff"}
              </span>
            ) : null}
            <FilterPopover
              active={filters.staff ? 1 : 0}
              cleared={cleared}
              onClear={() => setParams(new URLSearchParams())}
            >
              <DateField
                label="From"
                value={filters.from}
                onChange={(from) => update({ range: "custom", from })}
              />
              <DateField
                label="To"
                value={filters.to}
                onChange={(to) => update({ range: "custom", to })}
              />
              <Choice
                label="Staff"
                value={filters.staff}
                onChange={(staff) => update({ staff })}
                anyLabel="All staff"
                options={users.map((u) => ({ value: String(u.id), label: u.name }))}
              />
            </FilterPopover>
          </div>
          <div className="bdash-actions">
            {result.isFetching ? (
              <span className="bdash-asof" role="status">
                Updating…
              </span>
            ) : null}
            <button
              type="button"
              className="flow-btn flow-btn-mini flow-btn-ghost"
              onClick={() => result.refetch()}
              disabled={!data || result.isFetching || Boolean(problem)}
              aria-label="Refresh"
              title={data ? `Refresh — as of ${IST_TIME.format(new Date())}` : "Refresh"}
            >
              <RefreshCw size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="flow-btn flow-btn-mini flow-btn-primary"
              onClick={downloadNow}
              disabled={!data || download.isPending || Boolean(problem)}
            >
              <Download size={13} aria-hidden="true" />
              {download.isPending ? "Preparing…" : "Excel"}
            </button>
          </div>
        </div>
        {problem ? (
          <div className="brep-error" role="alert">
            {problem}
          </div>
        ) : null}
      </div>

      {result.isError ? (
        <div className="flow-card brep-error" role="alert">
          {errorOf(result.error, "Could not load the staff dashboard")}
          <button type="button" className="flow-btn flow-btn-mini" onClick={() => result.refetch()}>
            Try again
          </button>
        </div>
      ) : null}
      {!data && !result.isError && !problem ? <Shimmer type="stats" count={4} /> : null}

      {data ? (
        <>
          <StaffTiles data={data} />
          <StaffTable
            data={data}
            picked={filters.staff ? Number(filters.staff) : null}
            onPick={(id) => update({ staff: String(id) })}
          />
          <ShiftsTable data={data} back={location.search} />
          <StaffExceptions data={data} back={location.search} />
          <HoursChart hours={data.hours} />
        </>
      ) : null}
    </div>
  );
}
