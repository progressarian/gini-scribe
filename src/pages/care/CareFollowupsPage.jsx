import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CalendarCheck2,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  History,
  HeartHandshake,
  RefreshCw,
  RotateCcw,
  SearchX,
  Users,
} from "lucide-react";
import {
  ACTIVE_STATUSES,
  AVAILABILITY_LABEL,
  BOOKABLE_STATUSES,
  CALL_FILTER_ANY,
  FOLLOWUP_CALL_STATUSES,
  FOLLOWUP_STATUSES,
  SOURCE_LABEL,
} from "../../../shared/careFollowups.js";
import { SPECIALTIES } from "../../../shared/specialties.js";
import DatePicker from "../../components/DatePicker.jsx";
import { requestErrorOf } from "../../components/billing/format";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import StationBar from "../../components/giniflow/StationBar";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import Dropdown from "../../components/ui/Dropdown";
import FormField from "../../components/ui/FormField";
import Pagination from "../../components/ui/Pagination";
import SearchBox from "../../components/ui/SearchBox";
import useDebounced from "../../hooks/useDebounced";
import {
  useCareFollowups,
  useCollectFollowupDay,
  useLogFollowupCall,
  useMarkFollowupBooked,
  useRefreshFollowups,
} from "../../queries/hooks/useCareFollowups";
import { useGhmDoctors } from "../../queries/hooks/useGhm";
import { toast } from "../../stores/uiStore";
import { NewAppointmentModal } from "../GHMPage";
import { CallStatusCell, PatientCell, StatusCell, TargetCell } from "./FollowupCells";
import { OutcomeDialog, PendingDialog, ReopenDialog } from "./FollowupDialogs";
import FollowupDrawer from "./FollowupDrawer";
import OnFloorHolds from "./OnFloorHolds";
import {
  CALL_LABEL,
  bookingPrefill,
  dayText,
  distinctDoctors,
  shiftDay,
  suggestedDoctorIn,
  todayIso,
} from "./followupText";
import TableLoading from "../../components/ui/TableLoading";
import "../../styles/flow.css";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "../flow/FlowSettings.css";
import "../billing/billing.css";
import "../billing/billingUi.css";
import "../billing/deskRequests.css";
import "../GHMPage.css";
import "./careFollowups.css";

const ALL_OPTION = { value: "", label: "All" };
const KIND_OPTIONS = [
  ALL_OPTION,
  { value: "consultant", label: "Consultant / MO / Chief" },
  { value: "specialty", label: "Department / specialty" },
];
const AVAILABILITY_OPTIONS = [
  ALL_OPTION,
  ...Object.entries(AVAILABILITY_LABEL).map(([value, label]) => ({ value, label })),
];
const SPECIALTY_OPTIONS = [
  ALL_OPTION,
  ...SPECIALTIES.map(({ name }) => ({ value: name, label: name })),
];
const withCounts = (options, counts) =>
  options.map(({ value, label }) => ({ value, label: `${label} (${counts[value] || 0})` }));

const EMPTY_FILTERS = {
  status: "open",
  call: "",
  kind: "",
  availability: "",
  specialty: "",
  day: "",
  q: "",
  page: 1,
};

const COLUMNS = ["Patient", "Referred to", "Referred by", "Call status", "Status", "Actions"];

function RowButton({ icon, children, ...props }) {
  return (
    <button type="button" className="flow-btn flow-btn-ghost flow-btn-mini" {...props}>
      <Ico as={icon} size={13} /> {children}
    </button>
  );
}

function FollowupRow({ item, onLog, saving, onBook, onDialog, onHistory }) {
  const active = ACTIVE_STATUSES.includes(item.status);
  const { name } = item.patient;
  return (
    <tr>
      <td data-label="Patient">
        <PatientCell {...item.patient} />
      </td>
      <td data-label="Referred to">
        <TargetCell item={item} />
      </td>
      <td data-label="Referred by">
        {item.orderedBy || "—"}
        <div className="dreq__muted">
          {dayText(item.orderedOn)} · {SOURCE_LABEL[item.source]}
        </div>
      </td>
      <td data-label="Call status">
        <CallStatusCell item={item} onLog={onLog} busy={saving} />
      </td>
      <td data-label="Status">
        <StatusCell item={item} />
      </td>
      <td className="cfu-acts">
        <div>
          {BOOKABLE_STATUSES.includes(item.status) && (
            <button
              type="button"
              className="flow-btn flow-btn-primary flow-btn-mini cfu-acts__main"
              aria-label={`Book ${item.target} for ${name}`}
              onClick={() => onBook(item)}
            >
              <Ico as={CalendarPlus} size={13} /> Book appointment
            </button>
          )}
          {item.status === "open" && (
            <RowButton
              icon={Clock}
              aria-label={`Mark the follow-up for ${name} pending`}
              onClick={() => onDialog("pending", item)}
            >
              Pending
            </RowButton>
          )}
          {item.status === "pending" && (
            <RowButton
              icon={RotateCcw}
              aria-label={`Move the follow-up for ${name} back to Open`}
              onClick={() => onDialog("reopen", item)}
            >
              Back to Open
            </RowButton>
          )}
          {active ? (
            <RowButton
              icon={CircleCheck}
              aria-label={`Close the follow-up for ${name}`}
              onClick={() => onDialog("outcome", item)}
            >
              Close
            </RowButton>
          ) : (
            <RowButton
              icon={RotateCcw}
              aria-label={`Reopen the follow-up for ${name}`}
              onClick={() => onDialog("reopen", item)}
            >
              Reopen
            </RowButton>
          )}
          <RowButton
            icon={History}
            aria-label={`History for ${name}`}
            onClick={() => onHistory(item.id)}
          >
            History
          </RowButton>
        </div>
      </td>
    </tr>
  );
}

export default function CareFollowupsPage() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 300);
  const [dialog, setDialog] = useState(null);
  const [bookingFor, setBookingFor] = useState(null);
  const [params, setParams] = useSearchParams();
  const [drawer, setDrawerState] = useState(() => params.get("item") || null);
  const setDrawer = (id) => {
    setDrawerState(id);
    if (!id && params.has("item")) {
      const next = new URLSearchParams(params);
      next.delete("item");
      setParams(next, { replace: true });
    }
  };
  const { day, ...listFilters } = filters;
  const list = useCareFollowups({
    ...listFilters,
    from: day,
    to: day,
    q: q.length >= 2 ? q : "",
  });
  const collectDay = useCollectFollowupDay();
  const fetchedDays = useRef(new Set());
  const since = list.data?.since;
  useEffect(() => {
    if (!day || !since || day >= since || fetchedDays.current.has(day)) return;
    fetchedDays.current.add(day);
    collectDay.mutate(day, {
      onError: (e) => {
        fetchedDays.current.delete(day);
        toast(requestErrorOf(e, "Could not fetch referrals for that day"), "error");
      },
    });
  }, [day, since, collectDay]);
  const fetchingDay = collectDay.isPending && collectDay.variables === day;
  const refresh = useRefreshFollowups();
  const markBooked = useMarkFollowupBooked();
  const saveCall = useLogFollowupCall();
  const [callSaving, setCallSaving] = useState(null);
  const doctors = useGhmDoctors().data || [];
  const dayLabelId = useId();

  useEffect(() => {
    setFilters((f) => (f.page === 1 ? f : { ...f, page: 1 }));
  }, [q]);

  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value, page: 1 }));
  const filtered =
    search.trim() !== "" ||
    Object.entries(EMPTY_FILTERS).some(([k, v]) => k !== "page" && filters[k] !== v);
  const counts = list.data?.counts || {};
  const callCounts = list.data?.callCounts || {};
  const rows = list.data?.rows || [];
  const statusOptions = [...withCounts(FOLLOWUP_STATUSES, counts), { value: "all", label: "All" }];
  const callOptions = [
    ALL_OPTION,
    ...withCounts(
      [{ value: CALL_FILTER_ANY, label: "Any call made" }, ...FOLLOWUP_CALL_STATUSES],
      callCounts,
    ),
  ];

  const done = (message) => {
    setDialog(null);
    toast(message, "success");
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setSearch("");
  };

  const runRefresh = async () => {
    try {
      const r = await refresh.mutateAsync();
      const added = Object.values(r.sources || {}).reduce((n, s) => n + (s.added || 0), 0);
      toast(
        r.alreadyRunning
          ? "Already refreshing — the list will update when it finishes"
          : `Refreshed — ${added} new, ${r.moved || 0} updated`,
        "success",
      );
    } catch (e) {
      toast(requestErrorOf(e, "Could not refresh"), "error");
    }
  };

  const onBooked = async (item, booked) => {
    setBookingFor(null);
    if (!booked?.id) {
      toast("Booked, but the follow-up could not be linked — mark it from the list", "error");
      return;
    }
    try {
      await markBooked.mutateAsync({ id: item.id, appointment_id: booked.id });
      toast(`${item.patient.name}: booked for ${dayText(booked.appointment_date)}`, "success");
    } catch (e) {
      toast(requestErrorOf(e, "Booked, but the follow-up could not be linked"), "error");
    }
  };

  const logCall = async (item, callStatus) => {
    setCallSaving(item.id);
    try {
      await saveCall.mutateAsync({ id: item.id, call_status: callStatus, note: null });
      toast(`${item.patient.name}: ${CALL_LABEL[callStatus] || callStatus}`, "success");
    } catch (e) {
      toast(requestErrorOf(e, "Could not save the call"), "error");
    } finally {
      setCallSaving(null);
    }
  };

  const emptyText =
    day && !search.trim() && !filters.call && filters.status === EMPTY_FILTERS.status
      ? `No open referrals made on ${dayText(day)}.`
      : filtered
        ? "No follow-ups match the current filters."
        : "Nothing is waiting. New referrals appear here within 15 minutes.";

  return (
    <main className="gf lab-room cfu-page">
      <StationBar
        icon={<Ico as={HeartHandshake} size={16} />}
        title="Follow-ups"
        sub="Patients referred to another doctor or department. Call, book here, or record why not."
        failed={list.isError}
        showStations={false}
        tools={
          <button
            type="button"
            className="station-bar-btn"
            onClick={runRefresh}
            disabled={refresh.isPending}
          >
            <Ico as={RefreshCw} />
            {refresh.isPending ? "Refreshing…" : "Refresh now"}
          </button>
        }
      />
      <div className="scroll">
        <div className="inner">
          <div className="flow-root fset bill-ui bill-ui--brand dreq-page cfu">
            <OnFloorHolds />

            <LabSection
              icon={Users}
              title="Referred patients"
              count={list.data ? (list.data.total ?? 0) : "–"}
              className="dreq-card bill-stack"
            >
              <div className="cfu-filters">
                <div className="cfu-filters__search">
                  <SearchBox
                    alwaysOpen
                    label="Search follow-ups"
                    placeholder="Search by patient name, file no, phone or what was asked"
                    value={search}
                    onChange={setSearch}
                  />
                </div>
                <FormField label="Status">
                  <Dropdown
                    value={filters.status}
                    options={statusOptions}
                    onChange={(value) => set("status", value)}
                  />
                </FormField>
                <FormField label="Call status">
                  <Dropdown
                    value={filters.call}
                    options={callOptions}
                    onChange={(value) => set("call", value)}
                  />
                </FormField>
                <FormField label="Type">
                  <Dropdown
                    value={filters.kind}
                    options={KIND_OPTIONS}
                    onChange={(value) => set("kind", value)}
                  />
                </FormField>
                <FormField label="At GHM">
                  <Dropdown
                    value={filters.availability}
                    options={AVAILABILITY_OPTIONS}
                    onChange={(value) => set("availability", value)}
                  />
                </FormField>
                <FormField label="Specialty">
                  <Dropdown
                    value={filters.specialty}
                    options={SPECIALTY_OPTIONS}
                    onChange={(value) => set("specialty", value)}
                  />
                </FormField>
                <div className="fset__field cfu-filters__day">
                  <span id={dayLabelId}>Referred on</span>
                  <div className="cfu-day" role="group" aria-labelledby={dayLabelId}>
                    <button
                      type="button"
                      className="flow-btn flow-btn-ghost flow-btn-mini"
                      aria-label="Previous day"
                      onClick={() => set("day", shiftDay(day || todayIso(), -1))}
                    >
                      <Ico as={ChevronLeft} size={14} />
                    </button>
                    <DatePicker
                      value={day}
                      onChange={(v) => set("day", v || "")}
                      maxDate={todayIso()}
                      placeholder="All dates"
                    />
                    <button
                      type="button"
                      className="flow-btn flow-btn-ghost flow-btn-mini"
                      aria-label="Next day"
                      disabled={!day || day >= todayIso()}
                      onClick={() => set("day", shiftDay(day, 1))}
                    >
                      <Ico as={ChevronRight} size={14} />
                    </button>
                    {day !== todayIso() && (
                      <button
                        type="button"
                        className="flow-btn flow-btn-ghost flow-btn-mini"
                        onClick={() => set("day", todayIso())}
                      >
                        Today
                      </button>
                    )}
                    {day && (
                      <button
                        type="button"
                        className="flow-btn flow-btn-ghost flow-btn-mini"
                        onClick={() => set("day", "")}
                      >
                        All dates
                      </button>
                    )}
                  </div>
                </div>
                {filtered && (
                  <button
                    type="button"
                    className="flow-btn flow-btn-ghost cfu-filters__clear"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                )}
              </div>

              {list.isLoading ? (
                <LoadingRows className="dreq-loading" label="Loading follow-ups" page rows={5} />
              ) : list.error ? (
                <LoadFailed
                  title="Unable to load follow-ups"
                  error={list.error}
                  onRetry={list.refetch}
                />
              ) : (
                <>
                  {fetchingDay && (
                    <p className="cfu-fetching" role="status">
                      Fetching referrals for {dayText(day)}…
                    </p>
                  )}
                  {!fetchingDay && !rows.length && (
                    <LabEmpty
                      icon={filtered ? SearchX : CalendarCheck2}
                      title="No follow-ups found"
                      action={
                        filtered ? { label: "Clear filters", onClick: clearFilters } : undefined
                      }
                    >
                      {emptyText}
                    </LabEmpty>
                  )}
                  {rows.length > 0 && (
                    <div className="fset__scroll fset__scroll--wide">
                      <TableLoading loading={list.isFetching} />
                      <table className="flow-table" aria-label="Follow-ups">
                        <thead>
                          <tr>
                            {COLUMNS.map((column) => (
                              <th key={column} scope="col">
                                {column}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((item) => (
                            <FollowupRow
                              key={item.id}
                              item={item}
                              saving={callSaving === item.id}
                              onLog={logCall}
                              onBook={setBookingFor}
                              onDialog={(type, row) => setDialog({ type, item: row })}
                              onHistory={setDrawer}
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <Pagination
                    page={filters.page}
                    pageSize={list.data?.pageSize || 50}
                    total={list.data?.total || 0}
                    onChange={(page) => setFilters((f) => ({ ...f, page }))}
                    disabled={list.isFetching}
                    unit="follow-ups"
                  />
                </>
              )}
            </LabSection>
          </div>
        </div>
      </div>

      {dialog?.type === "outcome" && (
        <OutcomeDialog
          item={dialog.item}
          initial={dialog.initial}
          doctors={distinctDoctors(doctors)}
          suggestedDoctor={suggestedDoctorIn(dialog.item, distinctDoctors(doctors))}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
      {dialog?.type === "pending" && (
        <PendingDialog item={dialog.item} onClose={() => setDialog(null)} onDone={done} />
      )}
      {dialog?.type === "reopen" && (
        <ReopenDialog item={dialog.item} onClose={() => setDialog(null)} onDone={done} />
      )}
      {drawer && <FollowupDrawer id={drawer} onClose={() => setDrawer(null)} />}
      {bookingFor && (
        <NewAppointmentModal
          doctors={doctors}
          defaultDate={todayIso()}
          prefill={bookingPrefill(bookingFor, doctors)}
          onClose={() => setBookingFor(null)}
          onCreated={(_, booked) => onBooked(bookingFor, booked)}
        />
      )}
    </main>
  );
}
