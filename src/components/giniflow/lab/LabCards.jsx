import { useRef } from "react";
import {
  ChevronRight,
  Timer,
  CirclePause,
  Clock,
  Hourglass,
  MapPin,
  Microscope,
  Play,
  Split,
  Undo2,
  TriangleAlert,
  Upload,
  Wallet,
} from "lucide-react";
import { REPORT_FILES } from "../../../../shared/reportFiles";
import Ico from "../Ico";
import TeamNote from "../TeamNote";
import RecentConsultChip from "../RecentConsultChip.jsx";
import { HomeCollectionTag } from "./HomeCollectDialog";
import AllReportsButton from "./AllReportsButton";
import PrintLatestReport from "./PrintLatestReport";
import LabStepTrack from "./LabStepTrack";
import { ResultProgressLine } from "./ResultProgress";
import LabNumber from "./LabNumber";
import TestPills from "./TestPills";
import {
  caseTestPills,
  orderTestPills,
  TEST_PILL,
  untrackedTestPills,
} from "../../../../shared/labTestStates.js";
import {
  actionIcon,
  ageSex,
  casesTurnaround,
  avatarColour,
  clock,
  countOf,
  initials,
  minutesSince,
  refByText,
  orderTurnaround,
  plainLabel,
  shortDate,
  stationPill,
  waitText,
} from "./labDisplay";
import { SENT_OUTSIDE, rungFor } from "../../../../shared/labStages.js";
import { testUrgencyLabel } from "../../../../shared/testUrgency.js";

const UPLOAD_WAIT_AMBER = 15;
const UNCOLLECTED_WAIT_AMBER = 60;

export const SENDS_FROM_THE_BENCH = ["sample_sent", SENT_OUTSIDE];

export const sendsFromTheBench = (order) =>
  order.sampleStatus === "drawing" && SENDS_FROM_THE_BENCH.includes(order.nextAction?.to);

export const offersHomeCollection = (order) => order.homeCollectable;

const stillNeedsThePatient = (row) => row.stage.key === "pending";

export const cannotBeWorked = (row) => stillNeedsThePatient(row) && !row.collectable;

const unreachableReason = (row) =>
  stillNeedsThePatient(row) && row.finished
    ? "Patient has left — sample can no longer be taken"
    : null;

const joined = (parts) => parts.filter(Boolean).join(" · ");

export function BreakButton({ busy, onClick, full = false }) {
  return (
    <button
      type="button"
      className={`st-btn st-btn-g${full ? " btn-full" : ""}`}
      disabled={busy}
      title="The sample is sent and the patient is leaving for a while — their wait starts when they are back at vitals"
      onClick={onClick}
    >
      <Ico as={CirclePause} /> Send · patient on break
    </button>
  );
}

export function HomeCollectButton({ busy, onClick, full = false }) {
  return (
    <button
      type="button"
      className={`st-btn st-btn-tl${full ? " btn-full" : ""}`}
      disabled={busy}
      onClick={onClick}
    >
      <Ico as={Play} /> Start collection
    </button>
  );
}

export function Tests({ tests, outsourced, onPick }) {
  return (
    <div className="pc-tests">
      <Ico as={Microscope} />
      <TestPills tests={tests} outsourced={outsourced} onPick={onPick} />
      {tests.length > 1 && <strong>{tests.length} tests</strong>}
    </div>
  );
}

function TestStatus({ show, tests, outsourced, onPick, children }) {
  const done = tests.filter((test) => test.state === TEST_PILL.in).length;
  if (!show) {
    return (
      <div className="lab-pt__status">
        {countOf(tests.length, "test")} · {done} of {countOf(tests.length, "result")} in
      </div>
    );
  }
  return (
    <>
      <Tests tests={tests} outsourced={outsourced} onPick={onPick} />
      {children}
    </>
  );
}

function Turnaround({ minutes }) {
  if (minutes === null) return null;
  return (
    <div className="lab-pt__wait" title="Time from sample collection to results">
      <Ico as={Timer} size={13} />
      <span className="pc-time">{waitText(minutes)}</span>
      <span className="pc-tlbl">collection to result</span>
    </div>
  );
}

export function SampleNumber({ row }) {
  return row.sampleNo > 1 ? <span className="badge b-amb">Sample {row.sampleNo}</span> : null;
}

export function RefundedNotice({ refunded, ask }) {
  if (!refunded?.length) return null;
  const bills = [...new Set(refunded.map((test) => test.billNo))].join(", ");
  return (
    <Blocked icon={Undo2}>
      <strong>Refunded on bill {bills}:</strong> {refunded.map((test) => test.name).join(", ")}
      {ask && ` — please cancel ${refunded.length > 1 ? "these tests" : "this test"}`}
    </Blocked>
  );
}

function Blocked({ icon = CirclePause, children }) {
  return (
    <div className="lab-blocked">
      <Ico as={icon} /> {children}
    </div>
  );
}

export function WaitLine({ value, label, late = false }) {
  return (
    <div className={`lab-pt__wait${late ? " late" : ""}`}>
      <Ico as={late ? TriangleAlert : Clock} size={13} />
      <span className="pc-time">{value}</span>
      <span className="pc-tlbl">{label}</span>
    </div>
  );
}

function Wait({ minutes, label, late = false }) {
  if (minutes === null) return null;
  return <WaitLine value={waitText(minutes)} label={label} late={late} />;
}

export function PatientRow({
  row,
  labNos = [],
  tags,
  meta,
  onOpen,
  opensDialog = true,
  dimmed = false,
  side,
  children,
}) {
  const who = ageSex(row);
  const details = joined(meta);
  return (
    <li
      className={`pt-card lab-pt lab-pt--row${dimmed ? " is-unreachable" : ""}${onOpen ? "" : " is-static"}`}
    >
      <span
        className="pc-av"
        style={{ background: avatarColour(row.patientId) }}
        aria-hidden="true"
      >
        {initials(row.name)}
      </span>
      <div className="pc-body">
        <div className="pc-name">
          {onOpen ? (
            <button
              type="button"
              className="lab-pt__open"
              aria-haspopup={opensDialog ? "dialog" : undefined}
              onClick={() => onOpen(row)}
            >
              {row.name}
            </button>
          ) : (
            <span>{row.name}</span>
          )}
          {row.fileNo && <span className="badge b-ink">{row.fileNo}</span>}
          <LabNumber numbers={labNos} />
          {tags}
        </div>
        <div className="pc-meta">
          {who}
          {row.phone && (
            <>
              {who && " · "}
              <a className="hp-phone" href={`tel:${row.phone}`} aria-label={`Call ${row.name}`}>
                {row.phone}
              </a>
            </>
          )}
          {details && (who || row.phone) && " · "}
          {details}
        </div>
        {children}
      </div>
      <div className="pc-r">{side}</div>
      {onOpen && (
        <span className="lab-pt__go">
          <Ico as={ChevronRight} size={16} />
        </span>
      )}
    </li>
  );
}

function UploadAction({ busy, onFile }) {
  const input = useRef(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={REPORT_FILES}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className="st-btn st-btn-tl"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <Ico as={Upload} /> Upload report
      </button>
    </>
  );
}

export function OrderPill({ order, group }) {
  const onHold = group.key === "ready" && !order.nextAction && order.blockedReason;
  return onHold ? (
    <span className="sp sp-sample">On hold</span>
  ) : (
    <span className={`sp ${group.pill}`}>{group.pillText}</span>
  );
}

function OrderAction({ order, group, busy, onAdvance, onUpload, onHomeCollect }) {
  if (offersHomeCollection(order) && onHomeCollect)
    return <HomeCollectButton busy={busy} onClick={() => onHomeCollect(order)} />;
  const next = order.nextAction;
  if (!next) return <OrderPill order={order} group={group} />;
  if (next.to === "uploaded")
    return <UploadAction busy={busy} onFile={(file) => onUpload(order, file)} />;
  return (
    <>
      <button
        type="button"
        className="st-btn st-btn-tl"
        disabled={busy}
        onClick={() => onAdvance(order, next.to)}
      >
        <Ico as={actionIcon(next.to)} /> {plainLabel(next.label)}
      </button>
      {sendsFromTheBench(order) && (
        <BreakButton busy={busy} onClick={() => onAdvance(order, next.to, true)} />
      )}
    </>
  );
}

export function LabCard({
  order,
  group,
  onAdvance,
  onUpload,
  onOpen,
  onHomeCollect,
  onSplit,
  busy,
  canPrint = false,
  showStatus = true,
}) {
  const uploaded = group.key === "uploaded";
  const minutes = minutesSince(order.since);
  return (
    <PatientRow
      row={order}
      labNos={[order.labNo]}
      onOpen={onOpen}
      tags={
        <>
          <SampleNumber row={order} />
          <RecentConsultChip recent={order.recentConsult} />
          {uploaded && order.uploadedAt && (
            <span className="badge b-grn">Uploaded {clock(order.uploadedAt)}</span>
          )}
          <HomeCollectionTag row={order} />
          {order.urgency !== "today" && (
            <span className="badge b-ink">
              Ordered for {testUrgencyLabel(order.urgency).toLowerCase()}
            </span>
          )}
        </>
      }
      meta={[
        refByText(order),
        order.orderedBy && `Ordered by ${order.orderedBy}`,
        clock(order.orderedAt),
        order.fromDate && `From ${shortDate(order.fromDate)}`,
      ]}
      side={
        <>
          <OrderAction
            order={order}
            group={group}
            busy={busy}
            onAdvance={onAdvance}
            onUpload={onUpload}
            onHomeCollect={onHomeCollect}
          />
          {order.canSplit && onSplit && (
            <button
              type="button"
              className="st-btn st-btn-g"
              disabled={busy}
              onClick={() => onSplit(order)}
            >
              <Ico as={Split} /> Split tests
            </button>
          )}
          {canPrint && uploaded && (order.paid || order.released) ? (
            <PrintLatestReport
              targets={[{ kind: "order", ref: order.orderId }]}
              patient={order}
              fallbackOrderId={order.reportUrl ? order.orderId : null}
            />
          ) : null}
          {uploaded ? (
            <Turnaround minutes={orderTurnaround(order)} />
          ) : (
            <Wait
              minutes={minutes}
              label={group.timerLabel}
              late={group.key === "ready" && minutes >= UPLOAD_WAIT_AMBER}
            />
          )}
        </>
      }
    >
      <TestStatus
        show={showStatus}
        tests={orderTestPills(order)}
        outsourced={order.tests.filter((t) => t.outsourced).map((t) => t.name)}
        onPick={onOpen ? (test) => onOpen(order, test) : null}
      >
        <LabStepTrack steps={order.steps} />
        <ResultProgressLine
          progresses={[order.resultProgress]}
          awaitingReport={group.key === "ready"}
        />
      </TestStatus>
      <TeamNote note={order.teamNote} />
      <RefundedNotice refunded={order.refunded} ask={!uploaded} />
      {order.blockedReason && (
        <Blocked icon={order.paid ? CirclePause : Wallet}>{order.blockedReason}</Blocked>
      )}
    </PatientRow>
  );
}

const hasPrintable = (c) => c.hasReport || c.hasValues || c.reportCount > 0;

export function HealthrayCard({
  row,
  onOpen,
  readOnly = false,
  canPrint = false,
  showStatus = true,
}) {
  const where = stationPill(row);
  const minutes = minutesSince(row.stageAt);
  const blocked = unreachableReason(row);
  const reported = row.reportedOn ? `all reported by ${clock(row.reportedOn)}` : "all reported";
  return (
    <PatientRow
      row={row}
      labNos={row.caseList.map((c) => c.labNo)}
      onOpen={readOnly ? null : onOpen}
      dimmed={readOnly || !!blocked}
      tags={<HomeCollectionTag row={row} />}
      meta={[
        refByText(row),
        row.registeredAt && clock(row.registeredAt),
        countOf(row.cases, "case"),
        row.outstanding > 0 ? `${row.outstanding} still out` : reported,
      ]}
      side={
        <>
          <span className={`sp ${blocked ? "sp-process" : row.stage.pill}`}>
            {blocked ? "Not taken" : row.stage.label}
          </span>
          {canPrint && row.stage.key === "reported" && row.caseList.some(hasPrintable) ? (
            <PrintLatestReport
              targets={row.caseList.map((c) => ({ kind: "case", ref: c.caseNo }))}
              patient={row}
            />
          ) : null}
          {row.stage.key === "reported" ? (
            <Turnaround minutes={casesTurnaround(row.caseList)} />
          ) : (
            <Wait
              minutes={minutes}
              label={row.stage.since}
              late={stillNeedsThePatient(row) && minutes > UNCOLLECTED_WAIT_AMBER}
            />
          )}
        </>
      }
    >
      <TestStatus
        show={showStatus}
        tests={caseTestPills(row)}
        outsourced={row.outsourcedTests}
        onPick={onOpen && !readOnly ? (test) => onOpen(row, test) : null}
      >
        <LabStepTrack steps={row.steps} />
        <ResultProgressLine
          progresses={row.caseList.map((c) => c.resultProgress)}
          awaitingReport={row.stage.key === "results"}
        />
      </TestStatus>
      <div className="lab-pt__where">
        <Ico as={MapPin} />
        <span>
          <strong>{where.text}</strong> · {where.sub}
        </span>
      </div>
      <TeamNote note={row.teamNote} />
      {blocked && <Blocked>{blocked}</Blocked>}
    </PatientRow>
  );
}

export function AwaitingCard({ row }) {
  return (
    <PatientRow
      row={row}
      dimmed
      tags={<RecentConsultChip recent={row.recentConsult} />}
      meta={[refByText(row), row.station, row.since && `arrived ${clock(row.since)}`]}
      side={
        <>
          <span className="sp sp-process">No case</span>
          <Wait minutes={minutesSince(row.since)} label="on the floor" />
        </>
      }
    >
      <Blocked icon={Hourglass}>{row.blockedReason}</Blocked>
    </PatientRow>
  );
}

export function DoneHereCard({ row }) {
  const rung = rungFor(row.stage);
  const printing = {
    targets: row.printTargets,
    patient: row,
    fallbackOrderId: row.reportUrl ? row.orderId : null,
  };
  return (
    <PatientRow
      row={row}
      labNos={row.labNos}
      meta={[
        refByText(row),
        row.caseCount && countOf(row.caseCount, "case"),
        row.since && clock(row.since),
      ]}
      side={
        <>
          <span className={`sp ${rung?.pill || "sp-process"}`}>
            {rung?.stageLabel || row.stage}
          </span>
          {row.printTargets?.length > 0 && (
            <>
              <PrintLatestReport {...printing} />
              <AllReportsButton {...printing} />
            </>
          )}
        </>
      }
    >
      {!!row.tests?.length && (
        <Tests tests={untrackedTestPills(row.tests)} outsourced={row.outsourcedTests} />
      )}
    </PatientRow>
  );
}
