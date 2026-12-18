import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Activity,
  ArrowLeft,
  ChartColumn,
  Check,
  CircleCheck,
  CircleHelp,
  CirclePause,
  FileText,
  FileUp,
  Hourglass,
  ListTodo,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES as C, hasCapability } from "../../../shared/permissions.js";
import {
  useMachineQueue,
  useMachineReconciliation,
  useAdvanceMachineTest,
  useCancelMachineStart,
  useCancelMachineTest,
  useUploadMachineReport,
  useRemoveMachineReport,
  useAddExtraMachineReport,
  useRemoveExtraMachineReport,
  useMachineCandidates,
  useAddMachineTest,
  useMachines,
} from "../../queries/hooks/useGiniflowMachine";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import LiveBadge from "../../components/giniflow/LiveBadge";
import StationNotice from "../../components/giniflow/StationNotice";
import CancelTestControl from "../../components/giniflow/CancelTestControl";
import TeamNote from "../../components/giniflow/TeamNote";
import UrgentCancelControl, {
  CancelHeldBadge,
} from "../../components/giniflow/UrgentCancelControl";
import { cancelledText, cancelledToastMs, TOAST_MS } from "../../lib/testCancelText.js";
import LabResultsForm from "../../components/giniflow/LabResultsForm";
import MachineReportPanel from "../../components/giniflow/MachineReportPanel";
import PdfViewerModal from "../../components/visit/PdfViewerModal";
import CancelledTestsPanel from "../../components/giniflow/CancelledTestsPanel";
import {
  machineHandsOver,
  MACHINE_RUNGS,
  MACHINE_RAIL,
  machineFor,
} from "../../../shared/machineStages.js";
import "../../styles/giniflow-station.css";
import StationDateFilter, {
  StationPastDayBanner,
  onDay,
} from "../../components/giniflow/StationDateFilter";
import useStationDate from "../../hooks/useStationDate";
import Ico from "../../components/giniflow/Ico";
import SearchBox from "../../components/ui/SearchBox";
import MachineIcon from "../../components/giniflow/MachineIcon";
import "./MachineStationPage.css";
import RecentConsultChip from "../../components/giniflow/RecentConsultChip";

// The machine room: ABI, VPT, Fundus, TMT, ECG
// (docs/gini-flow/36-MACHINE-TEST-STATION-PLAN.md) — and, given `station="echo"`,
// Echo Station (docs/gini-flow/45-ECHO-STATION-PLAN.md), the same screen scoped
// to one machine on its own capability-gated route. `StationContext` carries
// which one down through the sub-components below rather than prop-drilling it
// through every one of them.
//
// A section per machine, not one flat queue. A bench runs twenty tubes at once;
// a treadmill takes one patient for twenty minutes, so the question this screen
// exists to answer is "how long until the TMT is free" — which needs the queues
// kept apart.

const StationContext = createContext("machine");
const useStation = () => useContext(StationContext);

// Undoing a wrongly-attached report is its own capability per station
// (45-ECHO-STATION-PLAN.md, 46-XRAY-STATION-PLAN.md) — deliberately not in
// the technician's own list, so ADMIN is the only one who holds it until
// granted. Machine Room's is the fallback for the `station="machine"` default.
const REPORT_REMOVE_CAP = {
  echo: C.GINIFLOW_ECHO_REPORT_REMOVE,
  xray: C.GINIFLOW_XRAY_REPORT_REMOVE,
};

const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      })
    : "—";

const minutesSince = (iso) =>
  iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)) : null;

const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

const AVATAR = ["#374151", "#1e3a5f", "#14532d", "#7c2d12", "#7f1d1d", "#b45309"];
const avatarColour = (id) => AVATAR[Math.abs(id ?? 0) % AVATAR.length];

// A wait nobody can act on is worth saying out loud; one of five minutes is not.
const waitLabel = (m) =>
  m.waitMinutes >= 60
    ? `${Math.floor(m.waitMinutes / 60)}h ${m.waitMinutes % 60}m wait`
    : m.waitMinutes
      ? `${m.waitMinutes}m wait`
      : "free now";

const STAGE_ICONS = {
  ordered: Hourglass,
  in_progress: Play,
  done: CircleCheck,
  reported: Upload,
};

const ACTION_ICONS = { in_progress: Play, done: Check, reported: Upload };

function StageAction({ action }) {
  const icon = ACTION_ICONS[action.to];
  return (
    <>
      {icon && <Ico as={icon} />} {action.label}
    </>
  );
}

function TestCard({ order, onAdvance, onOpen, busy }) {
  const { data: catalogue = [] } = useMachines(useStation());
  const mins = minutesSince(order.since);
  const machine = machineFor(catalogue, order.machine);
  return (
    <div className={`mc-card${order.blockedReason ? " is-blocked" : ""}`}>
      <button type="button" className="mc-card__main" onClick={() => onOpen(order)}>
        <span className="mc-av" style={{ background: avatarColour(order.patientId) }}>
          {initials(order.name)}
        </span>
        <span className="mc-body">
          <span className="mc-name">
            {order.name}
            {order.fileNo && <span className="badge b-ink">{order.fileNo}</span>}
            <RecentConsultChip recent={order.recentConsult} />
          </span>
          <span className="mc-meta">
            {machine && (
              <span className="mc-machine">
                <MachineIcon id={machine.id} /> {machine.name}
              </span>
            )}
            {[
              !machine && order.tests.join(" · "),
              order.age && order.sex ? `${order.age}${order.sex[0]}` : order.age,
              order.orderedBy && `by ${order.orderedBy}`,
              clock(order.orderedAt),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <TeamNote note={order.teamNote} />
          {order.blockedReason && (
            <span className="mc-blocked">
              <Ico as={CirclePause} /> {order.blockedReason}
            </span>
          )}
        </span>
        <span className="mc-right">
          <span className={`sp ${MACHINE_RUNGS.find((r) => r.key === order.stage)?.pill || ""}`}>
            {order.stageLabel}
          </span>
          {mins !== null && <span className="mc-time">{mins}m</span>}
          <span className="mc-tlbl">{order.station}</span>
        </span>
      </button>
      {order.nextAction && !order.cancelHeld && (
        <button
          type="button"
          className="st-btn st-btn-tl mc-act"
          disabled={busy}
          onClick={() => onAdvance(order, order.nextAction.to)}
        >
          <StageAction action={order.nextAction} />
        </button>
      )}
    </div>
  );
}

function TestPane({
  order,
  onClose,
  onAdvance,
  onCancelStart,
  onUpload,
  onView,
  onViewDoc,
  onRemoveReport,
  canRemoveReport,
  multiReport,
  onAddExtra,
  onRemoveExtra,
  onCancelTest,
  canCancelTest,
  siblings = [],
  onSwitch,
  busy,
}) {
  const { data: catalogue = [] } = useMachines(useStation());
  const paneRef = useRef(null);
  const fileRef = useRef(null);
  const extraRef = useRef(null);
  const [replacing, setReplacing] = useState(false);
  useEffect(() => {
    if (!order) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [order, onClose]);
  if (!order) return null;

  const machine = machineFor(catalogue, order.machine);
  // Values are only offered where the machine produces them, and only once the
  // test has actually been run — a number typed against a test nobody has
  // started is a number nobody measured.
  const canEnterValues = order.stage !== "ordered";
  const handsOver = machineHandsOver(catalogue, order.machine);
  const canUpload = order.stage !== "ordered" && !handsOver;
  const showUploader = canUpload && (!order.hasReport || replacing);
  const extras = order.extraReports || [];

  return (
    <div className="detail-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="detail-pane results-pane"
        ref={paneRef}
        role="dialog"
        aria-label="Machine test"
      >
        <div className="dp-head">
          <div className="dp-name">
            {order.name} <RecentConsultChip recent={order.recentConsult} detail />
          </div>
          <div className="dp-meta">
            {[order.age && order.sex ? `${order.age}${order.sex[0]}` : order.age, order.fileNo]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <div className="dp-acts">
            <button className="rbtn" type="button" onClick={onClose}>
              <Ico as={ArrowLeft} /> Back
            </button>
            {siblings.length > 1 ? (
              <div className="mroom__switch" role="group" aria-label="This patient's tests">
                {siblings.map((s) => {
                  const m = machineFor(catalogue, s.machine);
                  return (
                    <button
                      key={s.orderId}
                      type="button"
                      className={s.orderId === order.orderId ? "on" : ""}
                      aria-pressed={s.orderId === order.orderId}
                      onClick={() => onSwitch(s.orderId)}
                    >
                      {m && <MachineIcon id={m.id} />}
                      {m ? m.name : s.machine}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="sp sp-process">
                {machine && <MachineIcon id={machine.id} />}{" "}
                {machine ? machine.name : "Machine test"}
              </span>
            )}
          </div>
        </div>

        <div className="dp-scroll">
          <div className="dp-inner">
            <div className="dp-sec">
              <div className="dp-sec-title">Where this test is</div>
              <div className="steps" style={{ marginTop: 8 }}>
                {order.steps.map((step, i) => (
                  <span key={step.name}>
                    <span className={`step step-${step.state}`}>
                      {step.name} {step.state === "done" && <Ico as={Check} size={12} />}
                    </span>
                    {i < order.steps.length - 1 && <span className="step-arr">›</span>}
                  </span>
                ))}
              </div>
              <div className="dp-hint">
                {machine ? `${machine.fullName} · about ${machine.durationMin} minutes` : ""}
              </div>
            </div>

            <div className="dp-sec">
              <div className="dp-sec-title">Update status</div>
              <TeamNote note={order.teamNote} />
              {order.cancelHeld ? (
                <CancelHeldBadge />
              ) : order.blockedReason ? (
                <div className="dp-hint lab-blocked">
                  <Ico as={CirclePause} /> {order.blockedReason}
                </div>
              ) : order.nextAction ? (
                <>
                  <div className="dp-hint">
                    {MACHINE_RUNGS.find((r) => r.advanceTo === order.nextAction.to)?.actionHint}
                  </div>
                  <button
                    type="button"
                    className="st-btn st-btn-tl btn-full"
                    disabled={busy}
                    onClick={() => onAdvance(order, order.nextAction.to)}
                  >
                    <StageAction action={order.nextAction} />
                  </button>
                </>
              ) : (
                <div className="dp-hint">
                  <Ico as={CircleCheck} /> Report filed — this patient reads “Results ready” on
                  every dashboard.
                </div>
              )}
              {order.stage === "in_progress" && (
                <button
                  type="button"
                  className="st-btn st-btn-g btn-full"
                  disabled={busy}
                  onClick={() => onCancelStart(order)}
                >
                  <Ico as={Undo2} /> Cancel start — free the patient for other stations
                </button>
              )}
              {canCancelTest && order.canCancel && (
                <CancelTestControl
                  what={order.tests.join(", ") || "test"}
                  full
                  busy={busy}
                  amount={order.amountTotal}
                  refund={order.amountPaid}
                  onCancel={(body, done) => onCancelTest(order, body, done)}
                />
              )}
              {canCancelTest && (order.cancelHeld || order.cancelStage === "request") && (
                <UrgentCancelControl
                  full
                  stage={order.cancelStage}
                  held={order.cancelHeld}
                  target={{ orderId: order.orderId }}
                  what={order.tests.join(", ") || "test"}
                  patient={{ name: order.name, fileNo: order.fileNo }}
                />
              )}
            </div>

            {canEnterValues && (
              <div className="dp-sec">
                <div className="dp-sec-title">Enter values — the doctor can trend these</div>
                <LabResultsForm orderId={order.orderId} onSaved={() => {}} onFailed={() => {}} />
              </div>
            )}

            {order.hasReport && (
              <div className="dp-sec">
                <div className="dp-sec-title">Report</div>
                <div className="dp-acts">
                  <button
                    type="button"
                    className="st-btn st-btn-g"
                    disabled={!order.reportDocId}
                    onClick={() => onView(order)}
                  >
                    <Ico as={FileText} /> View report
                  </button>
                  {canUpload && (
                    <button
                      type="button"
                      className="st-btn st-btn-tl"
                      disabled={busy}
                      onClick={() => setReplacing((v) => !v)}
                    >
                      {!replacing && <Ico as={RefreshCw} />}{" "}
                      {replacing ? "Cancel replace" : "Replace report"}
                    </button>
                  )}
                  {canRemoveReport && (
                    <button
                      type="button"
                      className="st-btn st-btn-r"
                      disabled={busy || extras.length > 0}
                      onClick={() => onRemoveReport(order)}
                    >
                      <Ico as={Trash2} /> Remove report
                    </button>
                  )}
                </div>
                {multiReport &&
                  extras.map((rep, i) => (
                    <div className="dp-acts" key={rep.docId}>
                      <button
                        type="button"
                        className="st-btn st-btn-g"
                        onClick={() => onViewDoc(rep.docId)}
                      >
                        <Ico as={FileText} /> View report {i + 2}
                      </button>
                      {canRemoveReport && (
                        <button
                          type="button"
                          className="st-btn st-btn-r"
                          disabled={busy}
                          onClick={() => onRemoveExtra(order, rep.docId)}
                        >
                          <Ico as={Trash2} /> Remove report {i + 2}
                        </button>
                      )}
                    </div>
                  ))}
                {multiReport && canUpload && (
                  <>
                    <input
                      ref={extraRef}
                      type="file"
                      accept="application/pdf,image/*,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      multiple
                      hidden
                      onChange={(e) => {
                        const files = [...(e.target.files || [])];
                        e.target.value = "";
                        if (files.length) onAddExtra(order, files);
                      }}
                    />
                    <button
                      type="button"
                      className="st-btn st-btn-tl btn-full"
                      disabled={busy}
                      onClick={() => extraRef.current?.click()}
                    >
                      <Ico as={Plus} /> Add another X-ray report
                    </button>
                  </>
                )}
                <div className="dp-hint">
                  Replacing attaches a new file and leaves the test closed. Removing takes the
                  report off the patient&apos;s chart and reopens this test at &ldquo;Test
                  done&rdquo;.
                </div>
              </div>
            )}

            {handsOver && order.stage !== "ordered" && !order.hasReport && (
              <div className="dp-sec">
                <div className="dp-sec-title">Report</div>
                <div className="dp-hint">
                  <Ico as={Printer} /> The {machine?.name} trace is printed at the machine and
                  handed to the patient — there is nothing to file here. Marking the test done is
                  the whole record.
                </div>
              </div>
            )}

            {showUploader && (
              <div className="dp-sec">
                <div className="dp-sec-title">
                  {order.hasReport ? "Replace the report" : "Upload the report"}
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/pdf,image/*,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) {
                      onUpload(order, file, order.hasReport);
                      setReplacing(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="upload-area"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                >
                  <div className="ua-ico">
                    <Ico as={FileUp} size={28} />
                  </div>
                  <div className="ua-t">Tap or drop the report here</div>
                  <div className="ua-s">PDF · DOCX · JPG · PNG · Max 5MB</div>
                </button>
                <div className="dp-hint">
                  Filing the report closes this test and tells the MO the patient is released.
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Raising a test for the patient standing at the machine. The alternative is
// that every machine test is ordered during the consultation, and today's floor
// says that does not happen — three patients had ABI, VPT and Fundus run with no
// order behind any of them.
// Off for now, at the floor's request.
const SHOW_ADD_TEST = false;

function AddTest({ onAdded, busy }) {
  const station = useStation();
  const { data: catalogue = [] } = useMachines(station);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState(null);
  const { data, isFetching } = useMachineCandidates(q, station);
  const add = useAddMachineTest(station);

  if (!open) {
    return (
      <button type="button" className="st-btn mroom__add-open" onClick={() => setOpen(true)}>
        + Add a test at the machine
      </button>
    );
  }

  return (
    <div className="mroom__add">
      <div className="mroom__add-head">
        <strong>Add a test</strong>
        <button
          type="button"
          className="rbtn"
          onClick={() => {
            setOpen(false);
            setPicked(null);
            setQ("");
          }}
        >
          Cancel
        </button>
      </div>
      {picked ? (
        <>
          <div className="dp-hint">
            {picked.name} · {picked.where} — which machine?
          </div>
          <div className="mroom__add-machines">
            {catalogue.map((m) => (
              <button
                key={m.id}
                type="button"
                className="st-btn"
                disabled={busy || add.isPending}
                onClick={() =>
                  add.mutate(
                    { visitId: picked.visitId, machine: m.id },
                    {
                      onSuccess: (r) => {
                        onAdded(
                          r.alreadyThere
                            ? `${picked.name} already has a ${m.name} waiting`
                            : `${m.name} added for ${picked.name} — send them to reception to pay`,
                        );
                        setPicked(null);
                        setQ("");
                        setOpen(false);
                      },
                      onError: (e) =>
                        onAdded(e?.response?.data?.error || "Could not add that test"),
                    },
                  )
                }
              >
                <MachineIcon id={m.id} /> {m.name}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <input
            className="rail-search mroom__add-search"
            value={q}
            placeholder="Search the patient by name or file no…"
            aria-label="Find the patient"
            onChange={(e) => setQ(e.target.value)}
          />
          {q.trim().length >= 2 && (
            <div className="mroom__add-list">
              {isFetching && <div className="empty-note">Searching…</div>}
              {!isFetching && !(data?.rows || []).length && (
                <div className="empty-note">Nobody on the floor matches that.</div>
              )}
              {(data?.rows || []).map((c) => (
                <button
                  key={c.visitId}
                  type="button"
                  className="mroom__add-row"
                  onClick={() => setPicked(c)}
                >
                  <span className="mroom__add-name">{c.name}</span>
                  <span className="badge b-ink">{c.fileNo}</span>
                  <span className="mroom__add-where">{c.where}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function MachineStationPage({ station = "machine", label = "Machine Room" } = {}) {
  const { data: catalogue = [] } = useMachines(station);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [machineFilter, setMachineFilter] = useState(null);
  const [openMachines, setOpenMachines] = useState({});
  const [group, setGroup] = useState("all");
  const [openId, setOpenId] = useState(null);
  const [viewingDoc, setViewingDoc] = useState(null);
  // Open by default. Both halves are the day's record, and on a floor where
  // the machines are still run outside Scribe the record IS the story — a tap
  // to reveal it buried the only number worth reading.
  const [showDone, setShowDone] = useState(true);
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { date, setDate, today } = useStationDate();
  const [params, setParams] = useSearchParams();
  const showReport = params.get("view") === "report";
  const openView = (view) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (view === "report") next.set("view", view);
        else next.delete("view");
        return next;
      },
      { replace: true },
    );
  const { data, isLoading } = useMachineQueue({
    date,
    machine: machineFilter,
    group,
    q: debounced,
    station,
  });
  const reconciliation = useMachineReconciliation(station, date);
  const live = useGiniflowLive({ date: data?.date });
  const advance = useAdvanceMachineTest(station);
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canRemoveReport = hasCapability(
    role,
    REPORT_REMOVE_CAP[station] || C.GINIFLOW_MACHINE_REPORT_REMOVE,
  );
  const upload = useUploadMachineReport(station);
  const removeReport = useRemoveMachineReport(station);
  const addExtra = useAddExtraMachineReport(station);
  const removeExtra = useRemoveExtraMachineReport(station);
  const cancelStart = useCancelMachineStart(station);
  const cancelTest = useCancelMachineTest(station);
  const canCancelTest = hasCapability(role, C.GINIFLOW_TEST_CANCEL);
  const busy =
    advance.isPending ||
    upload.isPending ||
    addExtra.isPending ||
    removeExtra.isPending ||
    cancelStart.isPending ||
    cancelTest.isPending;

  const showToast = (msg, ms = TOAST_MS) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), ms);
  };

  const rowsFor = (rung) => data?.[rung.bucket] || [];
  const allRows = MACHINE_RUNGS.flatMap((r) => rowsFor(r));
  // Test done, report not filed yet — already grouped under each machine on
  // the left, and repeated here across every machine so it is visible without
  // opening a collapsed machine section. Still open work, so it sits above
  // "Done today" rather than inside it.
  const doneRung = MACHINE_RUNGS.find((r) => r.key === "done");
  const awaitingReport = rowsFor(doneRung);
  const running = allRows.filter((o) => o.stage === "in_progress");
  const openOrder = allRows.find((o) => o.orderId === openId) || null;
  const machines = data?.machines || catalogue.map((m) => ({ ...m, total: 0, waiting: 0 }));
  const counts = data?.counts || {};
  const unassigned = data?.unassigned || [];

  // What the queue is showing: everything except the filed tests, which have
  // their own section. The "All" count has to agree with the rows on screen, or
  // it reads as a promise the board does not keep.
  const openTotal = (data?.total ?? 0) - (counts.reported ?? 0);

  // Everything the machines did today, as ONE list.
  //
  // Not two. A test booked on this screen and a test whose report simply arrived
  // from HealthRay are the same machine, the same technician and the same
  // patient — the hospital is one place. Splitting them described our own
  // plumbing rather than the floor's day, so they are merged by patient and the
  // booking route is not mentioned at all.
  const doneToday = (() => {
    const byPatient = new Map();
    const ensure = (o) => {
      if (!byPatient.has(o.patientId)) {
        byPatient.set(o.patientId, {
          patientId: o.patientId,
          name: o.name,
          fileNo: o.fileNo,
          age: o.age ?? null,
          sex: o.sex ?? null,
          orderedBy: o.orderedBy ?? null,
          filedBy: o.filedBy ?? null,
          where: o.where ?? o.station ?? "",
          gone: o.gone ?? false,
          machines: [],
          at: null,
        });
      }
      return byPatient.get(o.patientId);
    };
    const add = (e, machine, at, docId = null, orderId = null) => {
      if (machine) {
        const already = e.machines.find((m) => m.id === machine);
        if (!already) e.machines.push({ id: machine, docId, orderId });
        else {
          if (!already.docId && docId) already.docId = docId;
          if (!already.orderId && orderId) already.orderId = orderId;
        }
      }
      if (at && (!e.at || at > e.at)) e.at = at;
    };

    for (const o of rowsFor(MACHINE_RUNGS.find((r) => r.key === "reported"))) {
      add(ensure(o), o.machine, o.uploadedAt, o.reportDocId, o.orderId);
    }
    for (const r of reconciliation.data?.rows || []) {
      const e = ensure(r);
      if (!e.filedBy && r.filedBy) e.filedBy = r.filedBy;
      for (const rep of r.reports) add(e, rep.machine, rep.at, rep.docId);
      // Filled in from whichever source knows: an order carries the age and who
      // asked for it, a bare report carries neither.
      if (!e.where) e.where = r.where;
    }
    return [...byPatient.values()].sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  })();

  const onAdvance = (order, to) =>
    advance.mutate(
      { orderId: order.orderId, to },
      {
        onSuccess: (r) =>
          showToast(
            r.unchanged
              ? `${order.name} was already past that step`
              : to === "reported"
                ? `${order.name}'s report filed — the MO has been told`
                : `${order.name} — ${to.replace(/_/g, " ")}`,
          ),
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not update — nothing was changed"),
      },
    );

  const onCancelStart = (order) =>
    cancelStart.mutate(
      { orderId: order.orderId },
      {
        onSuccess: (r) =>
          showToast(
            r.unchanged
              ? `${order.name}'s test had already moved on`
              : `${order.name} — start cancelled, other stations can call them`,
          ),
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not update — nothing was changed"),
      },
    );

  const onCancelTest = (order, body, done) =>
    cancelTest.mutate(
      { orderId: order.orderId, ...body },
      {
        onSuccess: (r) => {
          done();
          setOpenId(null);
          showToast(
            cancelledText(`${order.tests.join(", ")} cancelled for ${order.name}`, r),
            cancelledToastMs(r),
          );
        },
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not cancel — nothing was changed"),
      },
    );

  const onUpload = (order, file, replacing = false) => {
    if (file.size > 5 * 1024 * 1024) return showToast("That file is larger than 5 MB");
    upload.mutate(
      { orderId: order.orderId, file, confirmAdditional: replacing },
      {
        onSuccess: () => showToast(`${order.name}'s report ${replacing ? "replaced" : "filed"}`),
        onError: (e) => showToast(e?.response?.data?.error || "Upload failed"),
      },
    );
  };

  const onAddExtra = async (order, files) => {
    const tooBig = files.find((f) => f.size > 5 * 1024 * 1024);
    if (tooBig) return showToast(`${tooBig.name} is larger than 5 MB`);
    let added = 0;
    for (const file of files) {
      try {
        await addExtra.mutateAsync({ orderId: order.orderId, file });
        added++;
      } catch (e) {
        showToast(e?.response?.data?.error || `Could not upload ${file.name}`);
        return;
      }
    }
    showToast(`${added} more report${added === 1 ? "" : "s"} added for ${order.name}`);
  };

  const onRemoveExtra = (order, docId) =>
    removeExtra.mutate(
      { orderId: order.orderId, docId },
      {
        onSuccess: () => showToast(`Report removed from ${order.name}'s chart`),
        onError: (e) => showToast(e?.response?.data?.error || "Could not remove that report"),
      },
    );

  const onRemoveReport = (order) =>
    removeReport.mutate(
      { orderId: order.orderId },
      {
        onSuccess: () => showToast(`${order.name}'s report removed — the test is open again`),
        onError: (e) => showToast(e?.response?.data?.error || "Could not remove that report"),
      },
    );

  return (
    <StationContext.Provider value={station}>
      <div className="gf mroom">
        <StationNotice station={station} />
        <header className="mroom__bar">
          <div className="mroom__bar-id">
            <span className="mroom__bar-icon">
              {catalogue.length === 1 ? (
                <MachineIcon id={catalogue[0].id} size={16} />
              ) : (
                <Ico as={Activity} size={16} />
              )}
            </span>
            <div className="mroom__bar-text">
              <h1 className="mroom__bar-title">{label}</h1>
              <p className="mroom__bar-sub">{catalogue.map((m) => m.name).join(" · ")}</p>
            </div>
          </div>
          <div className="mroom__bar-tools">
            {!showReport && (
              <>
                <SearchBox
                  value={search}
                  onChange={setSearch}
                  label={`Search machine tests ${onDay(date)}`}
                  placeholder="Search name, file no or test"
                  alwaysOpen
                />
                <StationDateFilter date={date} today={today} onDate={setDate} inline />
              </>
            )}
            <LiveBadge live={live} className="mroom__live" />
            <Link className="mroom__back" to="/giniflow/stations">
              <Ico as={ArrowLeft} /> Stations
            </Link>
          </div>
        </header>

        {!showReport && <StationPastDayBanner date={date} onToday={() => setDate("")} />}
        <div className="st-tabs mroom__tabs" role="tablist" aria-label={label}>
          <button
            type="button"
            role="tab"
            aria-selected={!showReport}
            className={`st-tab${showReport ? "" : " on"}`}
            onClick={() => openView("queue")}
          >
            <Ico as={ListTodo} /> Queue
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={showReport}
            className={`st-tab${showReport ? " on" : ""}`}
            onClick={() => openView("report")}
          >
            <Ico as={ChartColumn} /> Report
          </button>
        </div>
        {showReport && (
          <div className="scroll">
            <div className="inner">
              <MachineReportPanel station={station} label={label} machines={catalogue} />
            </div>
          </div>
        )}
        <div className="scroll" hidden={showReport}>
          <div className="inner">
            {/* One tile per machine: what is on it now, and how long the queue
              behind it will take. The only question this station can answer that
              nothing else on the floor can. */}
            <div className="mroom__machines">
              {machines.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`mroom__machine${machineFilter === m.id ? " on" : ""}`}
                  aria-pressed={machineFilter === m.id}
                  onClick={() => setMachineFilter(machineFilter === m.id ? null : m.id)}
                >
                  <span className="mroom__top">
                    <span className="mroom__icon">
                      <MachineIcon id={m.id} size={18} />
                    </span>
                    <span className="mroom__mname">{m.name}</span>
                  </span>
                  <span className={`mroom__busy${m.onIt ? " is-busy" : ""}`}>
                    {m.onIt ? (
                      <>
                        <Ico as={Play} size={11} /> {m.onIt.name}
                      </>
                    ) : (
                      waitLabel(m)
                    )}
                  </span>
                  <span className="mroom__queue">
                    {m.total ? `${m.waiting} waiting · ${m.total} today` : "nothing today"}
                  </span>
                </button>
              ))}
            </div>

            {/* Raising a test at the machine is built and tested, but off until the
              floor decides it wants it — a mistap here creates a real order and
              a real charge against a real patient. Flip to true to bring it
              back; nothing else has to change. */}
            {SHOW_ADD_TEST && <AddTest busy={busy} onAdded={showToast} />}

            {/* Hidden while the queue is empty. It filters the tests booked in this
              room, and reading "All 0" directly above a record listing five
              patients only invites the question of why it says zero — they are
              different things, and the bar cannot say so by itself. */}
            {!isLoading && openTotal > 0 && (
              <div
                className="sq-filters sq-filters--page"
                role="group"
                aria-label="Filter by stage"
              >
                <button
                  type="button"
                  className={group === "all" ? "on" : ""}
                  aria-pressed={group === "all"}
                  onClick={() => setGroup("all")}
                >
                  All<span className="sq-fcount">{openTotal}</span>
                </button>
                {/* No `reported` chip: filed tests are not in the queue any more —
                  they live in "Done here today" at the foot of the page, with
                  their own count. A chip that filtered the board down to rows
                  the board no longer draws showed an empty screen. */}
                {MACHINE_RUNGS.filter(
                  (r) => r.key !== "reported" && (counts[r.filter] || group === r.filter),
                ).map((r) => (
                  <button
                    key={r.filter}
                    type="button"
                    className={group === r.filter ? "on" : ""}
                    aria-pressed={group === r.filter}
                    onClick={() => setGroup(group === r.filter ? "all" : r.filter)}
                  >
                    {r.filterLabel}
                    <span className="sq-fcount">{counts[r.filter] ?? 0}</span>
                  </button>
                ))}
              </div>
            )}

            {!isLoading && running.length > 0 && (
              <div className="mroom__now">
                <div className="grp-lbl">
                  <Ico as={Play} /> On the machine now
                  <span className="grp-split">{running.length}</span>
                </div>
                <div className="mroom__now-grid">
                  {catalogue
                    .filter((m) => running.some((o) => o.machine === m.id))
                    .map((m) => (
                      <section key={m.id} className="mroom__now-machine">
                        <h2 className="sq-gh">
                          <MachineIcon id={m.id} /> {m.name}
                          <span className="sq-count">{m.fullName}</span>
                        </h2>
                        <div className="mroom__list">
                          {running
                            .filter((o) => o.machine === m.id)
                            .map((o) => (
                              <TestCard
                                key={o.orderId}
                                order={o}
                                busy={busy}
                                onAdvance={onAdvance}
                                onOpen={(x) => setOpenId(x.orderId)}
                              />
                            ))}
                        </div>
                      </section>
                    ))}
                </div>
              </div>
            )}

            {isLoading && <div className="empty-note">Loading…</div>}

            {!isLoading && (
              <div className="ar-split mroom__split">
                <div className="ar-col">
                  <div className="grp-lbl">
                    <Ico as={Hourglass} /> Pending
                    <span className="grp-split">{openTotal}</span>
                  </div>
                  {/* Grouped by MACHINE, not by stage — the machine is the category
              here, and the whole premise of this station is that each one is its
              own queue. Inside a machine the tests read in ladder order, so the
              technician sees who is on it, then who is next, then what is still
              waiting on a report. Collapsible like every other station's
              sections, and a machine with nothing today folds away. */}
                  {!isLoading &&
                    machines
                      .filter((m) => m.total > 0 || machineFilter === m.id)
                      .map((m) => {
                        const mine = allRows.filter((o) => o.machine === m.id);
                        const open = openMachines[m.id] ?? true;
                        return (
                          <div key={m.id} className="mroom__stage">
                            <h2 className="sq-gh">
                              <button
                                type="button"
                                className="sq-toggle"
                                aria-expanded={open}
                                aria-controls={`machine-${m.id}`}
                                onClick={() => setOpenMachines((v) => ({ ...v, [m.id]: !open }))}
                              >
                                <span
                                  className={`sq-chev${open ? " open" : ""}`}
                                  aria-hidden="true"
                                >
                                  ▸
                                </span>
                                <MachineIcon id={m.id} /> {m.name}
                                <span className="sq-count">
                                  {m.onIt ? (
                                    <>
                                      <Ico as={Play} size={11} /> {m.onIt.name}
                                    </>
                                  ) : (
                                    waitLabel(m)
                                  )}{" "}
                                  · {mine.filter((o) => o.stage !== "reported").length} open
                                </span>
                              </button>
                            </h2>
                            <div id={`machine-${m.id}`} hidden={!open}>
                              {!mine.some((o) => o.stage === "ordered") && (
                                <div className="empty-note">Nothing waiting on this machine.</div>
                              )}
                              {/* `reported` is left out here on purpose: a filed test is
                          finished work, and it belongs in the day's record at the
                          foot of the page rather than padding the queue a
                          technician is working from. `done` (test finished, report not
                          filed) is left out too — it has its own section at the top of
                          the right column across every machine, so a technician reads
                          it there once rather than per machine here. */}
                              {MACHINE_RUNGS.filter((r) => r.key === "ordered").map((rung) => {
                                const rows = mine.filter((o) => o.stage === rung.key);
                                if (!rows.length) return null;
                                return (
                                  <div key={rung.key} className="mroom__sub">
                                    <div className="grp-lbl grp-sub">
                                      <Ico as={STAGE_ICONS[rung.key]} /> {rung.sectionLabel}
                                      <span className="grp-split">{rows.length}</span>
                                    </div>
                                    <div className="mroom__list">
                                      {rows.map((o) => (
                                        <TestCard
                                          key={o.orderId}
                                          order={o}
                                          busy={busy}
                                          onAdvance={onAdvance}
                                          onOpen={(x) => setOpenId(x.orderId)}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}

                  {!isLoading && !allRows.length && !unassigned.length && (
                    <div className="empty-note">
                      No machine tests ordered today. A test reaches this screen when the consultant
                      bills it in HealthRay, or when you add one here — every step after that is
                      yours to record.
                    </div>
                  )}

                  {unassigned.length > 0 && (
                    <div className="mroom__stage">
                      <h2 className="sq-gh">
                        <Ico as={CircleHelp} /> Not matched to a machine
                        <span className="sq-count">{unassigned.length}</span>
                      </h2>
                      <div className="grp-hint">
                        Ordered as machine tests, but the test name matches none of the five
                        machines.
                      </div>
                      <div className="mroom__list">
                        {unassigned.map((o) => (
                          <TestCard
                            key={o.orderId}
                            order={o}
                            busy={busy}
                            onAdvance={onAdvance}
                            onOpen={(x) => setOpenId(x.orderId)}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* The day's record, kept beside the queue rather than under it —
                the same split the lab rooms use, so a technician reads what is
                still to do on the left and what is finished on the right. */}
                <div className="ar-col">
                  {awaitingReport.length > 0 && (
                    <div className="mroom__stage">
                      <div className="grp-lbl">
                        <Ico as={STAGE_ICONS[doneRung.key]} /> {doneRung.sectionLabel}
                        <span className="grp-split">{awaitingReport.length}</span>
                      </div>
                      <div className="mroom__list">
                        {awaitingReport.map((o) => (
                          <TestCard
                            key={o.orderId}
                            order={o}
                            busy={busy}
                            onAdvance={onAdvance}
                            onOpen={(x) => setOpenId(x.orderId)}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grp-lbl grp-lbl-sp">
                    <button
                      type="button"
                      className="sq-toggle"
                      aria-expanded={showDone}
                      aria-controls="machine-done"
                      onClick={() => setShowDone((v) => !v)}
                    >
                      <span className={`sq-chev${showDone ? " open" : ""}`} aria-hidden="true">
                        ▸
                      </span>
                      <Ico as={CircleCheck} /> Done today
                    </button>
                    <span className="grp-split">{doneToday.length}</span>
                  </div>
                  {!doneToday.length ? (
                    <div className="empty-note">Nothing filed from the machines yet today.</div>
                  ) : (
                    <div className="mroom__stage">
                      <div id="machine-done" hidden={!showDone}>
                        <div className="grp-hint">
                          Finished — the reports are on the patients&apos; charts and there is
                          nothing to action here. One row per patient: a foot screen is three tests
                          on one person, not three people. &ldquo;Uploaded by&rdquo; is the login
                          that filed the PDF, not who ran the test — that is only recorded when the
                          technician works this screen.
                        </div>
                        <div className="pt-list">
                          {doneToday.map((r) => (
                            <div
                              key={r.patientId}
                              className="pt-card"
                              onClick={(e) => {
                                if (e.target.closest("button, input, a")) return;
                                const withOrder = r.machines.find((m) => m.orderId);
                                if (withOrder) return setOpenId(withOrder.orderId);
                                const withDoc = r.machines.find((m) => m.docId);
                                if (!withDoc) return;
                                const name = machineFor(catalogue, withDoc.id)?.name || withDoc.id;
                                setViewingDoc({
                                  id: withDoc.docId,
                                  title: `${name} report`,
                                  doc_type: "lab_report",
                                });
                              }}
                            >
                              <div
                                className="pc-av"
                                style={{ background: avatarColour(r.patientId) }}
                              >
                                {initials(r.name)}
                              </div>
                              <div className="pc-body">
                                <div className="pc-name">
                                  {r.name}
                                  {r.fileNo && <span className="badge b-ink">{r.fileNo}</span>}
                                </div>
                                <div className="pc-meta">
                                  {[
                                    r.age && r.sex ? `${r.age}${r.sex[0]}` : r.age,
                                    // The login that uploaded the PDF, which is the
                                    // ORDERING doctor's — HealthRay names it in the
                                    // filename. It is emphatically not who stood at the
                                    // machine: nothing records that unless the
                                    // technician works this screen.
                                    r.filedBy && `Uploaded by Dr. ${r.filedBy}`,
                                    r.orderedBy && `Ordered by ${r.orderedBy}`,
                                    clock(r.at),
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </div>
                                <div className="pc-tests pc-tests--filed">
                                  {r.machines.map((m) => {
                                    const name = machineFor(catalogue, m.id)?.name || m.id;
                                    return (
                                      <span key={m.id} className="pc-test">
                                        <MachineIcon id={m.id} /> {name}
                                        {m.docId && (
                                          <button
                                            type="button"
                                            className="pc-recheck"
                                            title="Recheck submitted report"
                                            aria-label={`Recheck ${name} report for ${r.name}`}
                                            onClick={() =>
                                              setViewingDoc({
                                                id: m.docId,
                                                title: `${name} report`,
                                                doc_type: "lab_report",
                                              })
                                            }
                                          >
                                            <Ico as={Search} size={12} />
                                          </button>
                                        )}
                                      </span>
                                    );
                                  })}
                                </div>
                              </div>
                              <div className="pc-r">
                                <div className="sp sp-done">
                                  <Ico as={Check} /> {r.machines.length} done
                                </div>
                                <div className="pc-tlbl">reported {clock(r.at)}</div>
                                <div className="hr-where">
                                  <div className={`sp ${r.gone ? "sp-process" : "sp-ready"}`}>
                                    {r.gone ? "Has left" : "On the floor"}
                                  </div>
                                  <div className="pc-tlbl">{r.where}</div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
            <CancelledTestsPanel
              station={station}
              canRestore={canCancelTest}
              onToast={showToast}
              uploading={upload.isPending}
              onUpload={(row, file) =>
                onUpload({ orderId: row.orderId, name: row.patient.name }, file)
              }
            />
          </div>
        </div>

        {viewingDoc && <PdfViewerModal doc={viewingDoc} onClose={() => setViewingDoc(null)} />}

        <TestPane
          key={openOrder?.orderId ?? "none"}
          order={openOrder}
          busy={busy}
          onClose={() => setOpenId(null)}
          onAdvance={onAdvance}
          onCancelStart={onCancelStart}
          onUpload={onUpload}
          onRemoveReport={onRemoveReport}
          canRemoveReport={canRemoveReport}
          multiReport={station === "xray"}
          onAddExtra={onAddExtra}
          onRemoveExtra={onRemoveExtra}
          onViewDoc={(id) =>
            setViewingDoc({ id, title: "Machine test report", doc_type: "lab_report" })
          }
          onCancelTest={onCancelTest}
          canCancelTest={canCancelTest}
          siblings={openOrder ? allRows.filter((o) => o.patientId === openOrder.patientId) : []}
          onSwitch={setOpenId}
          onView={(o) =>
            setViewingDoc({
              id: o.reportDocId,
              title: "Machine test report",
              doc_type: "lab_report",
            })
          }
        />

        {toast && <div className="toast show">{toast}</div>}
      </div>
    </StationContext.Provider>
  );
}
