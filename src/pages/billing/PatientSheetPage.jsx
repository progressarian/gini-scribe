import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, RotateCcw, SearchX, Sheet } from "lucide-react";
import {
  AUDIT_PAGE_SIZES,
  AUDIT_SEARCH_MAX,
  auditRangeProblem,
} from "../../../shared/billingAudit";
import { usePatientSheet, usePatientSheetExport } from "../../queries/hooks/useBillingPatientSheet";
import useDebounced from "../../hooks/useDebounced";
import { toast } from "../../stores/uiStore";
import { requestErrorOf } from "../../components/billing/format";
import { saveBlob } from "../../components/billing/importText";
import { todayInIndia } from "../../components/billing/RequestFilters";
import { rangeLabel } from "../../components/billing/dashboard/dashboardText";
import AuditRange from "../../components/billing/audit/AuditRange";
import SheetFilters from "../../components/billing/patientSheet/SheetFilters";
import SheetTable from "../../components/billing/patientSheet/SheetTable";
import { readSheetState, writeSheetState } from "../../components/billing/patientSheet/sheetState";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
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
import "./patientSheet.css";

const SEARCH_WAIT_MS = 300;

export default function PatientSheetPage() {
  const [params, setParams] = useSearchParams();
  const today = todayInIndia();
  const state = useMemo(() => readSheetState(params, today), [params, today]);
  const [q, setQ] = useState(state.q);
  const exporting = usePatientSheetExport();
  const latest = useRef(state);
  latest.current = state;

  const update = (patch, { keepPage = false } = {}) => {
    const next = { ...latest.current, ...patch };
    if (!keepPage) next.page = 1;
    latest.current = next;
    setParams(writeSheetState(next), { replace: true });
  };

  useEffect(() => {
    if (q.trim() === state.q) return undefined;
    const timer = setTimeout(() => update({ q: q.trim() }), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [q, state.q]);

  const problem = auditRangeProblem(state);
  const asked = {
    q: state.q,
    from: state.from,
    to: state.to,
    from_time: state.from_time,
    to_time: state.to_time,
    ...state.filters,
  };
  const settledFilters = useDebounced(state.filters, SEARCH_WAIT_MS);
  const sheet = usePatientSheet(
    { ...asked, ...settledFilters, page: state.page, page_size: state.page_size },
    !problem,
  );
  const data = sheet.data;
  const count = data?.total.count ?? 0;

  const clearAll = () => {
    setQ("");
    setParams(new URLSearchParams(), { replace: true });
  };

  const download = async () => {
    try {
      saveBlob(await exporting.mutateAsync(asked));
      toast("Excel file downloaded", "success");
    } catch (error) {
      toast(requestErrorOf(error, "Could not export the OPD master sheet"), "error", 6000);
    }
  };

  return (
    <div className="gf lab-room brpt blist baudit">
      <StationBar
        icon={<Ico as={Sheet} size={16} />}
        title="OPD master sheet"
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
              disabled={!!problem || exporting.isPending || !count}
              onClick={download}
            >
              <Ico as={Download} />
              {exporting.isPending ? "Preparing…" : "Download Excel"}
            </button>
          </>
        }
      />
      <div className="scroll">
        <div className="inner">
          <div
            className="flow-root fset bill-ui bill-ui--brand audit-page"
            aria-busy={sheet.isFetching}
          >
            <div className="audit-filters" role="search" aria-label="OPD master sheet filters">
              <AuditRange state={state} today={today} onRange={(patch) => update(patch)} />
              <div className="audit-searchbar">
                <SheetFilters
                  filters={state.filters}
                  options={data?.options}
                  onChange={(filters) => update({ filters })}
                />
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini"
                  disabled={!q && !params.toString()}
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
            {problem ? null : sheet.isError ? (
              <LoadFailed
                title="Unable to load the OPD master sheet"
                error={sheet.error}
                onRetry={sheet.refetch}
              />
            ) : !data ? (
              <div className="lab-stage">
                <LoadingRows label="Loading the OPD master sheet" type="table" rows={8} />
              </div>
            ) : (
              <LabSection icon={Sheet} tone="received" title="Patient visits" count={count}>
                {data.rows.length ? (
                  <div className="bill-stack">
                    <p className="psheet-note">
                      Final and fully paid bills, one row per patient per day. Payments are the
                      money received on those bills, on any date, so they can differ from the
                      dashboard, which counts money on the day it was taken.
                    </p>
                    <div
                      className="fset__scroll fset__scroll--wide audit-scroll"
                      role="region"
                      aria-label="OPD master sheet table"
                      tabIndex={0}
                    >
                      <TableLoading loading={sheet.isFetching} />
                      <SheetTable rows={data.rows} total={data.total} pharmacy={data.pharmacy} />
                    </div>
                    <Pagination
                      page={data.page}
                      pageSize={data.page_size}
                      total={count}
                      onChange={(page) => update({ page }, { keepPage: true })}
                      onPageSizeChange={(page_size) => update({ page_size })}
                      pageSizeOptions={AUDIT_PAGE_SIZES}
                      disabled={sheet.isFetching}
                      unit="patient visits"
                    />
                  </div>
                ) : (
                  <LabEmpty
                    icon={SearchX}
                    title="No patient visits match these filters"
                    action={{ label: "Clear filters", onClick: clearAll }}
                  >
                    Only final and fully paid bills are listed. Try a wider date range.
                  </LabEmpty>
                )}
              </LabSection>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
