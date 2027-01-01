import { useId, useState } from "react";
import {
  BadgeIndianRupee,
  CircleCheck,
  Clock,
  Download,
  ListChecks,
  Printer,
  SearchX,
} from "lucide-react";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions";
import { useClaimsExport, useClaimsRegister } from "../../queries/hooks/useBillingClaims";
import { toast } from "../../stores/uiStore";
import { fromPaise, requestErrorOf } from "../../components/billing/format";
import { saveBlob } from "../../components/billing/importText";
import ClaimsFilters from "../../components/billing/claims/ClaimsFilters";
import ClaimsTiles from "../../components/billing/claims/ClaimsTiles";
import ClearClaimsDialog from "../../components/billing/claims/ClearClaimsDialog";
import ClearedClaimsTable from "../../components/billing/claims/ClearedClaimsTable";
import PendingClaimsTable from "../../components/billing/claims/PendingClaimsTable";
import PrintableClaims from "../../components/billing/claims/PrintableClaims";
import UndoClearDialog from "../../components/billing/claims/UndoClearDialog";
import { NO_FILTERS, billsText } from "../../components/billing/claims/claimText";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LabViewTabs from "../../components/giniflow/lab/LabViewTabs";
import TableLoading from "../../components/ui/TableLoading";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "../../components/billing/reportView/reports.css";
import "../../components/billing/reportView/listTable.css";
import "../../components/billing/claims/claims.css";

const TABS = [
  { key: "pending", label: "Pending", icon: Clock },
  { key: "cleared", label: "Cleared", icon: CircleCheck },
];

export default function CghsRegisterPage() {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canUndo = hasCapability(role, CAPABILITIES.ADMIN);
  const [tab, setTab] = useState("pending");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selected, setSelected] = useState(() => new Set());
  const [clearing, setClearing] = useState(null);
  const [undoing, setUndoing] = useState(null);
  const shownFilters = tab === "cleared" ? filters : { ...filters, reference: "" };
  const register = useClaimsRegister(tab, shownFilters);
  const exporting = useClaimsExport();
  const panelId = useId();

  const rows = register.data?.rows ?? [];
  const truncated = Boolean(register.data?.truncated);
  const totals = register.data?.totals ?? { count: 0, amount: 0 };
  const chosen = rows.filter((row) => selected.has(row.bill_id));
  const chosenAmount = chosen.reduce((sum, row) => sum + row.claim, 0);
  const narrowed = Object.values(shownFilters).some(Boolean);
  const allChosen = rows.length > 0 && chosen.length === rows.length;

  const changeFilters = (next) => {
    setFilters(next);
    setSelected(new Set());
  };
  const changeTab = (next) => {
    setTab(next);
    setSelected(new Set());
  };
  const toggle = (billId) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(billId)) next.delete(billId);
      else next.add(billId);
      return next;
    });
  const done = (message) => {
    setClearing(null);
    setUndoing(null);
    setSelected(new Set());
    toast(message, "success");
  };
  const download = async () => {
    try {
      saveBlob(await exporting.mutateAsync({ tab, filters: shownFilters }));
    } catch (err) {
      toast(requestErrorOf(err, "Could not export the list"), "error", 6000);
    }
  };

  return (
    <div className="gf lab-room brpt blist cghs-page">
      <StationBar
        icon={<Ico as={BadgeIndianRupee} size={16} />}
        title="CGHS register"
        sub="Claims and their payments"
        showStations={false}
        tools={
          <>
            <ClaimsFilters
              tab={tab}
              filters={filters}
              options={register.data?.options}
              onChange={changeFilters}
            />
            {tab === "pending" ? (
              <button
                type="button"
                className="station-bar-btn"
                disabled={!rows.length || truncated || register.isPlaceholderData}
                title={truncated ? "Narrow the filters to print the whole list" : undefined}
                onClick={() => window.print()}
              >
                <Ico as={Printer} />
                Print pending list
              </button>
            ) : null}
            <button
              type="button"
              className="station-bar-btn station-bar-btn--primary"
              disabled={exporting.isPending}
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
          <LabViewTabs
            tabs={TABS}
            view={tab}
            onView={changeTab}
            label="Register"
            panelId={panelId}
          />
          <div
            id={panelId}
            role="tabpanel"
            aria-label={TABS.find((t) => t.key === tab).label}
            aria-busy={register.isFetching}
            className={`lab-queue${register.isPlaceholderData ? " is-stale" : ""}`}
          >
            {register.isError ? (
              <LoadFailed
                title="Unable to load the register"
                error={register.error}
                onRetry={register.refetch}
              />
            ) : !register.data ? (
              <div className="lab-stage">
                <LoadingRows label="Loading the register" type="table" rows={8} />
              </div>
            ) : (
              <>
                <ClaimsTiles
                  tab={tab}
                  totals={totals}
                  chosen={{ count: chosen.length, amount: chosenAmount }}
                />
                <LabSection
                  icon={tab === "pending" ? Clock : CircleCheck}
                  tone={tab === "pending" ? "received" : "reported"}
                  title={tab === "pending" ? "Pending claims" : "Cleared claims"}
                  detail={
                    <span className="cghs-totals" aria-live="polite">
                      <strong>{billsText(totals.count)}</strong> ·{" "}
                      <strong>{fromPaise(totals.amount)}</strong> {tab}
                    </span>
                  }
                  action={
                    tab === "pending" && rows.length ? (
                      <div className="cghs-actions">
                        <button
                          type="button"
                          className="station-bar-btn"
                          onClick={() =>
                            setSelected(
                              allChosen ? new Set() : new Set(rows.map((row) => row.bill_id)),
                            )
                          }
                        >
                          <Ico as={ListChecks} />
                          {allChosen ? "Select none" : "Select all filtered"}
                        </button>
                        <button
                          type="button"
                          className="station-bar-btn station-bar-btn--primary"
                          disabled={!chosen.length}
                          onClick={() => setClearing(chosen)}
                        >
                          Clear selected
                          {chosen.length ? ` (${chosen.length} · ${fromPaise(chosenAmount)})` : ""}
                        </button>
                      </div>
                    ) : null
                  }
                >
                  {truncated ? (
                    <p className="cghs-note" role="status">
                      Showing the first {rows.length}. Narrow the filters to see the rest.
                    </p>
                  ) : null}
                  {rows.length ? (
                    <div
                      className="brpt-scroll"
                      role="region"
                      aria-label={tab === "pending" ? "Pending claims list" : "Cleared claims list"}
                      tabIndex={0}
                    >
                      <TableLoading loading={register.isFetching} />
                      {tab === "pending" ? (
                        <PendingClaimsTable
                          rows={rows}
                          selected={selected}
                          onToggle={toggle}
                          onClearOne={(row) => setClearing([row])}
                        />
                      ) : (
                        <ClearedClaimsTable rows={rows} canUndo={canUndo} onUndo={setUndoing} />
                      )}
                    </div>
                  ) : narrowed ? (
                    <LabEmpty
                      icon={SearchX}
                      title={
                        tab === "pending" ? "No pending claims found" : "No cleared claims found"
                      }
                      action={{ label: "Clear filters", onClick: () => changeFilters(NO_FILTERS) }}
                    >
                      No claims match these filters.
                    </LabEmpty>
                  ) : (
                    <LabEmpty
                      icon={CircleCheck}
                      title={tab === "pending" ? "No claims are pending" : "No claims cleared yet"}
                    >
                      {tab === "pending"
                        ? "Every claim has been paid."
                        : "Claims appear here once their payment is recorded."}
                    </LabEmpty>
                  )}
                </LabSection>
              </>
            )}
          </div>
        </div>
      </div>

      {tab === "pending" ? (
        <PrintableClaims rows={rows} totals={totals} filters={shownFilters} />
      ) : null}
      {clearing ? (
        <ClearClaimsDialog
          key={clearing.map((row) => row.bill_id).join()}
          bills={clearing}
          onClose={() => setClearing(null)}
          onDone={done}
        />
      ) : null}
      {undoing ? (
        <UndoClearDialog row={undoing} onClose={() => setUndoing(null)} onDone={done} />
      ) : null}
    </div>
  );
}
