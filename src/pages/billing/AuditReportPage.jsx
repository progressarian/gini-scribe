import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, FileText, ListChecks, ReceiptText, RotateCcw, SearchX } from "lucide-react";
import {
  AUDIT_PAGE_SIZES,
  AUDIT_SEARCH_MAX,
  AUDIT_STATUSES,
  AUDIT_VIEWS,
  auditRangeProblem,
} from "../../../shared/billingAudit";
import { useBillingAudit, useBillingAuditExport } from "../../queries/hooks/useBillingAudit";
import { toast } from "../../stores/uiStore";
import { requestErrorOf } from "../../components/billing/format";
import { saveBlob } from "../../components/billing/importText";
import { todayInIndia } from "../../components/billing/RequestFilters";
import { rangeLabel } from "../../components/billing/dashboard/dashboardText";
import AuditBreakdown from "../../components/billing/audit/AuditBreakdown";
import AuditMoreFilters from "../../components/billing/audit/AuditMoreFilters";
import AuditRange from "../../components/billing/audit/AuditRange";
import { BillsTable, ItemsTable } from "../../components/billing/audit/AuditTables";
import AuditTotals from "../../components/billing/audit/AuditTotals";
import { amountProblem, readState, writeState } from "../../components/billing/audit/auditState";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LabViewTabs from "../../components/giniflow/lab/LabViewTabs";
import Dropdown from "../../components/ui/Dropdown";
import Pagination from "../../components/ui/Pagination";
import SearchBox from "../../components/ui/SearchBox";
import TableLoading from "../../components/ui/TableLoading";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "./billingReports.css";
import "../../components/billing/reportView/reports.css";
import "../../components/billing/reportView/listTable.css";
import "./auditReport.css";

const VIEWS = {
  bills: { label: "Bills", icon: ReceiptText },
  items: { label: "Bill items", icon: ListChecks },
};
const VIEW_TABS = AUDIT_VIEWS.map((view) => ({ key: view, ...VIEWS[view] }));

export default function AuditReportPage() {
  const [params, setParams] = useSearchParams();
  const today = todayInIndia();
  const state = useMemo(() => readState(params, today), [params, today]);
  const [q, setQ] = useState(state.q);
  const [billNo, setBillNo] = useState(state.filters.bill_no ?? "");
  const exporting = useBillingAuditExport();
  const panelId = useId();
  const billNoId = useId();

  const latest = useRef(state);
  latest.current = state;

  const update = (patch, { keepPage = false } = {}) => {
    const next = { ...latest.current, ...patch };
    if (!keepPage) next.page = 1;
    latest.current = next;
    setParams(writeState(next), { replace: true });
  };

  useEffect(() => {
    if (q.trim() === state.q) return undefined;
    const timer = setTimeout(() => update({ q: q.trim() }), 300);
    return () => clearTimeout(timer);
  }, [q, state.q]);

  useEffect(() => {
    if (state.view !== "bills" || billNo.trim() === (state.filters.bill_no ?? "")) return undefined;
    const timer = setTimeout(
      () => update({ filters: { ...state.filters, bill_no: billNo.trim() } }),
      300,
    );
    return () => clearTimeout(timer);
  }, [billNo, state.filters.bill_no, state.view]);

  const problem = auditRangeProblem(state) || amountProblem(state.filters);
  const asked = {
    q: state.q,
    from: state.from,
    to: state.to,
    from_time: state.from_time,
    to_time: state.to_time,
    ...state.filters,
  };
  const report = useBillingAudit(
    state.view,
    { ...asked, page: state.page, page_size: state.page_size },
    !problem,
  );
  const data = report.data;
  const rows = data?.rows ?? [];
  const total = state.view === "bills" ? data?.totals?.bills : data?.totals?.items;

  const clearAll = () => {
    setQ("");
    setBillNo("");
    setParams(writeState({ ...readState(new URLSearchParams(), today), view: state.view }), {
      replace: true,
    });
  };

  const pristine =
    !q &&
    !billNo &&
    writeState(state).toString() ===
      writeState({ ...readState(new URLSearchParams(), today), view: state.view }).toString();

  const changeView = (view) => {
    setQ("");
    setBillNo("");
    setParams(
      writeState({
        ...readState(new URLSearchParams({ view }), today),
        from: state.from,
        to: state.to,
        from_time: state.from_time,
        to_time: state.to_time,
      }),
      {
        replace: true,
      },
    );
  };

  const download = async () => {
    try {
      saveBlob(await exporting.mutateAsync({ view: state.view, filters: asked }));
      toast("Excel file downloaded", "success");
    } catch (err) {
      toast(requestErrorOf(err, "Could not export the report"), "error", 6000);
    }
  };

  return (
    <div className="gf lab-room brpt blist baudit">
      <StationBar
        icon={<Ico as={FileText} size={16} />}
        title="Billing audit"
        sub={state.from && state.to ? rangeLabel(state.from, state.to) : ""}
        showStations={false}
        tools={
          <>
            <SearchBox
              value={q}
              onChange={(value) => setQ(value.slice(0, AUDIT_SEARCH_MAX))}
              placeholder="Search patient, UHID, Health ID, phone or bill no"
              alwaysOpen
            />
            <button
              type="button"
              className="station-bar-btn station-bar-btn--primary"
              disabled={!!problem || exporting.isPending || !total}
              onClick={download}
            >
              <Ico as={Download} />
              {exporting.isPending ? "Preparing…" : "Export Excel"}
            </button>
          </>
        }
      />
      <div className="scroll">
        <div className="inner">
          <LabViewTabs
            tabs={VIEW_TABS}
            view={state.view}
            onView={(view) => state.view !== view && changeView(view)}
            label="Report"
            panelId={panelId}
          />
          <div
            id={panelId}
            role="tabpanel"
            aria-label={VIEWS[state.view].label}
            aria-busy={report.isFetching}
            className="flow-root fset bill-ui bill-ui--brand audit-page"
          >
            <div className="audit-filters" role="search" aria-label="Billing audit filters">
              <AuditRange state={state} today={today} onRange={(patch) => update(patch)} />
              <div className="audit-searchbar">
                {state.view === "bills" ? (
                  <>
                    <label className="sr-only" htmlFor={billNoId}>
                      Bill number
                    </label>
                    <input
                      id={billNoId}
                      type="search"
                      className="jb-assign audit-billno"
                      value={billNo}
                      maxLength={60}
                      onChange={(e) => setBillNo(e.target.value)}
                      placeholder="Bill number (e.g. GH26-001280)"
                    />
                  </>
                ) : null}
                <div className="audit-select audit-status">
                  <Dropdown
                    value={state.filters.status}
                    options={[{ value: "", label: "All statuses" }, ...AUDIT_STATUSES]}
                    onChange={(status) => update({ filters: { ...state.filters, status } })}
                    ariaLabel="Bill status"
                  />
                </div>
                <AuditMoreFilters
                  view={state.view}
                  filters={state.filters}
                  options={data?.options}
                  onChange={(filters) => update({ filters })}
                />
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini"
                  disabled={pristine}
                  onClick={clearAll}
                >
                  <RotateCcw size={13} aria-hidden="true" /> Reset
                </button>
              </div>
              {problem ? (
                <p className="audit-error" role="alert">
                  {problem}
                </p>
              ) : null}
            </div>

            {problem ? null : report.isError ? (
              <LoadFailed
                title="Unable to load the billing audit"
                error={report.error}
                onRetry={report.refetch}
              />
            ) : !data ? (
              <div className="lab-stage">
                <LoadingRows page label="Loading the billing audit" type="table" rows={8} />
              </div>
            ) : (
              <>
                <AuditTotals view={state.view} totals={data.totals} />
                <AuditBreakdown view={state.view} totals={data.totals} />
                <LabSection
                  icon={VIEWS[state.view].icon}
                  tone="received"
                  title={state.view === "bills" ? "Bills in this report" : "Items in this report"}
                  count={total}
                >
                  {rows.length ? (
                    <div className="bill-stack">
                      <div
                        className="fset__scroll fset__scroll--wide audit-scroll"
                        role="region"
                        aria-label={`${VIEWS[state.view].label} list`}
                        tabIndex={0}
                      >
                        <TableLoading loading={report.isFetching} />
                        {state.view === "bills" ? (
                          <BillsTable rows={rows} first={(state.page - 1) * state.page_size + 1} />
                        ) : (
                          <ItemsTable rows={rows} />
                        )}
                      </div>
                      <Pagination
                        page={data.page}
                        pageSize={data.page_size}
                        total={total}
                        onChange={(next) => update({ page: next }, { keepPage: true })}
                        onPageSizeChange={(page_size) => update({ page_size })}
                        pageSizeOptions={AUDIT_PAGE_SIZES}
                        disabled={report.isFetching}
                        unit={state.view === "bills" ? "bills" : "items"}
                      />
                    </div>
                  ) : (
                    <LabEmpty
                      icon={SearchX}
                      title={`No ${state.view === "bills" ? "bills" : "bill items"} match these filters`}
                      action={{ label: "Clear filters", onClick: clearAll }}
                    >
                      Try a wider date range or clear the filters.
                    </LabEmpty>
                  )}
                </LabSection>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
