import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { HeartPulse, MessageCircle, SearchX } from "lucide-react";
import { CAPABILITIES as CAP, hasAnyCapability } from "../../shared/permissions.js";
import { requestErrorOf } from "../components/billing/format";
import LoadFailed from "../components/billing/reportView/LoadFailed";
import Ico from "../components/giniflow/Ico";
import LoadingRows from "../components/giniflow/LoadingRows";
import { LabEmpty } from "../components/giniflow/lab/LabSection";
import PatientGroup from "../components/medicineRequests/PatientGroup";
import RequestsShell from "../components/medicineRequests/RequestsShell";
import SideEffectRow from "../components/medicineRequests/SideEffectRow";
import StateTiles from "../components/medicineRequests/StateTiles";
import { SEVERITIES, SIDE_EFFECT_STATES } from "../components/medicineRequests/requestStates";
import { groupByPatient, patientName } from "../components/medicineRequests/requestText";
import Dropdown from "../components/ui/Dropdown";
import SearchBox from "../components/ui/SearchBox";
import useDebounced from "../hooks/useDebounced";
import {
  SIDE_EFFECTS_LIMIT,
  useSideEffectDecision,
  useSideEffects,
} from "../queries/hooks/useMedicineRequests";
import useAuthStore from "../stores/authStore.js";
import { toast } from "../stores/uiStore";

const EVERYTHING = { status: "all", severity: "all" };
const GROUPING = {
  isCurrent: ({ status }) => status !== "resolved",
  at: ({ reported_at }) => reported_at,
};

const matches = (row, term) =>
  [row.patient_name, row.name, row.medication_name, row.patient_phone, row.patient_file_no]
    .concat(String(row.patient_id))
    .some((value) => value?.toLowerCase().includes(term));

const countBy = (rows, field) =>
  rows.reduce((counts, row) => ({ ...counts, [row[field]]: (counts[row[field]] || 0) + 1 }), {});

export default function SideEffectsPage() {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const [filters, setFilters] = useState(EVERYTHING);
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim().toLowerCase(), 300);

  const all = useSideEffects(EVERYTHING);
  const list = useSideEffects(filters);
  const decision = useSideEffectDecision();

  const counts = useMemo(
    () => all.data && { ...countBy(all.data, "status"), all: all.data.length },
    [all.data],
  );
  const severityOptions = useMemo(() => {
    const bySeverity = countBy(all.data || [], "severity");
    return [
      { value: "all", label: "All severities" },
      ...SEVERITIES.map(({ key, label }) => ({
        value: key,
        label: all.data ? `${label} (${bySeverity[key] || 0})` : label,
      })),
    ];
  }, [all.data]);
  const rows = useMemo(
    () => (list.data || []).filter((row) => !term || matches(row, term)),
    [list.data, term],
  );
  const groups = useMemo(() => groupByPatient(rows, GROUPING), [rows]);

  const canChat = hasAnyCapability(doctor, [CAP.RECEPTION_OPS]);
  const filtered = Boolean(term) || filters.status !== "all" || filters.severity !== "all";
  const clear = () => {
    setSearch("");
    setFilters(EVERYTHING);
  };

  const decide = async (report, status) => {
    try {
      await decision.mutateAsync({ id: report.id, status });
      toast(
        `${patientName(report)}: ${report.name} ${status === "resolved" ? "resolved" : "re-opened"}`,
        "success",
      );
    } catch (e) {
      toast(requestErrorOf(e, "Could not update the side effect"), "error");
    }
  };

  const refresh = () => {
    all.refetch();
    list.refetch();
  };

  return (
    <RequestsShell
      icon={HeartPulse}
      title="Side effects"
      info="Reported by patients in the app"
      failed={list.isError}
      onRefresh={refresh}
      refreshing={list.isRefetching}
      tools={
        <>
          <SearchBox
            value={search}
            onChange={setSearch}
            label="Search side effects"
            placeholder="Patient, symptom, medicine…"
            alwaysOpen
          />
          <Dropdown
            className="mreq-select"
            value={filters.severity}
            options={severityOptions}
            onChange={(severity) => setFilters((f) => ({ ...f, severity }))}
            ariaLabel="Filter by severity"
          />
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
          states={SIDE_EFFECT_STATES}
          counts={counts}
          loading={all.isLoading}
          value={filters.status}
          onChange={(status) => setFilters((f) => ({ ...f, status }))}
          label="Filter side effects by status"
        />
        {list.isLoading ? (
          <div className="lab-stage">
            <LoadingRows page label="Loading side effects" rows={6} />
          </div>
        ) : !list.data ? (
          <LoadFailed
            title="Unable to load side effects"
            error={list.error}
            onRetry={list.refetch}
          />
        ) : groups.length ? (
          <>
            {groups.map((group) => (
              <PatientGroup
                key={group.patient_id}
                group={group}
                pastLabel="Resolved"
                action={
                  canChat ? (
                    <Link
                      className="lab-stage__action"
                      to={`/reception-inbox?patient=${group.patient_id}`}
                      aria-label={`Chat with ${patientName(group)}`}
                    >
                      <Ico as={MessageCircle} size={13} /> Chat
                    </Link>
                  ) : null
                }
                renderRow={(report) => (
                  <SideEffectRow
                    key={report.id}
                    report={report}
                    saving={decision.isPending && decision.variables?.id === report.id}
                    onDecide={decide}
                  />
                )}
              />
            ))}
            <p className="mreq-foot">
              {groups.length} patient{groups.length === 1 ? "" : "s"} · {rows.length} side effect
              {rows.length === 1 ? "" : "s"}
              {list.data.length >= SIDE_EFFECTS_LIMIT
                ? ` · only the latest ${SIDE_EFFECTS_LIMIT} are loaded`
                : ""}
            </p>
          </>
        ) : (
          <LabEmpty
            icon={filtered ? SearchX : HeartPulse}
            title={filtered ? "No side effects match these filters" : "No side effects reported"}
            action={filtered ? { label: "Clear filters", onClick: clear } : null}
          >
            Side effects that patients report in the app appear here.
          </LabEmpty>
        )}
      </div>
    </RequestsShell>
  );
}
