import { useRef } from "react";
import { ArrowDown } from "lucide-react";
import Shimmer from "../../Shimmer";
import { useShiftCollections } from "../../../queries/hooks/useBilling";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../../shared/permissions.js";
import { errorOf } from "../format";
import CollectionTotals from "./shift/CollectionTotals";
import PatientCollections from "./shift/PatientCollections";
import ReceptionistTable from "./shift/ReceptionistTable";
import ShiftFilters from "./shift/ShiftFilters";
import ShiftHistory from "./shift/ShiftHistory";
import ShiftMatch from "./shift/ShiftMatch";
import { useShiftFilters } from "./shift/useShiftFilters";
import "./shift/shift.css";

export default function ShiftPanel() {
  const user = useAuthStore((state) => state.currentDoctor);
  const seesAll = hasCapability(user?.role, CAPABILITIES.BILLING_REPORTS);
  const { filters, update, today, problem } = useShiftFilters();
  const result = useShiftCollections(
    {
      from: filters.from,
      to: filters.to,
      staff: seesAll ? filters.staff : "",
      q: filters.q,
      kind: filters.kind,
      page: filters.page > 1 ? filters.page : "",
    },
    { enabled: !problem },
  );
  const data = problem ? null : result.data;
  const matchRef = useRef(null);

  return (
    <section className="shc" aria-label="Shift">
      <div className="bc-card">
        <header className="shc-head">
          <div>
            <h2 className="shc-head__title">Collections</h2>
            <p className="shc-head__sub">
              {seesAll
                ? "Money taken at every counter, patient by patient"
                : "Money taken on your login, patient by patient"}
            </p>
          </div>
          {!seesAll ? (
            <button
              type="button"
              className="st-btn st-btn-g shc-head__jump"
              onClick={() => matchRef.current?.scrollIntoView({ block: "start" })}
            >
              Go to your shift <ArrowDown size={14} aria-hidden="true" />
            </button>
          ) : null}
        </header>
        <ShiftFilters
          filters={filters}
          update={update}
          today={today}
          problem={problem}
          staffChoices={seesAll ? (result.data?.staff_choices ?? []) : null}
        />
        {data ? <CollectionTotals total={data.total} /> : null}
        {!data && result.isLoading ? <Shimmer type="stats" count={4} /> : null}
        {result.isError ? (
          <div className="bc-err" role="alert">
            {errorOf(result.error, "Could not load the collections")}{" "}
            <button type="button" className="bc-linkbtn" onClick={() => result.refetch()}>
              Try again
            </button>
          </div>
        ) : null}
      </div>

      {data ? (
        <>
          <ReceptionistTable
            people={data.by_staff}
            total={data.total}
            onPick={(id) => update({ staff: id })}
          />
          <PatientCollections
            data={data}
            filters={filters}
            busy={result.isPlaceholderData}
            onPage={(page) => update({ page: page > 1 ? page : "" })}
            onClear={() => update({ q: "", kind: "" })}
          />
        </>
      ) : null}
      {!seesAll ? (
        <div ref={matchRef} className="shc-anchor">
          <ShiftMatch
            shownFrom={filters.from}
            onShowDates={(from) => update({ range: "custom", from, to: today })}
          />
        </div>
      ) : null}
      {data && !seesAll ? <ShiftHistory shifts={data.shifts} /> : null}
    </section>
  );
}
