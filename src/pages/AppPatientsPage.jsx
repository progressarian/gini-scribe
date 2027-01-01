import { useEffect, useMemo, useState } from "react";
import { SearchX, Smartphone, Users } from "lucide-react";
import { useAppPatientConditions, useAppPatients } from "../queries/hooks/useAppPatients";
import AppPatientFilters, { NO_FILTERS } from "../components/appPatients/AppPatientFilters";
import AppPatientsTable from "../components/appPatients/AppPatientsTable";
import ListPager from "../components/billing/reportView/ListPager";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import Ico from "../components/giniflow/Ico";
import LoadingRows from "../components/giniflow/LoadingRows";
import StationBar from "../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../components/giniflow/lab/LabSection";
import SearchBox from "../components/ui/SearchBox";
import TableLoading from "../components/ui/TableLoading";
import "../styles/flow.css";
import "../styles/giniflow-station.css";
import "../components/giniflow/lab/labRoom.css";
import "../components/billing/reportView/reports.css";
import "../components/billing/reportView/listTable.css";
import "../components/appPatients/appPatients.css";

const PAGE_SIZE = 25;
const NO_CONDITIONS = [];

export default function AppPatientsPage() {
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const conditions = useAppPatientConditions().data ?? NO_CONDITIONS;

  useEffect(() => {
    if (search.trim() === asked) return undefined;
    const timer = setTimeout(() => {
      setAsked(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, asked]);

  const patients = useAppPatients(
    useMemo(
      () => ({
        page,
        limit: PAGE_SIZE,
        sort: filters.sort,
        dir: filters.dir,
        ...(asked ? { q: asked } : {}),
        ...(filters.profile !== "all" ? { profile: filters.profile } : {}),
        ...(filters.condition ? { condition: filters.condition } : {}),
      }),
      [page, filters, asked],
    ),
  );
  const data = patients.data;
  const rows = data?.data ?? [];
  const total = data?.total ?? 0;
  const narrowed = Boolean(asked || filters.profile !== "all" || filters.condition);

  const changeFilters = (next) => {
    setFilters(next);
    setPage(1);
  };
  const clearAll = () => {
    setSearch("");
    setAsked("");
    changeFilters({ ...filters, profile: "all", condition: "" });
  };

  return (
    <div className="gf lab-room brpt blist appt">
      <StationBar
        icon={<Ico as={Smartphone} size={16} />}
        title="App patients"
        sub="On the MyHealth Genie app, not yet Gini hospital patients"
        showStations={false}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder="Search by name or phone"
              label="Search app patients"
              alwaysOpen
            />
            <AppPatientFilters filters={filters} conditions={conditions} onApply={changeFilters} />
            {narrowed ? (
              <button type="button" className="station-bar-btn" onClick={clearAll}>
                Clear filters
              </button>
            ) : null}
          </>
        }
      />
      <div className="scroll">
        <div className="inner">
          <div
            className={`lab-queue${patients.isPlaceholderData ? " is-stale" : ""}`}
            aria-busy={patients.isFetching}
          >
            {patients.isError ? (
              <LoadFailed
                title="Unable to load app patients"
                error={patients.error}
                onRetry={patients.refetch}
              />
            ) : !data ? (
              <div className="lab-stage">
                <LoadingRows label="Loading app patients" type="table" rows={8} />
              </div>
            ) : (
              <LabSection
                icon={Users}
                tone="received"
                title={narrowed ? "Matching patients" : "All app patients"}
                count={total}
              >
                {rows.length ? (
                  <>
                    <div
                      className="brpt-scroll"
                      role="region"
                      aria-label="App patients list"
                      tabIndex={0}
                    >
                      <TableLoading loading={patients.isFetching} />
                      <AppPatientsTable rows={rows} />
                    </div>
                    <ListPager
                      data={{
                        rows,
                        page: data.page ?? page,
                        page_size: PAGE_SIZE,
                        pages: data.totalPages ?? 1,
                      }}
                      total={total}
                      unit="patients"
                      label="App patients pages"
                      onPage={setPage}
                    />
                  </>
                ) : narrowed ? (
                  <LabEmpty
                    icon={SearchX}
                    title="No patients found"
                    action={{ label: "Clear filters", onClick: clearAll }}
                  >
                    No app patients match this search and these filters.
                  </LabEmpty>
                ) : (
                  <LabEmpty icon={Smartphone} title="No app patients yet">
                    People who sign up on the app appear here.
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
