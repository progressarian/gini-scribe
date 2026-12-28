import { useId, useMemo, useState } from "react";
import {
  Activity,
  BadgePercent,
  CircleCheck,
  Clock,
  Download,
  FlaskConical,
  Gauge,
  Hourglass,
  IndianRupee,
  LayoutDashboard,
  Percent,
  Receipt,
  ReceiptText,
  Stethoscope,
  Table,
  Tags,
  Timer,
  Undo2,
  Users,
  Wallet,
} from "lucide-react";
import {
  useLabReport,
  useLabReportCatalog,
  useLabReportExport,
} from "../queries/hooks/useLabReports";
import { errorOf, fromPaise } from "../components/billing/format";
import { saveBlob } from "../components/billing/importText";
import { toast } from "../stores/uiStore";
import useDebounced from "../hooks/useDebounced";
import SearchBox from "../components/ui/SearchBox";
import { LAB_REPORT_SEARCH_MAX } from "../../shared/labReportFiles.js";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import ReportFilters from "../components/billing/reportView/ReportFilters";
import ReportSection from "../components/billing/reportView/ReportSection";
import useReportFilters from "../components/billing/reportView/useReportFilters";
import Ico from "../components/giniflow/Ico";
import LoadingRows from "../components/giniflow/LoadingRows";
import StationBar from "../components/giniflow/StationBar";
import { Tile } from "../components/giniflow/lab/LabStageTiles";
import LabViewTabs from "../components/giniflow/lab/LabViewTabs";
import "../styles/flow.css";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "./flow/FlowSettings.css";
import "./billing/billing.css";
import "./billing/billingUi.css";
import "../components/billing/reportView/reports.css";
import "./LabReportsPage.css";

const TAB_ICONS = {
  overview: LayoutDashboard,
  tests: ReceiptText,
  details: Table,
  workload: Activity,
  categories: Tags,
  consultants: Stethoscope,
};

const TILE_LOOKS = {
  patients: { icon: Users, tone: "collected" },
  ordered: { icon: FlaskConical, tone: "collected" },
  done: { icon: CircleCheck, tone: "reported" },
  pending: { icon: Hourglass, tone: "results" },
  billed_patients: { icon: Users, tone: "collected" },
  bills: { icon: Receipt, tone: "collected" },
  billed: { icon: FlaskConical, tone: "collected" },
  amount: { icon: IndianRupee, tone: "collected" },
  discount: { icon: BadgePercent, tone: "received" },
  tax: { icon: Percent, tone: "received" },
  net_price: { icon: Wallet, tone: "reported" },
  refunded: { icon: Undo2, tone: "results" },
  per_day: { icon: Gauge, tone: "processing" },
  busiest: { icon: Clock, tone: "processing" },
  typical: { icon: Timer, tone: "processing" },
};

const tileValue = ({ kind, value }) => {
  if (value === null) return "—";
  if (kind === "money") return fromPaise(value);
  return kind === "text" ? value : value.toLocaleString("en-IN");
};

function LabReportTiles({ tiles }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label="Totals for this report">
      {tiles.map((tile) => (
        <Tile
          key={tile.key}
          ready
          icon={TILE_LOOKS[tile.key].icon}
          tone={TILE_LOOKS[tile.key].tone}
          label={tile.label}
          sub={tile.sub}
          value={tileValue(tile)}
        />
      ))}
    </div>
  );
}

export default function LabReportsPage() {
  const catalog = useLabReportCatalog();
  const download = useLabReportExport();
  const panelId = useId();
  const view = useReportFilters(catalog.data);
  const { report, filters, ready } = view;
  const [search, setSearch] = useState("");
  const settled = useDebounced(search);
  const q = report?.search ? settled.trim() : "";
  const typing = Boolean(report?.search) && search !== settled;
  const sent = useMemo(() => ({ ...view.sent, q }), [view.sent, q]);
  const cleared = view.cleared && !q;
  const clearAll = () => {
    setSearch("");
    view.clearFilters();
  };
  const result = useLabReport(report?.key, sent, { enabled: ready });

  const exportFile = () =>
    download.mutate(
      { key: report.key, filters: sent },
      {
        onSuccess: (file) => {
          saveBlob(file);
          toast(`Downloaded ${file.fileName}`, "success");
        },
        onError: (e) => toast(errorOf(e, "Could not download the lab report"), "error"),
      },
    );

  return (
    <div className="gf lab-room brpt lab-reports">
      <StationBar
        icon={<Ico as={FlaskConical} size={16} />}
        title="Lab report"
        sub={view.pickedDates}
        showStations={false}
        tools={
          report ? (
            <>
              {report.search ? (
                <SearchBox
                  alwaysOpen
                  value={search}
                  onChange={(text) => setSearch(text.slice(0, LAB_REPORT_SEARCH_MAX))}
                  label="Search patients"
                  placeholder="Search by patient name, UHID or phone"
                />
              ) : null}
              <ReportFilters
                catalog={catalog.data}
                report={report}
                filters={filters}
                setFilter={view.setFilter}
                rangeKey={view.rangeKey}
                pickRange={view.pickRange}
                onClear={view.clearFilters}
                cleared={view.cleared}
              />
              <button
                type="button"
                className="station-bar-btn station-bar-btn--primary"
                onClick={exportFile}
                disabled={!ready || typing || download.isPending}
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
              <LoadingRows label="Loading the lab report" type="table" rows={6} />
            </div>
          ) : catalog.isError ? (
            <div className="lab-queue">
              <LoadFailed
                title="Unable to load the lab report"
                error={catalog.error}
                onRetry={catalog.refetch}
              />
            </div>
          ) : (
            <>
              <LabViewTabs
                tabs={view.reports.map((r) => ({
                  key: r.key,
                  label: r.title,
                  icon: TAB_ICONS[r.key],
                }))}
                view={report?.key}
                onView={view.choose}
                label="Lab reports"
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
                    <LabReportTiles tiles={result.data.tiles} />
                    {result.data.sections.map((part) => (
                      <ReportSection
                        key={part.key}
                        part={part}
                        icon={TAB_ICONS[report.key]}
                        onClear={clearAll}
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
