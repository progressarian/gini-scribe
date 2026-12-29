import { useMemo, useState } from "react";
import { Pill, SearchX } from "lucide-react";
import DatePicker from "../components/DatePicker.jsx";
import { requestErrorOf } from "../components/billing/format";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import LoadingRows from "../components/giniflow/LoadingRows";
import { LabEmpty } from "../components/giniflow/lab/LabSection";
import ListEnd from "../components/medicineRequests/ListEnd";
import PatientGroup from "../components/medicineRequests/PatientGroup";
import RefillRequestRow from "../components/medicineRequests/RefillRequestRow";
import RequestsShell from "../components/medicineRequests/RequestsShell";
import StateTiles from "../components/medicineRequests/StateTiles";
import { REFILL_STATES, stateIn } from "../components/medicineRequests/requestStates";
import { groupByPatient, patientName } from "../components/medicineRequests/requestText";
import SearchBox from "../components/ui/SearchBox";
import useDebounced from "../hooks/useDebounced";
import {
  useRefillCounts,
  useRefillDecision,
  useRefillRequests,
} from "../queries/hooks/useMedicineRequests";
import { toast } from "../stores/uiStore";
import { istToday } from "../components/billing/counter/CounterDate";

const DATE_STYLE = {
  height: 32,
  padding: "0 28px 0 32px",
  borderColor: "var(--bd2)",
  borderRadius: 8,
  fontSize: 12,
  fontWeight: 600,
};
const GROUPING = {
  isCurrent: ({ status }) => status === "pending" || status === "approved",
  at: ({ requested_at }) => requested_at,
};
const startOf = (day) => (day ? new Date(`${day}T00:00:00`).toISOString() : "");
const endOf = (day) => (day ? new Date(`${day}T23:59:59.999`).toISOString() : "");

export default function RefillsPage() {
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const patient = useDebounced(search.trim(), 300);

  const filters = { patient, from: startOf(from), to: endOf(to) };
  const counts = useRefillCounts(filters);
  const list = useRefillRequests({ ...filters, status });
  const decision = useRefillDecision();

  const requests = useMemo(
    () => (list.data?.pages || []).flatMap((page) => page?.rows || []),
    [list.data],
  );
  const groups = useMemo(() => groupByPatient(requests, GROUPING), [requests]);
  const filtered = Boolean(search || from || to || status !== "all");

  const clear = () => {
    setSearch("");
    setFrom("");
    setTo("");
    setStatus("all");
  };

  const decide = async (request, next, reason) => {
    try {
      await decision.mutateAsync({
        id: request.id,
        status: next,
        ...(next === "rejected" ? { reject_reason: reason } : {}),
      });
      toast(
        `${patientName(request)}: refill ${stateIn(REFILL_STATES, next).label.toLowerCase()}`,
        "success",
      );
      return true;
    } catch (e) {
      toast(requestErrorOf(e, "Could not update the refill"), "error");
      return false;
    }
  };

  const refresh = () => {
    counts.refetch();
    list.refetch();
  };

  return (
    <RequestsShell
      icon={Pill}
      title="Medicine refills"
      info="Refills patients asked for in the app"
      failed={list.isError}
      onRefresh={refresh}
      refreshing={list.isRefetching && !list.isFetchingNextPage}
      tools={
        <>
          <SearchBox
            value={search}
            onChange={setSearch}
            label="Search refills by patient"
            placeholder="Patient name, file no, phone…"
            alwaysOpen
          />
          <div className="mreq-dates" role="group" aria-label="Requested between">
            <DatePicker
              value={from}
              onChange={setFrom}
              maxDate={to || istToday()}
              placeholder="From date"
              ariaLabel="From date"
              style={DATE_STYLE}
            />
            <DatePicker
              value={to}
              onChange={setTo}
              minDate={from}
              maxDate={istToday()}
              placeholder="To date"
              ariaLabel="To date"
              style={DATE_STYLE}
            />
          </div>
          {filtered ? (
            <button type="button" className="station-bar-btn mreq-clear" onClick={clear}>
              Clear filters
            </button>
          ) : null}
        </>
      }
    >
      <div
        className={`lab-queue${list.isPlaceholderData ? " is-stale" : ""}`}
        aria-busy={list.isFetching}
      >
        <StateTiles
          states={REFILL_STATES}
          counts={counts.data}
          loading={counts.isLoading}
          value={status}
          onChange={setStatus}
          label="Filter refills by status"
        />
        {list.isLoading ? (
          <div className="lab-stage">
            <LoadingRows page label="Loading refills" rows={6} />
          </div>
        ) : !list.data ? (
          <LoadFailed title="Unable to load refills" error={list.error} onRetry={list.refetch} />
        ) : groups.length ? (
          <>
            {groups.map((group) => (
              <PatientGroup
                key={group.patient_id}
                group={group}
                pastLabel="Fulfilled and rejected"
                renderRow={(request) => (
                  <RefillRequestRow key={request.id} request={request} onDecide={decide} />
                )}
              />
            ))}
            <ListEnd
              query={list}
              shown={requests.length}
              total={list.data.pages[0]?.total ?? 0}
              noun="request"
            />
          </>
        ) : (
          <LabEmpty
            icon={filtered ? SearchX : Pill}
            title={filtered ? "No refills match these filters" : "No refill requests yet"}
            action={filtered ? { label: "Clear filters", onClick: clear } : null}
          >
            Refills that patients ask for in the app appear here.
          </LabEmpty>
        )}
      </div>
    </RequestsShell>
  );
}
