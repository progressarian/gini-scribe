import { errorText } from "../../lib/errorText";
import { ageSex, waitText } from "../../components/giniflow/lab/labDisplay";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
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
  Timer,
  Trash2,
  TriangleAlert,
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
import ArrivalPanelHead from "../../components/giniflow/reception/ArrivalPanelHead";
import StationBar from "../../components/giniflow/StationBar";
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
import { machineHandsOver, MACHINE_RUNGS, machineFor } from "../../../shared/machineStages.js";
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
import "../../components/giniflow/lab/labRoom.css";
import "../../components/giniflow/lab/LabResultsFooter.css";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LoadingRows from "../../components/giniflow/LoadingRows";
import ListResizer, { useListWidth } from "../../components/ui/ListResizer";
import InfoTip from "../../components/ui/InfoTip";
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

const RECORD_WIDTH = { min: 340, max: 860, initial: 520, key: "giniflow.machine.recordWidth" };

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

// A wait nobody can act on is worth saying out loud; one of five minutes is not.
const waitLabel = (m) =>
  m.waitMinutes >= 60
    ? `${Math.floor(m.waitMinutes / 60)}h ${m.waitMinutes % 60}m wait`
    : m.waitMinutes
      ? `${m.waitMinutes}m wait`
      : "free now";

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
        <span className="mc-av" aria-hidden="true">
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
              ageSex(order),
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
      </button>
      <div className="mc-side">
        <span className={`sp ${MACHINE_RUNGS.find((r) => r.key === order.stage)?.pill || ""}`}>
          {order.stageLabel}
        </span>
        <span className="mc-wait">
          {mins !== null && (
            <span className="mc-time">
              <Ico as={Timer} size={13} /> {waitText(mins)}
            </span>
          )}
          {order.station && <span className="mc-tlbl">{order.station}</span>}
        </span>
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
    </div>
  );
}

function TestList({ rows, busy, onAdvance, onOpen }) {
  return (
    <div className="mroom__list">
      {rows.map((o) => (
        <TestCard key={o.orderId} order={o} busy={busy} onAdvance={onAdvance} onOpen={onOpen} />
      ))}
    </div>
  );
}

function DonePane({ row, catalogue, onClose, onOpenOrder, onOpenDoc }) {
  useEffect(() => {
    if (!row) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [row, onClose]);
  if (!row) return null;

  const nameOf = (id) => machineFor(catalogue, id)?.name || id;
  const facts = [
    { label: "Reported", value: row.at && clock(row.at) },
    { label: "Ordered by", value: row.orderedBy },
    { label: "Uploaded by", value: row.filedBy && `Dr. ${row.filedBy}` },
    { label: "Patient is now", value: row.gone ? "Has left" : row.where || "On the floor" },
  ].filter((fact) => fact.value);

  return (
    <div className="detail-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="detail-pane results-pane" role="dialog" aria-label="Tests done today">
        <ArrivalPanelHead
          arrival={row}
          facts={[
            {
              icon: CircleCheck,
              text: `${row.machines.length} test${row.machines.length === 1 ? "" : "s"} done`,
            },
          ]}
          onClose={onClose}
        />
        <div className="dp-scroll">
          <div className="dp-inner">
            <div className="dp-sec">
              <div className="dp-sec-title">Tests done</div>
              <ul className="mroom__donelist">
                {row.machines.map((m) => (
                  <li key={m.id} className="mroom__doneitem">
                    <span className="mroom__donename">
                      <MachineIcon id={m.id} /> {nameOf(m.id)}
                    </span>
                    <span className="dp-acts">
                      {m.docId && (
                        <button
                          type="button"
                          className="st-btn st-btn-g"
                          onClick={() => onOpenDoc(m.docId, nameOf(m.id))}
                        >
                          <Ico as={FileText} /> View report
                        </button>
                      )}
                      {m.orderId && (
                        <button
                          type="button"
                          className="st-btn st-btn-g"
                          onClick={() => onOpenOrder(m.orderId)}
                        >
                          <Ico as={Activity} /> Open test
                        </button>
                      )}
                      {!m.docId && !m.orderId && <span className="dp-hint">No report on file</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="dp-sec">
              <div className="dp-sec-title">Details</div>
              <dl className="mroom__facts">
                {facts.map((fact) => (
                  <div key={fact.label}>
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function DoneRow({ row, catalogue, onOpen, onOpenDoc }) {
  const nameOf = (id) => machineFor(catalogue, id)?.name || id;
  const open = () => onOpen(row.patientId);
  return (
    <li className="pt-card lab-pt">
      <span className="mc-av" aria-hidden="true">
        {initials(row.name)}
      </span>
      <div className="pc-body">
        <div className="pc-name">
          <button type="button" className="lab-pt__open" aria-haspopup="dialog" onClick={open}>
            {row.name}
          </button>
          {row.fileNo && <span className="badge b-ink">{row.fileNo}</span>}
        </div>
        <div className="pc-meta">
          {[
            ageSex(row),
            row.filedBy && `Uploaded by Dr. ${row.filedBy}`,
            row.orderedBy && `Ordered by ${row.orderedBy}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        <div className="pc-tests pc-tests--filed">
          {row.machines.map((m) => (
            <span key={m.id} className="pc-test">
              <MachineIcon id={m.id} /> {nameOf(m.id)}
              {m.docId && (
                <button
                  type="button"
                  className="pc-recheck"
                  title="Recheck submitted report"
                  aria-label={`Recheck ${nameOf(m.id)} report for ${row.name}`}
                  onClick={() => onOpenDoc(m.docId, nameOf(m.id))}
                >
                  <Ico as={Search} size={13} />
                </button>
              )}
            </span>
          ))}
        </div>
      </div>
      <div className="pc-r">
        <span className="sp sp-done">
          <Ico as={Check} /> {row.machines.length} done
        </span>
        <span className="pc-tlbl">reported {clock(row.at)}</span>
        <span className="pc-tlbl">{row.gone ? "Has left" : row.where || "On the floor"}</span>
      </div>
    </li>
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
  canCancelAny,
  siblings = [],
  onSwitch,
  onToast,
  busy,
}) {
  const { data: catalogue = [] } = useMachines(useStation());
  const paneRef = useRef(null);
  const fileRef = useRef(null);
  const extraRef = useRef(null);
  const [replacing, setReplacing] = useState(false);
  const [dock, setDock] = useState(null);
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
        className="detail-pane results-pane lab-pane"
        ref={paneRef}
        role="dialog"
        aria-label="Machine test"
      >
        <ArrivalPanelHead
          arrival={order}
          facts={[
            siblings.length > 1
              ? null
              : { icon: Activity, text: machine ? machine.name : "Machine test" },
          ]}
          onClose={onClose}
        >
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
          ) : null}
        </ArrivalPanelHead>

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
              {canCancelTest && (order.canCancel || canCancelAny) && (
                <CancelTestControl
                  what={order.tests.join(", ") || "test"}
                  full
                  busy={busy}
                  amount={order.amountTotal}
                  refund={order.amountPaid}
                  patient={order.name}
                  anyStage={
                    canCancelAny
                      ? {
                          label: order.stageLabel || order.sampleStatus,
                          held: order.cancelHeld,
                          resultsOut: order.hasReport || order.hasValues,
                        }
                      : null
                  }
                  onCancel={(body, done) => onCancelTest(order, body, done)}
                />
              )}
              {canCancelTest &&
                !canCancelAny &&
                (order.cancelHeld || order.cancelStage === "request") && (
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
                <div className="dp-sec-title">Enter results</div>
                <LabResultsForm
                  orderId={order.orderId}
                  dock={dock}
                  patient={order}
                  onToast={onToast}
                  onSaved={() => {}}
                  onFailed={() => {}}
                />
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
        <div className="lr-dock" ref={setDock} />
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
  const [openId, setOpenId] = useState(null);
  const [donePatientId, setDonePatientId] = useState(null);
  const [viewingDoc, setViewingDoc] = useState(null);
  // Open by default. Both halves are the day's record, and on a floor where
  // the machines are still run outside Scribe the record IS the story — a tap
  // to reveal it buried the only number worth reading.
  const [showDone, setShowDone] = useState(true);
  const [recordWidth, setRecordWidth] = useListWidth(RECORD_WIDTH);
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
  const { data, isLoading, isError, error, refetch } = useMachineQueue({
    date,
    machine: machineFilter,
    q: debounced,
    station,
  });
  const reconciliation = useMachineReconciliation(station, date);
  useGiniflowLive({ date: data?.date });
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
  const canCancelAny = hasCapability(role, C.GINIFLOW_TEST_CANCEL_ANY);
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
  const machines = data?.machines || [];
  const shownMachines = machines.filter((m) => m.total > 0 || machineFilter === m.id);
  const listProps = {
    busy,
    onAdvance: (...args) => onAdvance(...args),
    onOpen: (o) => setOpenId(o.orderId),
  };
  const openDoc = (id, name) =>
    setViewingDoc({ id, title: `${name} report`, doc_type: "lab_report" });
  const unassigned = data?.unassigned || [];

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
        <StationBar
          icon={
            catalogue.length === 1 ? (
              <MachineIcon id={catalogue[0].id} size={16} />
            ) : (
              <Ico as={Activity} size={16} />
            )
          }
          title={label}
          sub={catalogue.map((m) => m.name).join(" · ")}
          failed={isError}
          tools={
            !showReport && (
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
            )
          }
        />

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
          <div className="inner lab-queue">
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
                      <MachineIcon id={m.id} size={16} />
                    </span>
                    <span className="mroom__mname">{m.name}</span>
                  </span>
                  <span
                    className={`mroom__busy${m.onIt ? " is-busy" : m.waitMinutes ? "" : " is-free"}`}
                  >
                    {m.onIt ? (
                      <>
                        <Ico as={Play} size={11} /> {m.onIt.name}
                      </>
                    ) : (
                      waitLabel(m)
                    )}
                  </span>
                  <span className="mroom__queue">
                    <span className={`mroom__stat${m.waiting ? "" : " is-zero"}`}>
                      <strong>{m.waiting || 0}</strong> waiting
                    </span>
                    <span className={`mroom__stat${m.total ? "" : " is-zero"}`}>
                      <strong>{m.total || 0}</strong> today
                    </span>
                  </span>
                </button>
              ))}
            </div>

            {/* Raising a test at the machine is built and tested, but off until the
              floor decides it wants it — a mistap here creates a real order and
              a real charge against a real patient. Flip to true to bring it
              back; nothing else has to change. */}
            {SHOW_ADD_TEST && <AddTest busy={busy} onAdded={showToast} />}

            {isLoading && (
              <div className="lab-stage">
                <LoadingRows page label="Loading the machine queue" rows={6} />
              </div>
            )}

            {isError && !data && (
              <LabEmpty
                icon={TriangleAlert}
                title="Unable to load the machine queue"
                action={{ label: "Try again", onClick: () => refetch() }}
              >
                {errorText(error)}
              </LabEmpty>
            )}

            {running.length > 0 && (
              <LabSection
                icon={Play}
                tone="running"
                title="On the machine now"
                count={running.length}
                className="mroom__now"
              >
                <TestList rows={running} {...listProps} />
              </LabSection>
            )}

            {!!data && (
              <div className="mroom__split" style={{ "--record": `${recordWidth}px` }}>
                <div className="mroom__col">
                  {shownMachines.map((m) => {
                    const mine = allRows.filter((o) => o.machine === m.id);
                    const waiting = mine.filter((o) => o.stage === "ordered");
                    const open =
                      openMachines[m.id] ?? (waiting.length > 0 || machineFilter === m.id);
                    return (
                      <LabSection
                        key={m.id}
                        iconNode={<MachineIcon id={m.id} size={16} />}
                        tone="waiting"
                        title={m.name}
                        detail={m.onIt ? `${m.onIt.name} is on it` : waitLabel(m)}
                        count={waiting.length}
                        open={open}
                        onToggle={() => setOpenMachines((v) => ({ ...v, [m.id]: !open }))}
                      >
                        {waiting.length ? (
                          <TestList rows={waiting} {...listProps} />
                        ) : (
                          <p className="mroom__none">Nothing waiting on this machine.</p>
                        )}
                      </LabSection>
                    );
                  })}

                  {!shownMachines.length && !unassigned.length && (
                    <LabSection icon={Hourglass} tone="waiting" title="Waiting" count={0}>
                      <LabEmpty
                        icon={debounced ? Search : Activity}
                        title={
                          debounced
                            ? `Nobody matches “${debounced.trim()}” ${onDay(date)}.`
                            : `No machine tests ordered ${onDay(date)}.`
                        }
                      >
                        {debounced
                          ? null
                          : "A test appears here when the consultant bills it in HealthRay."}
                      </LabEmpty>
                    </LabSection>
                  )}

                  {unassigned.length > 0 && (
                    <LabSection
                      icon={CircleHelp}
                      tone="report"
                      title="Not matched to a machine"
                      count={unassigned.length}
                    >
                      <p className="mroom__none">
                        Ordered as machine tests, but the test name matches no machine here.
                      </p>
                      <TestList rows={unassigned} {...listProps} />
                    </LabSection>
                  )}
                </div>

                <ListResizer
                  width={recordWidth}
                  limits={RECORD_WIDTH}
                  onChange={setRecordWidth}
                  label="Resize the done today panel"
                  panelAfter
                />

                <div className="mroom__col">
                  {awaitingReport.length > 0 && (
                    <LabSection
                      icon={FileUp}
                      tone="report"
                      title={doneRung.sectionLabel}
                      count={awaitingReport.length}
                    >
                      <TestList rows={awaitingReport} {...listProps} />
                    </LabSection>
                  )}

                  <LabSection
                    icon={CircleCheck}
                    tone="done"
                    title={date ? "Done that day" : "Done today"}
                    count={doneToday.length}
                    open={showDone}
                    onToggle={() => setShowDone((v) => !v)}
                    action={
                      <span className="mroom__tip">
                        <InfoTip label="About this list">
                          One row per patient. These reports are on the patients&apos; charts.
                          &ldquo;Uploaded by&rdquo; is the login that filed the report, not who ran
                          the test.
                        </InfoTip>
                      </span>
                    }
                  >
                    {reconciliation.isError && (
                      <p className="mroom__none" role="alert">
                        Reports from HealthRay could not be loaded, so this list may be incomplete.{" "}
                        <button
                          type="button"
                          className="sq-clearfilter"
                          onClick={() => reconciliation.refetch()}
                        >
                          Try again
                        </button>
                      </p>
                    )}
                    {doneToday.length ? (
                      <ul className="pt-list">
                        {doneToday.map((r) => (
                          <DoneRow
                            key={r.patientId}
                            row={r}
                            catalogue={catalogue}
                            onOpen={setDonePatientId}
                            onOpenDoc={openDoc}
                          />
                        ))}
                      </ul>
                    ) : (
                      <LabEmpty
                        icon={CircleCheck}
                        title={`Nothing filed from the machines ${onDay(date)}.`}
                      />
                    )}
                  </LabSection>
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

        <DonePane
          row={doneToday.find((r) => r.patientId === donePatientId) || null}
          catalogue={catalogue}
          onClose={() => setDonePatientId(null)}
          onOpenOrder={(orderId) => {
            setDonePatientId(null);
            setOpenId(orderId);
          }}
          onOpenDoc={openDoc}
        />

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
          canCancelAny={canCancelAny}
          siblings={openOrder ? allRows.filter((o) => o.patientId === openOrder.patientId) : []}
          onSwitch={setOpenId}
          onToast={showToast}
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
