import { useId } from "react";
import { ChartColumn, Download } from "lucide-react";
import {
  useBillingReport,
  useBillingReportCatalog,
  useBillingReportExport,
} from "../../queries/hooks/useBillingReports";
import { errorOf } from "../../components/billing/format";
import { saveBlob } from "../../components/billing/importText";
import { toast } from "../../stores/uiStore";
import {
  HIDDEN_SECTIONS,
  REPORT_ICON,
  REPORT_ICONS,
} from "../../components/billing/reportView/reportDisplay";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import ReportFilters from "../../components/billing/reportView/ReportFilters";
import ReportSection from "../../components/billing/reportView/ReportSection";
import ReportTiles from "../../components/billing/reportView/ReportTiles";
import useReportFilters from "../../components/billing/reportView/useReportFilters";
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

export default function BillingReportsPage() {
  const catalog = useBillingReportCatalog();
  const download = useBillingReportExport();
  const panelId = useId();

  const {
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
  } = useReportFilters(catalog.data);
  const result = useBillingReport(report?.key, sent, { enabled: ready });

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
                          loading={result.isFetching}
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
