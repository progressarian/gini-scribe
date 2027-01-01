import { useEffect, useId, useState } from "react";
import { CalendarClock, CircleCheck, Download, HandCoins, Receipt, SearchX } from "lucide-react";
import { DUE_AGES } from "../../../shared/billingVocab";
import { useDuesExport, useDuesRegister } from "../../queries/hooks/useBillingDues";
import { toast } from "../../stores/uiStore";
import { fromPaise, requestErrorOf } from "../../components/billing/format";
import { saveBlob } from "../../components/billing/importText";
import DuesFilters from "../../components/billing/dues/DuesFilters";
import DuesTable from "../../components/billing/dues/DuesTable";
import DuesTiles from "../../components/billing/dues/DuesTiles";
import { NO_FILTERS, isNarrowed } from "../../components/billing/dues/duesFilterState";
import ListPager from "../../components/billing/reportView/ListPager";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LabViewTabs from "../../components/giniflow/lab/LabViewTabs";
import SearchBox from "../../components/ui/SearchBox";
import TableLoading from "../../components/ui/TableLoading";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "../flow/FlowSettings.css";
import "./billing.css";
import "./billingUi.css";
import "../../components/billing/reportView/reports.css";
import "../../components/billing/reportView/listTable.css";
import "../../components/billing/dues/dues.css";

const ALL_AGES = "all";
const SEARCH_MAX = 100;
const AGE_TABS = [
  { key: ALL_AGES, label: "All dues", icon: Receipt },
  ...DUE_AGES.map((age) => ({ key: age.key, label: age.label, icon: CalendarClock })),
];

const billsText = (count) => (count === 1 ? "1 bill" : `${count} bills`);

export default function DuesRegisterPage() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const exporting = useDuesExport();
  const panelId = useId();

  useEffect(() => {
    const timer = setTimeout(() => setSearch(filters.q.trim()), 250);
    return () => clearTimeout(timer);
  }, [filters.q]);

  const asked = { ...filters, q: search };
  const register = useDuesRegister({ ...asked, page });
  const data = register.data;
  const totals = data?.totals ?? { bills: 0, outstanding: 0 };
  const age = filters.age || ALL_AGES;

  const changeFilters = (next) => {
    setFilters(next);
    setPage(1);
  };
  const clearFilters = () => changeFilters(NO_FILTERS);
  const download = async () => {
    try {
      saveBlob(await exporting.mutateAsync(asked));
    } catch (err) {
      toast(requestErrorOf(err, "Could not export the dues"), "error", 6000);
    }
  };

  return (
    <div className="gf lab-room brpt blist">
      <StationBar
        icon={<Ico as={HandCoins} size={16} />}
        title="Dues"
        sub="Final bills still to be paid"
        showStations={false}
        tools={
          <>
            <SearchBox
              value={filters.q}
              onChange={(q) => changeFilters({ ...filters, q: q.slice(0, SEARCH_MAX) })}
              placeholder="Search name, file no, phone or bill no"
              alwaysOpen
            />
            <DuesFilters filters={filters} options={data?.options} onChange={changeFilters} />
            <button
              type="button"
              className="station-bar-btn station-bar-btn--primary"
              disabled={exporting.isPending || !totals.bills}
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
            tabs={AGE_TABS}
            view={age}
            onView={(key) => changeFilters({ ...filters, age: key === ALL_AGES ? "" : key })}
            label="How long the bill has been waiting"
            panelId={panelId}
          />
          <div
            id={panelId}
            role="tabpanel"
            aria-label={AGE_TABS.find((tab) => tab.key === age).label}
            aria-busy={register.isFetching}
            className={`lab-queue${register.isPlaceholderData ? " is-stale" : ""}`}
          >
            {register.isError ? (
              <LoadFailed
                title="Unable to load the dues"
                error={register.error}
                onRetry={register.refetch}
              />
            ) : !data ? (
              <div className="lab-stage">
                <LoadingRows label="Loading the dues" type="table" rows={8} />
              </div>
            ) : (
              <>
                <DuesTiles totals={totals} />
                <LabSection
                  icon={Receipt}
                  tone="received"
                  title="Unpaid bills"
                  detail={
                    <span data-testid="dues-total" aria-live="polite">
                      <strong>{billsText(totals.bills)}</strong> ·{" "}
                      <strong>{fromPaise(totals.outstanding)}</strong> due
                    </span>
                  }
                >
                  {data.rows.length ? (
                    <>
                      <div
                        className="brpt-scroll"
                        role="region"
                        aria-label="Dues list"
                        tabIndex={0}
                      >
                        <TableLoading loading={register.isFetching} />
                        <DuesTable rows={data.rows} />
                      </div>
                      <ListPager
                        data={data}
                        total={totals.bills}
                        unit="bills"
                        label="Dues pages"
                        onPage={setPage}
                      />
                    </>
                  ) : isNarrowed(filters) ? (
                    <LabEmpty
                      icon={SearchX}
                      title="No dues found"
                      action={{ label: "Clear filters", onClick: clearFilters }}
                    >
                      No unpaid bills match this search and these filters.
                    </LabEmpty>
                  ) : (
                    <LabEmpty icon={CircleCheck} title="No dues">
                      Every final bill has been paid.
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
