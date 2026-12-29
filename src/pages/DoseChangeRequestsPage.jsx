import { useMemo, useState } from "react";
import { Scale, SearchX } from "lucide-react";
import { requestErrorOf } from "../components/billing/format";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import DoseChangeRequestCard from "../components/doseChange/DoseChangeRequestCard.jsx";
import LoadingRows from "../components/giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../components/giniflow/lab/LabSection";
import ListEnd from "../components/medicineRequests/ListEnd";
import RequestsShell from "../components/medicineRequests/RequestsShell";
import StateTiles from "../components/medicineRequests/StateTiles";
import { DOSE_STATES, stateIn } from "../components/medicineRequests/requestStates";
import { patientName } from "../components/medicineRequests/requestText";
import SearchBox from "../components/ui/SearchBox";
import useDebounced from "../hooks/useDebounced";
import {
  useDoseCounts,
  useDoseDecision,
  useDoseRequests,
} from "../queries/hooks/useMedicineRequests";
import useAuthStore from "../stores/authStore.js";
import { toast } from "../stores/uiStore";

const askedAt = (request) => new Date(request.requested_at || 0).getTime();
const isPending = (request) => (request.status || "pending") === "pending";

const pendingFirst = (rows) => [
  ...rows.filter(isPending).sort((a, b) => askedAt(a) - askedAt(b)),
  ...rows.filter((row) => !isPending(row)).sort((a, b) => askedAt(b) - askedAt(a)),
];

export default function DoseChangeRequestsPage() {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const [status, setStatus] = useState("pending");
  const [search, setSearch] = useState("");
  const patient = useDebounced(search.trim(), 300);

  const counts = useDoseCounts({ patient });
  const list = useDoseRequests({ patient, status });
  const decision = useDoseDecision();
  const requests = useMemo(
    () => pendingFirst((list.data?.pages || []).flatMap((page) => page?.rows || [])),
    [list.data],
  );
  const state = stateIn(DOSE_STATES, status);
  const total = list.data?.pages?.[0]?.total ?? 0;

  const decide = async (request, payload) => {
    try {
      await decision.mutateAsync({
        id: request.id,
        ...payload,
        doctor_id: doctor?.id || doctor?.email || "",
      });
      toast(`${patientName(request)}: dose change ${payload.status}`, "success");
    } catch (e) {
      toast(requestErrorOf(e, "Could not save the decision"), "error");
    }
  };

  const refresh = () => {
    counts.refetch();
    list.refetch();
  };

  return (
    <RequestsShell
      icon={Scale}
      title="Dose change requests"
      info="Dose changes patients asked for in the app"
      failed={list.isError}
      onRefresh={refresh}
      refreshing={list.isRefetching && !list.isFetchingNextPage}
      tools={
        <SearchBox
          value={search}
          onChange={setSearch}
          label="Search dose changes by patient"
          placeholder="Patient name, file no, phone…"
          alwaysOpen
        />
      }
    >
      <div
        className={`lab-queue${list.isPlaceholderData ? " is-stale" : ""}`}
        aria-busy={list.isFetching}
      >
        <StateTiles
          states={DOSE_STATES}
          counts={counts.data}
          loading={counts.isLoading}
          value={status}
          onChange={setStatus}
          label="Filter dose changes by status"
        />
        {list.isLoading ? (
          <div className="lab-stage">
            <LoadingRows page label="Loading dose change requests" rows={6} />
          </div>
        ) : !list.data ? (
          <LoadFailed
            title="Unable to load dose change requests"
            error={list.error}
            onRetry={list.refetch}
          />
        ) : (
          <LabSection
            icon={state.icon}
            tone={state.tone}
            title={status === "all" ? "All requests" : `${state.label} requests`}
            count={list.isPlaceholderData ? undefined : total}
          >
            {requests.length ? (
              <div className="mreq-grid">
                {requests.map((request) => (
                  <DoseChangeRequestCard
                    key={request.id}
                    request={request}
                    onDecide={(payload) => decide(request, payload)}
                  />
                ))}
              </div>
            ) : (
              <LabEmpty
                icon={patient ? SearchX : Scale}
                title={
                  patient
                    ? `No requests match “${patient}”`
                    : status === "all"
                      ? "No dose change requests yet"
                      : `No ${status} requests`
                }
                action={patient ? { label: "Clear search", onClick: () => setSearch("") } : null}
              >
                Dose changes that patients ask for in the app appear here.
              </LabEmpty>
            )}
          </LabSection>
        )}
        {requests.length ? (
          <ListEnd query={list} shown={requests.length} total={total} noun="request" />
        ) : null}
      </div>
    </RequestsShell>
  );
}
