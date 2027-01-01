import { errorText } from "../../../lib/errorText";
import { useCallback, useEffect, useRef, useState } from "react";
import PrintLabelsDialog from "../../labLabels/PrintLabelsDialog";
import usePrintBlob from "../../../hooks/usePrintBlob";
import { useSearchParams } from "react-router-dom";
import {
  useLabQueue,
  useAdvanceSample,
  useFinishWithoutRest,
  useCancelLabStart,
  useCancelLabTest,
  useCancelLabCase,
  useUploadReport,
  useMarkCaseSentOutside,
  useMarkLabCaseAction,
  useUploadLabCaseReport,
  reportHref,
  useOutsidePendingCount,
} from "../../../queries/hooks/useGiniflowLab";
import { useGiniflowLive } from "../../../queries/hooks/useGiniflowLive";
import {
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  Check,
  CircleCheck,
  CirclePause,
  FileText,
  Files,
  FlaskConical,
  House,
  Printer,
  Receipt,
  SearchX,
  TriangleAlert,
  Split,
  Undo2,
  UserX,
  Wallet,
  Zap,
} from "lucide-react";
import Ico from "../Ico";
import StationBar from "../StationBar";
import SearchBox from "../../ui/SearchBox";
import ListResizer, { useListWidth } from "../../ui/ListResizer";
import "../../../styles/giniflow-station.css";
import StationDateFilter, { StationPastDayBanner, onDay } from "../StationDateFilter";
import useStationDate from "../../../hooks/useStationDate";
import { longDay } from "../../billing/counter/CounterDate";
import "../../../pages/giniflow/MachineStationPage.css";
import CancelledTestsPanel from "../CancelledTestsPanel";
import { useCancelledTests } from "../../../queries/hooks/useGiniflowCancelled";
import OutsidePendingPanel from "./OutsidePendingPanel";
import HomePlanPanel from "./HomePlanPanel";
import DateChangeRequests from "../../requests/DateChangeRequests";
import ServiceRequests from "../../requests/ServiceRequests";
import LabAppRequests from "../../requests/LabAppRequests";
import HomePlanBill, { useHomeBill } from "./HomePlanBill";
import LabBillCalculator from "./calculator/LabBillCalculator";
import useLabEstimate from "./calculator/useLabEstimate";
import PharmacyBillsPanel from "../../billing/counter/PharmacyBillsPanel";
import HomeCollectDialog, { HomeCollectionTag } from "./HomeCollectDialog";
import LabViewTabs from "./LabViewTabs";
import LabStageTiles from "./LabStageTiles";
import LabSection, { LabEmpty, LabGroup, TestStatusToggle } from "./LabSection";
import LabAttachmentsDialog from "./LabAttachmentsDialog";
import SavedReports from "./SavedReports";
import SendReportWhatsApp from "./SendReportWhatsApp";
import LabReportFiles from "./LabReportFiles";
import LabNumber from "./LabNumber";
import PastReadings from "./PastReadings";
import PatientIdentity from "./PatientIdentity";
import LabRouteDialog from "./LabRouteDialog";
import SplitTestsDialog from "./SplitTestsDialog";
import LabStepTrack from "./LabStepTrack";
import ReportDropZone from "./ReportDropZone";
import { ResultSummary, dueText, resultsStillDue } from "./ResultProgress";
import {
  AwaitingCard,
  BreakButton,
  DoneHereCard,
  HealthrayCard,
  HomeCollectButton,
  LabCard,
  RefundedNotice,
  SampleNumber,
  OrderPill,
  SENDS_FROM_THE_BENCH,
  cannotBeWorked,
  offersHomeCollection,
  sendsFromTheBench,
} from "./LabCards";
import {
  RECORD_ICON,
  ROOM_ICONS,
  STAGE_ICONS,
  actionIcon,
  clock,
  countOf,
  plainLabel,
  shortDate,
  stationPill,
  refByText,
} from "./labDisplay";
import LoadingRows from "../LoadingRows";
import LabHistorySearch from "./LabHistorySearch";
import "./labRoom.css";
import LabSiteControl from "../LabSiteControl";
import useDismiss from "./useDismiss";
import LabResultsForm from "../LabResultsForm";
import useUnsavedResults from "./useUnsavedResults";
import { reportFileProblem } from "../../../../shared/reportFiles";
import PdfViewerModal from "../../visit/PdfViewerModal";
import ConfirmModal from "../../ui/ConfirmModal";
import InfoTip from "../../ui/InfoTip";
import StationNotice from "../StationNotice";
import CancelTestControl from "../CancelTestControl";
import TeamNote from "../TeamNote";
import { cancelledText, cancelledToastMs, TOAST_MS } from "../../../lib/testCancelText.js";
import useAuthStore from "../../../stores/authStore";
import UrgentCancelControl, { CancelHeldBadge } from "../UrgentCancelControl";
import { CAPABILITIES as CAP, hasCapability } from "../../../../shared/permissions.js";
import { refundOnTestCancel } from "../../../../shared/labPayment.js";
import { CANCEL_STAGE } from "../../../../shared/testCancelStages.js";
import { LAB_SIDE } from "../../../../shared/labRoute.js";
import ReleaseRequestPanel from "./ReleaseRequestPanel";
import AnalyzerReviewPanel from "./AnalyzerReviewPanel";
import { useAnalyzerMessages, useAnalyzerReview } from "../../../queries/hooks/useLabAnalyzers";
import ReportReleasesPage from "../../../pages/billing/ReportReleasesPage";
import { useReleaseRequests } from "../../../queries/hooks/useReportReleases";
import { testCancelReasonLabel } from "../../../../shared/testCancelReasons.js";
import { OutsourcedTag, TestNames } from "../OutsourcedTests.jsx";
import {
  LAB_ROOMS,
  LAB_RUNGS,
  visibleRungs,
  BUCKET_TO_STAGE,
  markableRungs,
  ACTION_PAST_LABEL,
  SAMPLE_STATUS_TO_STAGE,
  rungFor,
  stageIndexOf,
  OUTSIDE_UPLOADABLE,
  SENT_OUTSIDE,
} from "../../../../shared/labStages.js";

const orderTestNames = (order) => order.tests.map((t) => t.name);
const orderOutsourced = (order) => order.tests.filter((t) => t.outsourced).map((t) => t.name);

const atLeast = (sampleStatus, stageKey) =>
  stageIndexOf(SAMPLE_STATUS_TO_STAGE[sampleStatus]) >= stageIndexOf(stageKey);

// The pill is where the patient is; the line under it says what that means for
// a sample still running. "Exited" with "patient is here" underneath was the
// screen contradicting itself.
// Wording taken from the reference design's own lab pane (gini-stations.html
// `openLab`): "✓ Mark sample collected", under the heading "Update status", with
// its hint "Mark that you have collected the sample from this patient." The Gini
// queue above already speaks that way and these must not speak differently for
// the same physical act.
//
// One action only. A "mark chased" button was here briefly and is gone: it
// appears nowhere in the reference, and inventing vocabulary for a screen that
// has a design is how two screens end up describing the same floor differently.
//
// `shows` is the point: an action that cannot apply must not be offered. A
// sample already collected has nothing left to mark.
const CASE_ACTIONS = [
  ...markableRungs().map((r) => ({
    action: r.action,
    doneLabel: r.actionDone,
    hint: r.actionHint,
    needsPatient: r.needsPatient,
  })),
  {
    action: SENT_OUTSIDE,
    doneLabel: "Sent to outside lab",
    hint: "Send the sample to the outside lab, then tick here. Upload the report from Outside reports pending when it comes back.",
    needsPatient: false,
  },
];

const ACTION_LABEL = { ...ACTION_PAST_LABEL, [SENT_OUTSIDE]: "Sent to outside lab" };

const groupsFor = (room) =>
  visibleRungs(room).map((r) => ({
    key: r.bucket,
    stageKey: r.key,
    filterKey: r.filter,
    room: r.room,
    label: r.sectionLabel,
    pill: r.pill,
    pillText: r.pillText,
    timerLabel: r.timerLabel,
  }));

// The filter row across the top. Keys match the sections below: the three
// running stages, plus the two columns of the split underneath them.
const filtersFor = (room) =>
  visibleRungs(room).map((r) => ({ key: r.filter, label: r.filterLabel }));

// The wording each room opens and closes on. Everything else on the page comes
// from the ladder; these are the two columns whose meaning changes with who is
// standing at the bench.
const ROOM_COPY = {
  all: {
    title: "Gini Lab",
    station: "Lab Station",
    firstLabel: "To call — start lab steps",
    firstEmpty: "Nobody waiting to be called.",
    lastLabel: "Lab done",
    lastEmpty: "No case has reported yet today.",
  },
  collection: {
    title: "Lab · Collection room",
    station: "Lab Station 1",
    firstLabel: "To call — test ordered",
    firstEmpty: "Nobody waiting to be called.",
    lastLabel: "Sent to the lab",
    lastEmpty: "Nothing sent to the lab yet today.",
  },
  processing: {
    title: "Lab · Processing room",
    station: "Lab Station 2",
    firstLabel: "Inbox — on the way from collection",
    firstEmpty: "No samples waiting to be received.",
    lastLabel: "Reports uploaded",
    lastEmpty: "No case has reported yet today.",
  },
};

const UNREACHABLE_GROUPS = [
  {
    key: "in_room",
    icon: CirclePause,
    label: "In a room — collect once free",
    hint: "Somebody else has the patient right now. This clears itself when they come out.",
    holds: (r) => !r.finished,
  },
  {
    key: "gone",
    icon: UserX,
    label: "Left the floor — sample not taken",
    hint: "The patient has gone home, so this sample cannot be drawn today. Chase it separately.",
    holds: (r) => r.finished,
  },
];

const leftUncollected = ({ source, row }) =>
  source === "giniflow" && row.paid && row.leftFloor && row.sampleStatus === "paid";

const SENT_LIST = {
  key: "sent",
  label: "Waiting for the lab to receive them",
  hint: "The collection room is finished with these. The lab room clears them as they arrive.",
  holds: () => true,
};

const DONE_SPLIT = [
  {
    key: "on_floor",
    label: "Still on the floor",
    hint: "Results are back and waiting for them at the next station.",
    holds: (r) => r.onFloor && !r.labOnly,
  },
  // Samples-only patients have no next station, so the group above would tell
  // the lab somebody downstream is waiting when nobody is.
  {
    key: "samples_only",
    label: "Lab only — free to go",
    hint: "Booked for the test alone, so nothing downstream is waiting on these.",
    holds: (r) => r.onFloor && r.labOnly,
  },
  {
    key: "left",
    label: "Left the floor",
    hint: "Nobody is waiting on these — kept for the day's record.",
    holds: (r) => !r.onFloor,
  },
];

const UNCOLLECTED_GROUP = groupsFor(LAB_ROOMS.COLLECTION)[0];

const GROUP_TO_STAGE = BUCKET_TO_STAGE;

// One clock for two sources. The lists used to be a Gini block followed by a
// HealthRay block, so a case registered at 15:31 could sit above one from 09:12
// and the column read in no order at all. Sorted ascending, the top of every
// list is the person who has been waiting longest — the list is also the order
// to work them in. A row with no timestamp sorts last rather than jumping to
// the top on a 1970 epoch.
const rowTime = (r) => {
  const iso = r.source === "giniflow" ? r.row.orderedAt : r.row.registeredAt;
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : Infinity;
};
const byTimeAsc = (a, b) => rowTime(a) - rowTime(b);

const TEST_STATUS_LABEL = {
  ordered: "Ordered",
  payment_pending: "Ordered",
  paid: "Ordered",
  drawing: "Collecting",
  sample_collected: "Sample taken",
  sent_outside: "Sent to outside lab",
  sample_sent: "Sent to lab",
  sample_received: "Received",
  processing: "In analyzer",
  results_ready: "Result ready",
  uploaded: "Uploaded",
};

// A hospital-lab row has no patient_id until the detail sync matches the case
// to a chart, so `patientId` is null for a walk-in the hospital registered on
// its own. That null cannot address a row: it equals the closed state, so the
// pane opened itself on load and every close re-matched the same row. `rowKey`
// is the identity the query grouped on and is never null; the local fallback
// only covers a server that has not shipped it yet.
const caseRowKey = (r) => r.rowKey ?? r.patientId ?? `hr:${r.fileNo || "?"}`;

const orderLabTarget = (order) => ({
  kind: "order",
  ref: order.orderId,
  patient: { name: order.name, fileNo: order.fileNo },
  visitDate: order.visitDate,
  tests: order.tests.map((test) => ({
    id: test.id,
    name: test.name,
    side: test.outsourced ? LAB_SIDE.OUTSIDE : LAB_SIDE.INHOUSE,
  })),
});

const caseLabTarget = (c, row, date) => ({
  kind: "case",
  ref: c.caseNo,
  patient: { name: row.name, fileNo: row.fileNo },
  visitDate: date,
  tests: c.tests.map((name) => ({
    id: name,
    name,
    side: (c.outsourcedTests || []).includes(name) ? LAB_SIDE.OUTSIDE : LAB_SIDE.INHOUSE,
  })),
});

function LabFileActions({ target, count, canAttach, onReports, onSwitch }) {
  return (
    <>
      {canAttach && (
        <button type="button" className="st-btn st-btn-g" onClick={() => onReports(target)}>
          <Ico as={Files} /> Reports ({count || 0})
        </button>
      )}
      {onSwitch && (
        <button type="button" className="st-btn st-btn-g" onClick={() => onSwitch(target)}>
          <Ico as={ArrowLeftRight} /> Change lab
        </button>
      )}
    </>
  );
}

const hasReportFiles = (row) => row.reportCount > 0 || row.savedCopyCount > 0;

function CaseSection({ id, title, children }) {
  return (
    <section className="hr-sub" aria-labelledby={id}>
      <h3 id={id} className="hr-sub__title">
        {title}
      </h3>
      {children}
    </section>
  );
}

const orderStageNow = (order, single) => ({
  label: TEST_STATUS_LABEL[order.sampleStatus] || order.sampleStatus,
  held: order.cancelHeld,
  resultsOut: order.cancelStage === CANCEL_STAGE.locked || Boolean(order.resultProgress?.started),
  sharedReport: single && order.tests.length > 1 && Boolean(order.reportUrl),
});

const caseStageNow = (c, single) => ({
  label: c.stage.label,
  held: c.cancelHeld,
  resultsOut:
    c.cancelStage === CANCEL_STAGE.locked || c.hasReport || Boolean(c.resultProgress?.started),
  sharedReport: single && c.tests.length > 1 && Boolean(c.hasReport),
});

const offersUrgentCancel = (room, held, stage) =>
  held || (room !== LAB_ROOMS.PROCESSING && stage === CANCEL_STAGE.request);

function LabDetailPane({
  canSeeReadings,
  order,
  focusTest,
  group,
  room,
  onViewReport,
  onClose,
  onAdvance,
  onCancelStart,
  onUpload,
  onFinish,
  finishing,
  onResultsSaved,
  onResultsApproved,
  onResultsFailed,
  onCancelTest,
  onCancelAll,
  canCancelTest,
  canCancelAny,
  onHomeCollect,
  onBill,
  canManageReport,
  onPrintLabels,
  onReports,
  onSwitchLab,
  onSplit,
  onToast,
  busy,
}) {
  // Same rule as the hospital-case pane: results belong to the analyzer bench.
  const atTheBench = room !== "collection";
  const paneRef = useRef(null);
  const unsaved = useUnsavedResults(onClose, order);
  const [dock, setDock] = useState(null);
  useDismiss(!!order, unsaved.requestClose, paneRef, { holdFocus: true });
  if (!order) return null;

  // 'uploaded' included: typing the values finishes the order, and the whole
  // point of having both is that the scan can still be attached afterwards —
  // which the upload zone disappearing would have quietly prevented.
  const cleared = order.paid || order.released;
  const canUpload =
    (atTheBench && atLeast(order.sampleStatus, "results") && cleared) ||
    (order.outsourced && cleared && OUTSIDE_UPLOADABLE.includes(order.sampleStatus));
  const canEnterResults = atTheBench && atLeast(order.sampleStatus, "processing") && cleared;

  return (
    <div className="detail-overlay">
      <div
        className="detail-pane results-pane lab-pane"
        ref={paneRef}
        role="dialog"
        aria-label="Lab order"
      >
        <div className="dp-head">
          <div className="dp-title-row">
            <button type="button" className="st-btn st-btn-g" onClick={unsaved.requestClose}>
              <Ico as={ArrowLeft} /> Back
            </button>
            <PatientIdentity
              name={order.name}
              age={order.age}
              sex={order.sex}
              fileNo={order.fileNo}
              phone={order.phone}
              recentConsult={order.recentConsult}
            />
            {canSeeReadings && order.patientId && (
              <PastReadings key={order.patientId} patient={order} />
            )}
            <OrderPill order={order} group={group} />
          </div>
          <div className="dp-meta">
            <LabNumber numbers={[order.labNo]} pending />{" "}
            {order.tests.length ? (
              <InfoTip
                trigger={`${order.tests.length} ${order.tests.length === 1 ? "test" : "tests"}`}
              >
                <TestNames
                  names={orderTestNames(order)}
                  outsourced={orderOutsourced(order)}
                  separator={<br />}
                />
              </InfoTip>
            ) : (
              "No tests listed"
            )}{" "}
            <HomeCollectionTag row={order} /> <SampleNumber row={order} /> {refByText(order)}
          </div>
        </div>

        <div className="dp-scroll">
          <div className="dp-inner">
            {(order.reportUrl || order.reportCount > 0) && (
              <div className="dp-sec">
                <div className="dp-sec-title">Reports</div>
                {order.reportCount > 0 ? (
                  <LabReportFiles
                    target={orderLabTarget(order)}
                    busy={busy}
                    onView={onViewReport}
                    onToast={onToast}
                  />
                ) : (
                  <a
                    className="st-btn st-btn-g"
                    href={reportHref(order.orderId)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Ico as={FileText} /> View uploaded report
                  </a>
                )}
              </div>
            )}

            {order.savedCopyCount > 0 && (
              <SavedReports
                target={orderLabTarget(order)}
                onView={onViewReport}
                onToast={onToast}
              />
            )}

            {canUpload && !(order.reportUrl && canManageReport) && (
              <div className="dp-sec">
                <div className="dp-sec-title">Upload report — triggers MO notification</div>
                <ReportDropZone busy={busy} onFile={(file) => onUpload(order, file)}>
                  <p className="dp-trigger">
                    <Ico as={Zap} />
                    <span>
                      Uploading this report automatically changes this patient's status to{" "}
                      <strong>“Results ready”</strong> on the MO and SD dashboards.
                    </span>
                  </p>
                </ReportDropZone>
              </div>
            )}

            {!canEnterResults && <ResultSummary progress={order.resultProgress} />}

            {order.visitId && <LabSiteControl visitId={order.visitId} />}
            {order.visitId && order.homeCollection && onBill ? (
              <button
                type="button"
                className="st-btn st-btn-g"
                onClick={() => onBill(order.visitId)}
              >
                <Ico as={Receipt} /> Create bill
              </button>
            ) : null}
            {order.homeCollected && !order.paid ? (
              <ReleaseRequestPanel
                visitId={order.visitId}
                patient={{ name: order.name, file_no: order.fileNo }}
                request={order.releaseRequest}
                onToast={onToast}
              />
            ) : null}
            <div className="dp-sec">
              <div className="lab-sec-head">
                <div className="dp-sec-title">Tests ordered</div>
                <button
                  type="button"
                  className="st-btn st-btn-g"
                  onClick={() => onPrintLabels(order)}
                >
                  <Ico as={Printer} /> Print labels
                </button>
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
                <LabFileActions
                  target={orderLabTarget(order)}
                  count={(order.reportCount || 0) + (order.savedCopyCount || 0)}
                  canAttach={atLeast(order.sampleStatus, "collected")}
                  onReports={onReports}
                  onSwitch={onSwitchLab}
                />
                {canManageReport &&
                group?.key === "uploaded" &&
                cleared &&
                !hasReportFiles(order) ? (
                  <SendReportWhatsApp targets={[orderLabTarget(order)]} patient={order} />
                ) : null}
              </div>
              <TeamNote note={order.teamNote} />
              <RefundedNotice refunded={order.refunded} ask={order.sampleStatus !== "uploaded"} />
              {order.tests.map((t) => (
                <div className="test-row" key={t.id || t.name}>
                  <div className="tr-name">
                    {t.name}
                    {t.outsourced && <OutsourcedTag />}
                  </div>
                  <div className="tr-status">
                    <span className="badge b-ink">
                      {TEST_STATUS_LABEL[t.status] || t.status || "Ordered"}
                    </span>
                  </div>
                  {canCancelTest && (order.canCancel || canCancelAny) && t.id && (
                    <CancelTestControl
                      what={t.name}
                      busy={busy}
                      cases={order.tests.length === 1 ? order.cancellableCases : []}
                      amount={t.price}
                      refund={refundOnTestCancel(order, t.price)}
                      sampleTaken={order.cancelStage === CANCEL_STAGE.request}
                      patient={order.name}
                      anyStage={canCancelAny ? orderStageNow(order, true) : null}
                      onCancel={(body, done) => onCancelTest(order, t, body, done)}
                    />
                  )}
                  {canCancelTest &&
                    !canCancelAny &&
                    t.id &&
                    offersUrgentCancel(room, order.cancelHeld, order.cancelStage) && (
                      <UrgentCancelControl
                        stage={order.cancelStage}
                        held={order.cancelHeld}
                        target={{
                          orderId: order.orderId,
                          ...(order.tests.length > 1 ? { testId: t.id } : {}),
                        }}
                        what={t.name}
                        patient={{ name: order.name, fileNo: order.fileNo }}
                      />
                    )}
                </div>
              ))}
              {order.tests.length === 0 && <div className="dp-hint">No tests on this order.</div>}
              {canCancelTest &&
                order.tests.length > 1 &&
                (order.canCancel ||
                  canCancelAny ||
                  offersUrgentCancel(room, order.cancelHeld, order.cancelStage)) && (
                  <div className="lab-cancel-all">
                    {(order.canCancel || canCancelAny) && (
                      <CancelTestControl
                        full
                        what={`all ${order.tests.length} tests`}
                        detail={`Cancels ${order.tests.map((t) => t.name).join(", ")}`}
                        busy={busy}
                        cases={order.cancellableCases}
                        amount={order.amountTotal}
                        refund={refundOnTestCancel(order, order.amountTotal)}
                        sampleTaken={order.cancelStage === CANCEL_STAGE.request}
                        patient={order.name}
                        anyStage={canCancelAny ? orderStageNow(order, false) : null}
                        onCancel={(body, done) => onCancelAll(order, body, done)}
                      />
                    )}
                    {!canCancelAny &&
                      offersUrgentCancel(room, order.cancelHeld, order.cancelStage) && (
                        <UrgentCancelControl
                          full
                          label={`Request to cancel all ${order.tests.length} tests`}
                          stage={order.cancelStage}
                          held={order.cancelHeld}
                          target={{ orderId: order.orderId }}
                          what={`all tests (${order.tests.map((t) => t.name).join(", ")})`}
                          patient={{ name: order.name, fileNo: order.fileNo }}
                        />
                      )}
                  </div>
                )}
            </div>

            <div className="dp-sec">
              <div className="dp-sec-title">Update status</div>
              {order.cancelHeld ? (
                <CancelHeldBadge />
              ) : offersHomeCollection(order) && onHomeCollect ? (
                <>
                  {order.blockedReason && (
                    <div className="dp-hint lab-blocked">
                      <Ico as={Wallet} /> {order.blockedReason}
                    </div>
                  )}
                  <div className="dp-hint">
                    Home collection patient. Mark the sample when you are back with it, or start the
                    collection here if they came to GHM.
                  </div>
                  <HomeCollectButton full busy={busy} onClick={() => onHomeCollect(order)} />
                </>
              ) : order.blockedReason ? (
                <div className="dp-hint lab-blocked">
                  <Ico as={order.paid ? CirclePause : Wallet} /> {order.blockedReason}
                </div>
              ) : order.nextAction && order.nextAction.to !== "uploaded" ? (
                <>
                  {/* The hint belongs to the step the button performs, so it is
                      asked of the ladder — the same source the hospital-case
                      pane uses. Written as a chain over three sample statuses it
                      could not survive a fourth: every rung added after it fell
                      through to the last branch, so "Mark sent to lab" was
                      captioned "running in the analyzer" and "Start processing"
                      was captioned "results as done". */}
                  <div className="dp-hint">
                    {rungFor(SAMPLE_STATUS_TO_STAGE[order.nextAction.to])?.actionHint}
                  </div>
                  <button
                    className="st-btn st-btn-tl btn-full"
                    disabled={busy}
                    onClick={() => onAdvance(order, order.nextAction.to)}
                  >
                    <Ico as={actionIcon(order.nextAction.to)} />{" "}
                    {plainLabel(order.nextAction.label)}
                  </button>
                  {sendsFromTheBench(order) && (
                    <BreakButton
                      full
                      busy={busy}
                      onClick={() => onAdvance(order, order.nextAction.to, true)}
                    />
                  )}
                  {order.canCancelStart && (
                    <button
                      type="button"
                      className="st-btn st-btn-g btn-full"
                      disabled={busy}
                      onClick={() => onCancelStart(order)}
                    >
                      <Ico as={Undo2} /> Cancel start — free the patient for other stations
                    </button>
                  )}
                </>
              ) : (
                <div className="dp-hint">
                  {order.sampleStatus === "uploaded" && <Ico as={CircleCheck} />}{" "}
                  {order.sampleStatus === "uploaded"
                    ? "Report uploaded and the Chief Endocrinologist has been notified. This patient reads “Results ready” on every dashboard."
                    : "Upload the report above to notify the Chief Endocrinologist instantly."}
                </div>
              )}
            </div>

            {/* Typing the values in is the other way to finish an order, and the
                better one where the lab runs the test itself: a number can be
                trended and flagged, a scan of a number cannot. Either finishes
                the order; a case may carry both.
                docs/gini-flow/32-LAB-TYPED-RESULTS-PLAN.md */}
            {canEnterResults && (
              <div className="dp-sec">
                <div className="dp-sec-title">Enter results</div>
                <LabResultsForm
                  // Keyed on the order: the detail pane is reused when the
                  // technician clicks straight from one patient's card to the
                  // next, and without this the form keeps the first patient's
                  // typed values and would save them onto the second's record.
                  key={order.orderId}
                  orderId={order.orderId}
                  focusTest={focusTest}
                  dock={dock}
                  patient={order}
                  progress={order.resultProgress}
                  finishing={finishing}
                  onFinish={(done) => onFinish({ orderId: order.orderId }, done)}
                  onUnsaved={unsaved.onUnsaved}
                  onSaved={(r) => onResultsSaved?.(order, r)}
                  onApproved={(r) => onResultsApproved?.(order, r)}
                  onToast={onToast}
                  onFailed={(e) => onResultsFailed?.(e)}
                />
              </div>
            )}

            {unsaved.leaveDialog}
          </div>
        </div>
        <div className="lr-dock" ref={setDock} />
      </div>
    </div>
  );
}

function HealthrayCasePane({
  canSeeReadings,
  row,
  focusTest,
  onClose,
  onAction,
  onUploadCase,
  onFinish,
  finishing,
  onViewReport,
  onResultsSaved,
  onResultsApproved,
  onResultsFailed,
  canFileReport,
  onCancelCase,
  onCancelCaseTest,
  canCancelTest,
  canCancelAny,
  onHomeCollect,
  onBill,
  onPrintLabels,
  onReports,
  onSwitchLab,
  onToast,
  busy,
  room,
  date,
}) {
  // Once "done" is on the record the report is settled: view only.
  const caseIsDone = (c) => (c.actions || []).some((a) => a.action === "report_uploaded");

  // Results — typed values or an attached report — are the analyzer bench's
  // work. The collection room has not run anything, so offering it a form for
  // numbers that do not exist yet is the screen inviting a fiction; it is also
  // the wrong person, which is the whole reason for two rooms.
  // (35-LAB-TWO-ROOM-SPLIT-PLAN.md §5.2.)
  const atTheBench = room !== "collection";
  const paneRef = useRef(null);
  const [undoing, setUndoing] = useState(null);
  const [dock, setDock] = useState(null);
  const dockOne = row?.caseList.filter((c) => c.canEnterValues).length === 1;
  const unsaved = useUnsavedResults(onClose, row);
  useDismiss(!!row, unsaved.requestClose, paneRef, { holdFocus: true });
  if (!row) return null;

  const pill = stationPill(row);
  return (
    <div className="detail-overlay">
      <div
        className="detail-pane results-pane lab-pane"
        ref={paneRef}
        role="dialog"
        aria-label="Hospital lab cases"
      >
        <div className="dp-head">
          <div className="dp-title-row">
            <button type="button" className="st-btn st-btn-g" onClick={unsaved.requestClose}>
              <Ico as={ArrowLeft} /> Back
            </button>
            <PatientIdentity
              name={row.name}
              age={row.age}
              sex={row.sex}
              fileNo={row.fileNo}
              phone={row.phone}
            />
            {canSeeReadings && row.patientId && <PastReadings key={row.patientId} patient={row} />}
            <span className={`sp ${pill.cls}`}>{pill.text}</span>
          </div>
          <div className="dp-meta">
            <LabNumber numbers={row.caseList.map((c) => c.labNo)} /> {row.cases}{" "}
            {row.cases === 1 ? "case" : "cases"} today <HomeCollectionTag row={row} />
            {pill.sub && <span className="dp-pill-sub"> · {pill.sub}</span>}
          </div>
        </div>

        <div className="dp-scroll">
          <div className="dp-inner">
            <div className="dp-sec">
              <div className="dp-sec-title">
                Cases at the hospital lab — {row.outstanding} of {row.cases} still out
              </div>
              {row.caseList.map((c) => (
                <div className="hr-case-block" key={c.caseNo}>
                  <div className="hr-case-top">
                    <LabNumber numbers={[c.labNo || c.caseNo]} />
                    {/* The STAGE, not the old `state` field. `state` is derived
                        from results_synced alone, so it called an uncollected
                        sample "Awaiting results" — true of the results and
                        nonsense about the case, which has not reached the lab. */}
                    <span className={`sp ${c.stage.pill}`}>{c.stage.label}</span>
                  </div>
                  {/* The reference design's own upload section (gini-stations.html
                      `lp-upload`): a drop zone reading "Tap to upload lab report
                      PDF", not a button. Its ⚡ note is deliberately NOT copied —
                      it promises the upload flips the patient to "Results ready"
                      on the MO board, which is true of a Gini order and false
                      here, where nothing we store changes the case at HealthRay.

                      Gated on the case being able to HAVE a report, not on the
                      sample having been drawn. A printed report may be in
                      someone's hand before HealthRay stamps `reported_on`, so
                      requiring that would keep a real result off the chart — but
                      a tube the floor drew twenty minutes ago has nothing behind
                      it, and offering to upload one there is the screen inviting
                      a fiction. */}
                  {canFileReport && atTheBench && !c.hasReport && c.canHaveReport && (
                    <CaseSection id={`case-${c.caseNo}-upload`} title="Upload report">
                      <ReportDropZone busy={busy} onFile={(file) => onUploadCase(c.caseNo, file)} />
                      <div className="dp-hint">
                        Stored on the patient&apos;s chart, where the doctor and the patient app
                        read it. If nothing else is outstanding for them today it also turns the
                        patient <strong>&ldquo;Results ready&rdquo;</strong> on the MO and
                        consultant queues. It does not change the case at HealthRay.
                      </div>
                    </CaseSection>
                  )}
                  {/* Only says the file is missing once one could exist. Before
                      the sample is drawn there is nothing to have a report of,
                      and "No report file yet" reads as a problem rather than as
                      the obvious. */}
                  {(c.hasReport || (atTheBench && c.canHaveReport)) && (
                    <CaseSection id={`case-${c.caseNo}-report`} title="Report file">
                      {c.hasReport ? (
                        <LabReportFiles
                          target={caseLabTarget(c, row, date)}
                          locked={caseIsDone(c)}
                          busy={busy}
                          onView={onViewReport}
                          onToast={onToast}
                        />
                      ) : (
                        <div className="dp-hint">No report file yet</div>
                      )}
                    </CaseSection>
                  )}
                  {!(atTheBench && c.canEnterValues) && (
                    <ResultSummary progress={c.resultProgress} />
                  )}
                  <CaseSection id={`case-${c.caseNo}-tests`} title="Tests">
                    {c.tests.map((t) => (
                      <div className="test-row" key={t}>
                        <div className="tr-name">
                          {t}
                          {(c.outsourcedTests || []).includes(t) && <OutsourcedTag />}
                        </div>
                        <div className="tr-status">
                          <span className="badge b-ink">{c.stage.label}</span>
                        </div>
                        {canCancelTest &&
                          c.tests.length > 1 &&
                          row.patientId &&
                          (c.canCancel || canCancelAny) && (
                            <CancelTestControl
                              what={t}
                              busy={busy}
                              sampleTaken={c.cancelStage === CANCEL_STAGE.request}
                              patient={row.name}
                              anyStage={canCancelAny ? caseStageNow(c, true) : null}
                              onCancel={(body, done) => onCancelCaseTest(row, c, t, body, done)}
                            />
                          )}
                        {canCancelTest &&
                          !canCancelAny &&
                          c.tests.length > 1 &&
                          row.patientId &&
                          date &&
                          offersUrgentCancel(room, c.cancelHeld, c.cancelStage) && (
                            <UrgentCancelControl
                              stage={c.cancelStage}
                              held={c.cancelHeld}
                              target={{
                                caseNo: c.caseNo,
                                patientId: row.patientId,
                                date,
                                testName: t,
                              }}
                              what={t}
                              patient={{ name: row.name, fileNo: row.fileNo }}
                            />
                          )}
                      </div>
                    ))}
                    {(c.cancelledTests || []).map((x) => (
                      <div className="test-row lab-case-cancelled" key={`cancelled-${x.name}`}>
                        <div className="tr-name">
                          <s>{x.name}</s>
                        </div>
                        <div className="tr-status">
                          <span className="badge b-red">Cancelled</span>
                          <span className="dp-hint">
                            {[
                              testCancelReasonLabel(x.reason),
                              x.note,
                              x.by,
                              x.at ? clock(x.at) : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                      </div>
                    ))}
                    {c.tests.length === 0 && <div className="dp-hint">No tests listed.</div>}
                    {canCancelTest && (c.canCancel || canCancelAny) && row.patientId && (
                      <CancelTestControl
                        what={`case ${c.caseNo}`}
                        full
                        busy={busy}
                        sampleTaken={c.cancelStage === CANCEL_STAGE.request}
                        patient={row.name}
                        detail={canCancelAny ? c.tests.join(", ") : null}
                        anyStage={canCancelAny ? caseStageNow(c, false) : null}
                        onCancel={(body, done) => onCancelCase(row, c, body, done)}
                      />
                    )}
                    {canCancelTest &&
                      !canCancelAny &&
                      row.patientId &&
                      date &&
                      offersUrgentCancel(room, c.cancelHeld, c.cancelStage) && (
                        <UrgentCancelControl
                          full
                          stage={c.cancelStage}
                          held={c.cancelHeld}
                          target={{ caseNo: c.caseNo, patientId: row.patientId, date }}
                          what={c.tests.join(", ") || `case ${c.caseNo}`}
                          patient={{ name: row.name, fileNo: row.fileNo }}
                        />
                      )}
                    {c.referredBy && (
                      <div className="dp-hint">
                        Ref by <strong>{c.referredBy}</strong>
                      </div>
                    )}
                  </CaseSection>
                  <CaseSection id={`case-${c.caseNo}-progress`} title="Progress">
                    {/* The one thing the stage cannot say: some panels are already
                      back while the lab works through the rest. */}
                    {c.synced && !c.reported && (
                      <div className="dp-hint">
                        Partial — some panels are already back, the lab is still entering the rest.
                      </div>
                    )}
                    {/* One row per rung, built from the ladder — HealthRay's clock
                      where it has one, the floor's own record where it does not.
                      Hardcoding HealthRay's four left the two handoff steps off
                      the timeline entirely: a sample the collection room had
                      sent showed the time on a hint underneath while the strip
                      above it still read "—" against every lab step.

                      A rung the case is demonstrably past with no time on it
                      shows ✓ rather than "—": the fact and the time are separate
                      claims, and only one of them is missing. */}
                    <div className="hr-times">
                      {LAB_RUNGS.map((r) => {
                        const press = (c.actions || []).find((a) => a.action === r.action);
                        const at =
                          (press && (press.collectedAt || press.at)) ||
                          (r.key === "pending" && c.registeredAt) ||
                          (stageIndexOf(c.stage.key) > stageIndexOf(r.key) ? "done" : null);
                        return (
                          <div className={`hr-time${at ? "" : " is-pending"}`} key={r.key}>
                            <span>
                              {press?.site === "home" && <Ico as={House} size={12} />}
                              {press?.site === "ghm" && <Ico as={Building2} size={12} />}{" "}
                              {press?.site === "home"
                                ? "Collected at home"
                                : press?.site === "ghm"
                                  ? "Collected at GHM"
                                  : r.timelineLabel}
                            </span>
                            <strong>
                              {at === "done" ? (
                                <>
                                  <Ico as={Check} />
                                  <span className="lab-sr">Done</span>
                                </>
                              ) : at ? (
                                clock(at)
                              ) : (
                                "—"
                              )}
                            </strong>
                            {press ? <em className="hr-time__by">{press.by}</em> : null}
                          </div>
                        );
                      })}
                    </div>
                    {(c.actions || [])
                      .filter((x) => !LAB_RUNGS.some((r) => r.action === x.action))
                      .map((x) => (
                        <div className="dp-hint" key={x.action}>
                          {ACTION_LABEL[x.action] || x.action} by <strong>{x.by}</strong> at{" "}
                          {clock(x.at)}
                        </div>
                      ))}
                    {(c.actions || []).length ? (
                      <div className="dp-hint">
                        Names and times are the lab&apos;s own button presses — recorded here, not
                        sent to HealthRay.
                      </div>
                    ) : null}
                  </CaseSection>
                  {/* 06-PHASE-2-PLAN §0.4: the lab screen confirms and attributes.
                      Nothing here reaches HealthRay, and the buttons say so rather
                      than implying they moved the sample. */}
                  <CaseSection id={`case-${c.caseNo}-labels`} title="Sample labels">
                    <button
                      type="button"
                      className="st-btn st-btn-g"
                      onClick={() => onPrintLabels(c.caseNo)}
                    >
                      <Ico as={Printer} /> Print labels
                    </button>
                  </CaseSection>
                  <CaseSection id={`case-${c.caseNo}-lab`} title="Lab and reports">
                    <div className="hr-acts">
                      <LabFileActions
                        target={caseLabTarget(c, row, date)}
                        count={(c.reportCount || 0) + (c.savedCopyCount || 0)}
                        canAttach={c.collected && !!row.patientId}
                        onReports={onReports}
                        onSwitch={onSwitchLab}
                      />
                      {canFileReport &&
                      c.hasValues &&
                      c.stage.key === "reported" &&
                      !hasReportFiles(c) ? (
                        <SendReportWhatsApp targets={[caseLabTarget(c, row, date)]} patient={row} />
                      ) : null}
                    </div>
                  </CaseSection>
                  {(() => {
                    // What has been recorded, plus the ONE step that comes next —
                    // the same shape the Gini queue's cards have. Offering every
                    // step at once let a mis-tap record results on a tube nobody
                    // had drawn; the service refuses that now, and the screen
                    // should not ask for it either.
                    const done = CASE_ACTIONS.filter((a) =>
                      (c.actions || []).some((x) => x.action === a.action),
                    );
                    const next = c.nextAction
                      ? CASE_ACTIONS.find((a) => a.action === c.nextAction.action)
                      : null;
                    if (!done.length && !next) return null;
                    // Only the step that still needs the PATIENT can be blocked by
                    // where they are standing. Processing and results happen at the
                    // bench — telling a technician the sample "can no longer be
                    // taken" while they are running it is the screen contradicting
                    // itself, and it stranded every case of a patient who left.
                    const blocked = !!next?.needsPatient && !row.collectable;
                    const hint = !next
                      ? null
                      : !blocked
                        ? next.hint
                        : "This patient has left the floor — the sample can no longer be taken.";
                    return (
                      <CaseSection id={`case-${c.caseNo}-status`} title="Update status">
                        {hint && <div className="dp-hint">{hint}</div>}
                        <div className="hr-acts">
                          {done.map((a) => (
                            <button
                              key={a.action}
                              type="button"
                              className="st-btn is-done"
                              disabled={busy || !next}
                              onClick={() =>
                                setUndoing({
                                  caseNo: c.caseNo,
                                  action: a.action,
                                  labels: done.slice(done.indexOf(a)).map((step) => step.doneLabel),
                                })
                              }
                            >
                              <Ico as={Check} /> {a.doneLabel}
                            </button>
                          ))}
                          {next &&
                            (row.homeCollectable &&
                            onHomeCollect &&
                            next.action === "drawing_started" &&
                            !c.cancelHeld ? (
                              <HomeCollectButton
                                busy={busy}
                                onClick={() => onHomeCollect(row, c)}
                              />
                            ) : (
                              <button
                                type="button"
                                className="st-btn st-btn-tl"
                                disabled={busy || blocked}
                                onClick={() => onAction(c.caseNo, next.action, false)}
                              >
                                <Ico as={actionIcon(next.action)} />{" "}
                                {plainLabel(c.nextAction.label)}
                              </button>
                            ))}
                          {SENDS_FROM_THE_BENCH.includes(next?.action) &&
                            !c.collected &&
                            !row.labOnly && (
                              <BreakButton
                                busy={busy || blocked}
                                onClick={() => onAction(c.caseNo, next.action, false, true)}
                              />
                            )}
                        </div>
                      </CaseSection>
                    );
                  })()}
                  {/* Typed values, for a hospital case as much as a Gini order
                      (32-LAB-TYPED-RESULTS-PLAN.md). That plan built the form
                      against `giniflow_lab_orders` only — six rows in the table's
                      whole history — so at this hospital, where every lab is
                      raised on HealthRay, the lab could never type a value.
                      Gated on the sample being in the lab's hands, the same rule
                      the Gini form uses, and available afterwards so a number can
                      be corrected or added late. */}
                  {atTheBench && c.canEnterValues && (
                    <CaseSection id={`case-${c.caseNo}-results`} title="Enter results">
                      <LabResultsForm
                        // Keyed on the case: the pane is reused when the
                        // technician clicks from one patient to the next, and
                        // without this the form would carry the first patient's
                        // typed values onto the second's record.
                        key={c.caseNo}
                        caseNo={c.caseNo}
                        focusTest={focusTest}
                        dock={dockOne ? dock : null}
                        patient={row}
                        progress={c.resultProgress}
                        finishing={finishing}
                        onFinish={
                          canFileReport ? (done) => onFinish({ caseNo: c.caseNo }, done) : null
                        }
                        onUnsaved={unsaved.onUnsaved}
                        onSaved={(r) => onResultsSaved?.(row, r)}
                        onApproved={(r) => onResultsApproved?.(row, r)}
                        onToast={onToast}
                        onFailed={(e) => onResultsFailed?.(e)}
                      />
                    </CaseSection>
                  )}
                </div>
              ))}
            </div>

            {row.visitId && <LabSiteControl visitId={row.visitId} />}
            {row.visitId && row.homeCollection && onBill ? (
              <button
                type="button"
                className="st-btn st-btn-g"
                onClick={() => onBill(row.visitId, date)}
              >
                <Ico as={Receipt} /> Create bill
              </button>
            ) : null}
            {row.homePaymentPending ? (
              <ReleaseRequestPanel
                visitId={row.visitId}
                patient={{ name: row.name, file_no: row.fileNo }}
                request={row.releaseRequest}
                onToast={onToast}
              />
            ) : null}
            <div className="dp-sec">
              <div className="dp-sec-title">Where this patient is</div>
              <div className="dp-hint">
                {row.labOnly && row.finished
                  ? "Booked for the test only. The visit is closed in Scribe, so the sample can no longer be taken here."
                  : row.labOnly
                    ? "Booked for the test only — no consultation today, so nobody downstream is waiting on this result. They are checked in, so the lab can call them over."
                    : row.station
                      ? row.finished
                        ? `The visit is over — ${row.station.toLowerCase()}. Any result still running will land on the chart after they have gone home.`
                        : row.awaitingResults && row.stage.key === "pending"
                          ? `Nothing has been drawn yet, so there is no report to wait for. They are at ${row.statusLabel || row.station} and still on the floor — collect now, before they leave.`
                          : row.awaitingResults
                            ? `Waiting for today's lab reports. On the board they sit at ${row.statusLabel || row.station}, and the result is what releases them.`
                            : row.waiting
                              ? `${row.statusLabel || row.station} — queued in the ${row.station} column, nobody has them in a room. Free to call.`
                              : `${row.statusLabel || row.station} — somebody has them in a room right now. Collect once they are free.`
                      : row.lastSeenOn
                        ? `No OPD appointment today — consulted on ${shortDate(row.lastSeenOn)} and back for the sample only.`
                        : "No OPD visit on record — the sample was taken outside the OPD floor."}
              </div>
              {row.awaitingResults && row.stage.key !== "pending" && (
                <div className="dp-hint">
                  Uploading the report sets them <strong>&ldquo;Results ready&rdquo;</strong> on the
                  MO and consultant queues, which is what releases them. Until then they wait,
                  whatever column the board files them under.
                </div>
              )}
              <LabStepTrack steps={row.steps} full />
            </div>
            <ConfirmModal
              open={!!undoing}
              title={`Undo “${undoing?.labels[0]}” for ${row.name}?`}
              message={
                <>
                  <strong>{row.name}</strong>
                  {row.fileNo ? ` (${row.fileNo})` : ""} — case {undoing?.caseNo}
                  <br />
                  <br />
                  {undoing?.labels.length > 1
                    ? "These steps are cleared and have to be marked again: "
                    : "This step is cleared and has to be marked again: "}
                  <strong>{undoing?.labels.join(", ")}</strong>.
                </>
              }
              confirmLabel={undoing?.labels.length > 1 ? "Undo these steps" : "Undo step"}
              cancelLabel="Keep"
              busy={busy}
              onCancel={() => setUndoing(null)}
              onConfirm={() => {
                onAction(undoing.caseNo, undoing.action, true);
                setUndoing(null);
              }}
            />
            {unsaved.leaveDialog}
          </div>
        </div>
        <div className="lr-dock" ref={setDock} />
      </div>
    </div>
  );
}

const ENTRY_LIMITS = { min: 340, max: 960, initial: 590 };
const ENTRY_WIDTH = {
  collection: { ...ENTRY_LIMITS, key: "giniflow.labCollection.entryWidth" },
  processing: { ...ENTRY_LIMITS, key: "giniflow.labProcessing.entryWidth" },
};

export default function LabRoom({ room = null }) {
  const entryLimits = ENTRY_WIDTH[room] || ENTRY_WIDTH.collection;
  const [entryWidth, setEntryWidth] = useListWidth(entryLimits);
  const [toast, setToast] = useState("");
  const [labelsFor, setLabelsFor] = useState(null);
  const printBlob = usePrintBlob();
  const [params, setParams] = useSearchParams();
  const asked = params.get("view");
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const canHomePlan = hasCapability(role, CAP.GINIFLOW_STATION_LAB_COLLECT);
  const canBill = hasCapability(role, CAP.BILLING_DESK);
  const canCollectPharmacy =
    room !== LAB_ROOMS.PROCESSING && hasCapability(role, CAP.PHARMACY_COLLECT);
  const canLabRequests = hasCapability(role, CAP.APP_DATE_LAB_DECIDE);
  const canReviewAnalyzers =
    room !== LAB_ROOMS.COLLECTION && hasCapability(role, CAP.LAB_ANALYZER_REVIEW);
  const canSearchHistory =
    room !== LAB_ROOMS.COLLECTION && hasCapability(role, CAP.GINIFLOW_STATION_LAB_PROCESS);
  const homeBill = useHomeBill();
  const estimate = useLabEstimate();
  const billing = canBill && Boolean(homeBill.visitId || homeBill.billId);
  const views = [
    "cancelled",
    "outside",
    "releases",
    ...(canReviewAnalyzers ? ["analyzer"] : []),
    ...(canHomePlan ? ["home"] : []),
    ...(canBill ? ["calculator"] : []),
    ...(canCollectPharmacy ? ["pharmacy"] : []),
    ...(canLabRequests ? ["requests"] : []),
  ];
  const view = views.includes(asked) ? asked : "queue";
  const onQueue = view === "queue";
  const setView = (next) =>
    setParams(
      (current) => {
        const kept = new URLSearchParams(current);
        if (next === "queue") kept.delete("view");
        else kept.set("view", next);
        return kept;
      },
      { replace: true },
    );
  const outsideCount = useOutsidePendingCount();
  const canSeeReleases = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAP.LAB_REPORT_RELEASE_REQUEST,
  );
  const canDecideReleases = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAP.LAB_REPORT_RELEASE_DECIDE,
  );
  const releaseWaiting = useReleaseRequests({ limit: 1, enabled: canSeeReleases });
  const canIgnoreAnalyzerCodes = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAP.LAB_ANALYZER_CONFIG,
  );
  const analyzerReview = useAnalyzerReview({ enabled: canReviewAnalyzers });
  const analyzerCounts = analyzerReview.data?.counts;
  const analyzerMessages = useAnalyzerMessages({ enabled: canReviewAnalyzers }).data;
  const analyzerWaiting = analyzerCounts
    ? analyzerCounts.pending + analyzerCounts.unmatched + (analyzerMessages?.length ?? 0)
    : null;
  const cancelled = useCancelledTests("lab");
  const cancelledCount = cancelled.data?.filter((row) => !row.restoredAt).length;
  const [confirmUpload, setConfirmUpload] = useState(null);
  const [hiddenStatus, setHiddenStatus] = useState({});
  const [openStages, setOpenStages] = useState({});
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  const toastTimer = useRef(null);
  // Must stay above useLabQueue: `filter` is a const, so it is in the temporal
  // dead zone until this line and the query below reads it on the first render.
  const [filter, setFilter] = useState("all");
  const { date, setDate, today } = useStationDate();
  const { data, isLoading, isError, error, isPlaceholderData, refetch } = useLabQueue(
    date,
    debounced,
    filter,
    room,
  );

  // The server has the last word on which room this is. A role that holds only
  // one bench is pinned to it whatever the page asked for (the route's own
  // capability check, and `attachLabRoom` behind it), so a collection
  // technician opening the combined screen must not be shown five analyzer
  // counters reading zero. `?? room` covers the first render, before any
  // response has arrived.
  const inRoom = data?.room ?? room;
  const GROUPS = groupsFor(inRoom);
  const LAB_FILTERS = filtersFor(inRoom);
  // The rungs this room OWNS, and the ones it can only watch. The analyzer room
  // watches two — collected and sent — because a tube carried over without
  // anybody tapping "sent" is still on its bench, and both belong in one inbox.
  // The collection room watches none, so its own first rung opens the page.
  const owned = GROUPS.filter((g) => !inRoom || g.room === inRoom);
  const watched = GROUPS.filter((g) => inRoom && g.room !== inRoom);
  const ENTRY_GROUPS = watched.length ? watched : owned.slice(0, 1);
  const LAST_GROUP = owned[owned.length - 1];
  const FIRST_GROUP = ENTRY_GROUPS[0];
  const MID_GROUPS = owned.filter((g) => g !== LAST_GROUP && !ENTRY_GROUPS.includes(g));
  const isEntryFilter = (f) => ENTRY_GROUPS.some((g) => g.filterKey === f);
  // What the two ends of the page are. The collection room opens on patients
  // waiting to be called and closes on the samples it has sent; the analyzer
  // room opens on its inbox — tubes sent and not yet received — and closes on
  // the reports it has filed. Both are "the first rung and the last rung", so
  // the page asks the ladder rather than naming stages of its own.
  const rooming = ROOM_COPY[inRoom] || ROOM_COPY.all;
  const live = useGiniflowLive({ date: data?.date });
  const advance = useAdvanceSample();
  const cancelStart = useCancelLabStart();
  const cancelLabTest = useCancelLabTest();
  const cancelLabCase = useCancelLabCase();
  const canCancelTest = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAP.GINIFLOW_TEST_CANCEL,
  );
  const canCancelAny = hasCapability(role, CAP.GINIFLOW_TEST_CANCEL_ANY);
  const canRemoveOutside = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAP.GINIFLOW_OUTSIDE_REMOVE,
  );
  const canSwitchLab = hasCapability(role, CAP.GINIFLOW_LAB_ROUTE_SWITCH);
  const [filesFor, setFilesFor] = useState(null);
  const [switchFor, setSwitchFor] = useState(null);
  const canSplit = inRoom !== LAB_ROOMS.PROCESSING;
  const [splitFor, setSplitFor] = useState(null);
  const upload = useUploadReport();
  const finishWithoutRest = useFinishWithoutRest();
  const [confirmDue, setConfirmDue] = useState(null);
  const [openOrderId, setOpenOrderId] = useState(null);
  const [openCaseId, setOpenCaseId] = useState(null);
  const [focusTest, setFocusTest] = useState(null);
  const [homeTarget, setHomeTarget] = useState(null);
  const [homeError, setHomeError] = useState(null);
  const [homeOnly, setHomeOnly] = useState(false);
  const [viewingDoc, setViewingDoc] = useState(null);

  const healthray = data?.healthray || [];
  const caseCount = healthray.reduce((n, r) => n + r.cases, 0);

  // Both sources, one strip. The Gini queue's buckets and the hospital lab's
  // stages are the same five steps; counting only the first is what made every
  // number read 0 on a day the lab ran 46 cases.
  const stage = data?.stageCounts || {};
  // Whole-day Gini bucket totals from the server. The arrays hold only the
  // filtered group now, so their lengths cannot feed the stats strip.
  const bucket = data?.bucketCounts || {};
  const counts = Object.fromEntries(
    GROUPS.map((g) => [g.key, (bucket[g.key] ?? 0) + (stage[g.stageKey] ?? 0)]),
  );
  const term = debounced.trim();
  // Which section the page is narrowed to. "all" is the full page as before.

  // Where the patient is standing only gates the one step that needs them in
  // front of you. A tube already sent to the lab is worked at the bench, so the
  // analyzer room's inbox never holds anybody back for being in a room.
  const gatedOnThePatient = ENTRY_GROUPS.some((g) => g.stageKey === "pending");
  // Two lists this room has no rung for: the patients registered for samples
  // that neither system knows about, and the samples this bench has already
  // handed on. Both are the collection room's, and both are read-only.
  const awaiting = data?.awaiting || [];
  const doneHere = data?.doneHere || [];
  const uncollected = data?.uncollected || [];
  // The three-way split of a finished patient — still on the floor, lab-only,
  // gone home — is a statement about who downstream is waiting on the report.
  // The collection room's last column is samples it has SENT, where nothing has
  // been reported yet and that question has no answer, so it lists them plainly.
  const doneSplit = LAST_GROUP.stageKey === "reported" ? DONE_SPLIT : [SENT_LIST];
  const hrFirst = healthray.filter((r) => ENTRY_GROUPS.some((g) => g.stageKey === r.stage.key));
  const toCall = [
    ...ENTRY_GROUPS.flatMap((g) =>
      (data?.[g.key] || []).map((row) => ({ source: "giniflow", row })),
    ),
    ...hrFirst
      .filter((r) => !gatedOnThePatient || r.collectable)
      .map((row) => ({ source: "healthray", row })),
  ].sort(byTimeAsc);
  const toCallNow = toCall.filter((r) => !leftUncollected(r));
  const leftPaid = toCall.filter(leftUncollected);
  const unreachable = gatedOnThePatient
    ? hrFirst
        .filter((r) => !r.collectable)
        .map((row) => ({ source: "healthray", row }))
        .sort(byTimeAsc)
    : [];

  const doneRows = [
    ...(data?.[LAST_GROUP.key] || []).map((row) => ({
      source: "giniflow",
      row,
      onFloor: !!row.station && !row.finished,
    })),
    ...healthray
      .filter((r) => r.stage.key === LAST_GROUP.stageKey)
      .map((row) => ({ source: "healthray", row, onFloor: !!row.station && !row.finished })),
  ].sort(byTimeAsc);
  const doneTotal = doneRows.length;

  const stageVisible = (k) =>
    (data?.[k] || []).length + healthray.filter((r) => r.stage.key === GROUP_TO_STAGE[k]).length;
  // Straight from the server, which counts the whole day (already narrowed by
  // the search, because that is server-side too). The local values are the
  // fallback for a response that predates this field — under a filter they
  // hold one group and would read 0 everywhere else.
  const serverCounts = data?.counts;
  const filterCounts = serverCounts || {
    ...Object.fromEntries(GROUPS.map((g) => [g.filterKey, stageVisible(g.key)])),
    [LAST_GROUP.filterKey]: doneRows.length,
  };
  const visibleTotal = Object.values(filterCounts).reduce((a, b) => a + b, 0);

  const showToast = (msg, ms = TOAST_MS) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), ms);
  };

  const askIfDue = (progress, ask, run) => {
    const due = resultsStillDue(progress);
    if (due) setConfirmDue({ ...ask, due, run });
    else run();
  };

  const onFinish = (target, done) =>
    finishWithoutRest.mutate(target, {
      onSuccess: (r) => {
        done();
        showToast(
          r.missing.length
            ? `Completed without ${r.missing.join(", ")} — the MO and doctor now see it`
            : "Order completed — the MO and doctor now see it",
        );
      },
      onError: (e) => {
        done();
        showToast(e?.response?.data?.error || "Could not complete — nothing was changed");
      },
    });

  const advanceNow = (order, to, thenBreak = false) =>
    advance.mutate(
      { orderId: order.orderId, to, thenBreak },
      {
        onSuccess: (r) => {
          if (to === "drawing" && !r.unchanged) {
            setLabelsFor({ kind: "order", orderId: order.orderId });
          }
          showToast(
            r.unchanged
              ? `${order.name} was already past that step`
              : r.onBreak
                ? `${order.name} — sample sent, on break. Their wait starts when they are back at vitals`
                : to === "uploaded"
                  ? `${order.name}'s report uploaded — MO and doctor now see "Results ready"`
                  : `${order.name} — ${to.replace(/_/g, " ")}`,
          );
        },
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not update — nothing was changed"),
      },
    );

  const onAdvance = (order, to, thenBreak = false) =>
    to === "results_ready"
      ? askIfDue(order.resultProgress, { kind: "advance", name: order.name }, () =>
          advanceNow(order, to, thenBreak),
        )
      : advanceNow(order, to, thenBreak);

  const cancelFrom = inRoom === LAB_ROOMS.PROCESSING ? { room: inRoom } : {};

  const cancelFailed = (e) =>
    showToast(e?.response?.data?.error || "Could not cancel — nothing was changed");

  const onCancelTest = (order, test, body, done) =>
    cancelLabTest.mutate(
      { orderId: order.orderId, testId: test.id, ...body, ...cancelFrom },
      {
        onSuccess: (r) => {
          done();
          if (r.wholeOrder) closePane();
          showToast(
            cancelledText(`${test.name} cancelled for ${order.name}`, r),
            cancelledToastMs(r),
          );
        },
        onError: cancelFailed,
      },
    );

  const onCancelAll = (order, body, done) =>
    cancelLabTest.mutate(
      { orderId: order.orderId, ...body, ...cancelFrom },
      {
        onSuccess: (r) => {
          done();
          closePane();
          showToast(
            cancelledText(`All ${order.tests.length} tests cancelled for ${order.name}`, r),
            cancelledToastMs(r),
          );
        },
        onError: cancelFailed,
      },
    );

  const onCancelCase = (row, c, body, done) =>
    cancelLabCase.mutate(
      { ...body, ...cancelFrom, caseNos: [c.caseNo], patientId: row.patientId, date: data?.date },
      {
        onSuccess: (r) => {
          done();
          if ((row.caseList || []).length <= 1) closeCasePane();
          showToast(
            cancelledText(`Case ${c.caseNo} cancelled for ${row.name}`, r),
            cancelledToastMs(r),
          );
        },
        onError: cancelFailed,
      },
    );

  const onCancelCaseTest = (row, c, testName, body, done) =>
    cancelLabCase.mutate(
      {
        ...body,
        ...cancelFrom,
        caseNos: [c.caseNo],
        patientId: row.patientId,
        date: data?.date,
        testName,
      },
      {
        onSuccess: (r) => {
          done();
          showToast(
            cancelledText(
              r.wholeCase
                ? `Case ${c.caseNo} cancelled for ${row.name} — ${testName} was its last test`
                : `${testName} cancelled from case ${c.caseNo} for ${row.name} — also remove it from the case in HealthRay`,
              r,
            ),
            Math.max(TOAST_MS * 2, cancelledToastMs(r)),
          );
        },
        onError: cancelFailed,
      },
    );

  const onCancelStart = (order) =>
    cancelStart.mutate(
      { orderId: order.orderId },
      {
        onSuccess: (r) =>
          showToast(
            r.unchanged
              ? `${order.name}'s collection had already moved on`
              : `${order.name} — collection start cancelled, other stations can call them`,
          ),
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not update — nothing was changed"),
      },
    );

  const onResultsSaved = (order, r) =>
    showToast(
      `${countOf(r.saved, "value")} saved in the lab for ${order.name} — not shown to the doctor until approved`,
    );

  const onResultsApproved = (order, r) => {
    const outcome = r.reportError
      ? "values approved, but the report was not issued"
      : r.issued
        ? `approved, and the report is issued${r.fileSaved ? " and saved in the patient record" : ""}`
        : "approved — the doctor sees the values now";
    const waiting = r.waitingFor?.length ? `. Still waiting for ${r.waitingFor.join(", ")}` : "";
    showToast(`${order.name}: ${outcome}${waiting}`);
  };

  const onResultsFailed = (e) =>
    showToast(e?.response?.data?.error || "Could not save those results — nothing was written");

  const uploadNow = (order, file, confirmAdditional = false) => {
    const problem = reportFileProblem(file);
    if (problem) return showToast(`${problem} — nothing was uploaded`);
    return upload.mutate(
      { orderId: order.orderId, file, confirmAdditional, outside: order.outsourced },
      {
        onSuccess: () =>
          showToast(`${order.name}'s report uploaded — MO and doctor now see "Results ready"`),
        onError: (e) => {
          const d = e?.response?.data;
          if (d?.needsConfirmation === "additional_report") {
            return setConfirmUpload({
              kind: "order",
              order,
              file,
              at: d.existingUploadedAt || null,
            });
          }
          showToast(d?.error || "Upload failed — the report was not saved");
        },
      },
    );
  };

  const onUpload = (order, file) =>
    askIfDue(order.resultProgress, { kind: "upload", name: order.name, file }, () =>
      uploadNow(order, file),
    );

  // Resolved from the live queue, not held in state: the pane then follows the
  // order as it moves buckets instead of showing a stale copy of it.
  const allOrders = GROUPS.flatMap((g) => (data?.[g.key] || []).map((o) => ({ o, g })));
  const openPair = allOrders.find(({ o }) => o.orderId === openOrderId) || null;
  const openOrder = openPair?.o || null;
  const openGroup = openPair?.g || FIRST_GROUP;
  const closePane = useCallback(() => setOpenOrderId(null), []);
  const closeCasePane = useCallback(() => setOpenCaseId(null), []);
  const openCaseRow =
    openCaseId == null ? null : healthray.find((r) => caseRowKey(r) === openCaseId) || null;
  const settled = Boolean(data) && !isPlaceholderData;
  const orderGone = settled && openOrderId != null && !openOrder;
  const caseGone = settled && openCaseId != null && !openCaseRow;
  useEffect(() => {
    if (orderGone) setOpenOrderId(null);
    if (caseGone) setOpenCaseId(null);
  }, [orderGone, caseGone]);
  const caseAction = useMarkLabCaseAction();
  const sendCaseOutside = useMarkCaseSentOutside();
  const caseUpload = useUploadLabCaseReport();
  // Attaching a file to a HealthRay-run case overrides the sync that normally
  // fetches it, so it is not open to the whole floor. It was pinned to `admin`
  // when the only lab roles were collection-side; the analyzer bench is now its
  // own role, and filing the report is the last step of its own ladder — so the
  // gate is the bench capability, which is what the API enforces too.
  const canFileReport = hasCapability(
    useAuthStore((st) => st.currentDoctor?.role),
    CAP.GINIFLOW_STATION_LAB_PROCESS,
  );
  const uploadCaseNow = (caseNo, file, confirmAdditional = false) => {
    const problem = reportFileProblem(file);
    if (problem) return showToast(`${problem} — nothing was uploaded`);
    caseUpload.mutate(
      { caseNo, file, confirmAdditional },
      {
        // The toast reports which of the two things happened. Saying "Results
        // ready" when the guard declined would be the message contradicting the
        // board it claims to have changed.
        onSuccess: (res) =>
          showToast(
            res?.markedResultsReady
              ? `Report uploaded — MO and doctor now see "Results ready"`
              : `Report filed on the chart — other results still outstanding, so the queue is unchanged`,
          ),
        onError: (e) => {
          const d = e?.response?.data;
          if (d?.needsConfirmation === "additional_report") {
            return setConfirmUpload({
              kind: "case",
              caseNo,
              file,
              source: d.existingSource || null,
            });
          }
          showToast(d?.error || "Upload failed");
        },
      },
    );
  };
  const caseOf = (caseNo) => {
    for (const row of healthray) {
      const found = row.caseList.find((c) => c.caseNo === caseNo);
      if (found) return { progress: found.resultProgress, name: row.name };
    }
    return {};
  };

  const onUploadCase = (caseNo, file) => {
    const { progress, name } = caseOf(caseNo);
    askIfDue(progress, { kind: "upload", name, file }, () => uploadCaseNow(caseNo, file));
  };

  const homeOrders = allOrders.map(({ o }) => o).filter(offersHomeCollection);
  const homeRows = healthray.filter((r) => r.homeCollectable);
  const homeCounts = data?.homeCounts;
  const showHome = !!homeCounts && inRoom !== "processing";

  const openHomeForOrder = (order) => {
    setOpenOrderId(null);
    setHomeError(null);
    setHomeTarget({
      kind: "order",
      order,
      name: order.name,
      fileNo: order.fileNo,
      age: order.age,
      sex: order.sex,
      tests: orderTestNames(order),
      unpaid: !order.paid,
      amount: Math.max(0, order.amountTotal - order.amountPaid),
      others: homeOrders.filter(
        (o) => o.orderId !== order.orderId && o.patientId && o.patientId === order.patientId,
      ).length,
    });
  };

  const openHomeForCase = (row, c) => {
    setOpenCaseId(null);
    setHomeError(null);
    setHomeTarget({
      kind: "case",
      row,
      caseNo: c.caseNo,
      name: row.name,
      fileNo: row.fileNo,
      age: row.age,
      sex: row.sex,
      tests: c.tests,
      unpaid: false,
      amount: 0,
      others: (row.caseList || []).filter(
        (x) => x.caseNo !== c.caseNo && x.stage?.key === "pending" && !x.cancelHeld,
      ).length,
    });
  };

  const closeHome = useCallback(() => {
    setHomeTarget(null);
    setHomeError(null);
  }, []);

  const homeSaved = (target) => (r) => {
    const count = (r.orders?.length || 0) + (r.cases?.length || 0);
    closeHome();
    showToast(
      `${target.name} — ${count > 1 ? `${count} samples` : "sample"} collected at home${
        target.unpaid ? ". Payment pending — tell reception" : ""
      }`,
    );
  };

  const homeFailed = (e) =>
    setHomeError(e?.response?.data?.error || "Could not save — nothing was recorded. Try again.");

  const markHome = ({ collectedAt, alsoOthers }) => {
    const target = homeTarget;
    if (!target) return;
    const home = { site: "home", collectedAt, alsoOthers };
    if (target.kind === "order") {
      advance.mutate(
        { orderId: target.order.orderId, to: "sample_collected", ...home },
        { onSuccess: homeSaved(target), onError: homeFailed },
      );
    } else {
      caseAction.mutate(
        { caseNo: target.caseNo, action: "sample_taken", ...home },
        { onSuccess: homeSaved(target), onError: homeFailed },
      );
    }
  };

  const cameToGhm = () => {
    const target = homeTarget;
    if (!target) return;
    closeHome();
    if (target.kind === "order") onAdvance(target.order, "drawing");
    else markCase(target.caseNo, "drawing_started", false);
  };

  const markCase = (caseNo, action, undo, thenBreak = false) =>
    action === SENT_OUTSIDE
      ? sendCaseOutside.mutate(
          { caseNo, thenBreak },
          {
            onSuccess: (r) =>
              showToast(
                r.onBreak
                  ? `Case ${caseNo} sent to the outside lab — patient on break until they are back at vitals`
                  : `Case ${caseNo} marked sent to the outside lab`,
              ),
            onError: (e) => showToast(e?.response?.data?.error || "Could not mark the sample sent"),
          },
        )
      : caseAction.mutate(
          { caseNo, action, undo, thenBreak },
          {
            onSuccess: (r) => {
              if (action === "drawing_started" && !undo) setLabelsFor({ kind: "case", caseNo });
              showToast(
                undo
                  ? "Undone — nothing recorded"
                  : r.onBreak
                    ? `Case ${caseNo} sent to the lab — patient on break until they are back at vitals`
                    : `Recorded on case ${caseNo}`,
              );
            },
            onError: (e) => showToast(e?.response?.data?.error || "Could not record that"),
          },
        );

  const onCaseAction = (caseNo, action, undo, thenBreak = false) => {
    const run = () => markCase(caseNo, action, undo, thenBreak);
    if (undo || !["results_ready", "report_uploaded"].includes(action)) return run();
    const { progress, name } = caseOf(caseNo);
    return askIfDue(progress, { kind: "advance", name }, run);
  };

  const roomIcons = ROOM_ICONS[inRoom] || ROOM_ICONS.all;
  const waiting = isLoading || isPlaceholderData;
  const dayLoaded = Boolean(data) && (!isPlaceholderData || data.date === (date || today));
  const homeView = homeOnly && showHome;
  const filterLabel = LAB_FILTERS.find((f) => f.key === filter)?.label || "this group";
  const showsEntry = filter === "all" || isEntryFilter(filter);
  const showsLast = filter === "all" || filter === LAST_GROUP.filterKey;
  const resizable = showsEntry && showsLast;
  const nothingToShow =
    !(filter === "all" ? visibleTotal : filterCounts[filter]) &&
    !(showsEntry && (awaiting.length || uncollected.length)) &&
    !(showsLast && doneHere.length);
  const showSections = data && !waiting && !homeView && !nothingToShow;

  const pickFilter = (next) => {
    setHomeOnly(false);
    setFilter(next);
  };

  const showsStatus = (section) => !hiddenStatus[section];
  const statusToggle = (section, visible) =>
    visible ? (
      <TestStatusToggle
        shown={showsStatus(section)}
        onToggle={() => setHiddenStatus((v) => ({ ...v, [section]: !v[section] }))}
      />
    ) : null;

  const queueRow = ({ source, row }, group, readOnly = false, showStatus = true) =>
    source === "giniflow" ? (
      <LabCard
        key={`g-${row.orderId}`}
        order={row}
        group={group}
        onAdvance={onAdvance}
        onUpload={onUpload}
        onOpen={(order, test = null) => {
          setFocusTest(test);
          setOpenOrderId(order.orderId);
        }}
        onHomeCollect={openHomeForOrder}
        onSplit={canSplit ? setSplitFor : null}
        busy={advance.isPending || upload.isPending}
        canPrint={canFileReport}
        showStatus={showStatus}
      />
    ) : (
      <HealthrayCard
        key={`h-${caseRowKey(row)}`}
        row={row}
        onOpen={(_, test = null) => {
          setFocusTest(test);
          setOpenCaseId(caseRowKey(row));
        }}
        readOnly={readOnly}
        canPrint={canFileReport}
        showStatus={showStatus}
      />
    );

  const tabs = [
    { key: "queue", label: "Today's queue" },
    canHomePlan && { key: "home", label: "Home collection" },
    canBill && { key: "calculator", label: "Bill calculator" },
    canCollectPharmacy && { key: "pharmacy", label: "Pharmacy bills" },
    canLabRequests && { key: "requests", label: "Lab requests" },
    {
      key: "outside",
      label: "Outside reports pending",
      count: outsideCount.data?.pending,
      loading: outsideCount.isLoading,
    },
    { key: "cancelled", label: "Cancelled", count: cancelledCount, loading: cancelled.isLoading },
    canSeeReleases && {
      key: "releases",
      label: "Report release",
      count: releaseWaiting.data?.waiting,
      loading: releaseWaiting.isLoading,
    },
    canReviewAnalyzers && {
      key: "analyzer",
      label: "Analyzer results",
      count: analyzerWaiting,
      loading: analyzerReview.isLoading,
      critical: analyzerCounts?.critical,
    },
  ].filter(Boolean);

  return (
    <div className="gf lab-room">
      <StationNotice station="lab" />
      <StationBar
        icon={<Ico as={FlaskConical} size={16} />}
        title={rooming.title}
        sub={`${rooming.station} · ${longDay((onQueue && date) || today)}`}
        live={live}
        failed={onQueue && isError}
        tools={
          onQueue && (
            <>
              <SearchBox
                value={search}
                onChange={setSearch}
                label={
                  canSearchHistory
                    ? "Search lab patients on all dates"
                    : `Search lab patients ${onDay(date)}`
                }
                placeholder={
                  canSearchHistory ? "Name, file no, ref no, phone…" : "Name, lab no, phone…"
                }
                alwaysOpen
              />
              <StationDateFilter date={date} today={today} onDate={setDate} inline />
            </>
          )
        }
      />

      {onQueue && <StationPastDayBanner date={date} onToday={() => setDate("")} />}
      {billing ? (
        <HomePlanBill bill={homeBill} />
      ) : (
        <div className="scroll">
          <div className="inner">
            <LabViewTabs tabs={tabs} view={view} onView={setView} />
            {view === "requests" ? (
              <section className="lab-requests" aria-label="Lab requests from the app">
                <LabAppRequests
                  title="Lab tests patients booked in the app"
                  tip="The day the patient picked is shown with each request. Approving a home collection adds the patient to Home for that day."
                />
                <DateChangeRequests
                  only="lab"
                  title="Lab date changes asked in the app"
                  tip="Approving moves the home collection date or the doctor's “Lab tests at Gini” date."
                />
                <ServiceRequests team="lab" title="Scans and tests patients asked for in the app" />
              </section>
            ) : view === "home" ? (
              <HomePlanPanel
                today={today}
                initialDate={params.get("date")}
                canBill={canBill}
                onBill={homeBill.open}
                onToast={showToast}
              />
            ) : view === "calculator" && canBill ? (
              <LabBillCalculator estimate={estimate} />
            ) : view === "pharmacy" ? (
              <div className="bc-panel bc-panel--page hp-plan">
                <PharmacyBillsPanel />
              </div>
            ) : view === "outside" ? (
              <OutsidePendingPanel
                onToast={showToast}
                canSend={room !== "processing"}
                canRemove={canRemoveOutside}
                onReports={setFilesFor}
                onSwitchLab={canSwitchLab ? setSwitchFor : null}
              />
            ) : view === "analyzer" ? (
              <AnalyzerReviewPanel onToast={showToast} canIgnore={canIgnoreAnalyzerCodes} />
            ) : view === "releases" && canSeeReleases ? (
              <ReportReleasesPage live={false} canDecide={canDecideReleases} />
            ) : view === "cancelled" ? (
              <CancelledTestsPanel
                station="lab"
                canRestore={canCancelTest}
                onToast={showToast}
                inTab
              />
            ) : (
              <div className="lab-queue">
                <LabStageTiles
                  ready={dayLoaded}
                  loading={waiting}
                  rungs={visibleRungs(inRoom)}
                  counts={filterCounts}
                  cases={counts}
                  total={visibleTotal}
                  showTests={inRoom !== "collection"}
                  tests={data?.testCounts}
                  filter={filter}
                  onFilter={pickFilter}
                  home={showHome ? homeCounts : null}
                  homeOnly={homeOnly}
                  onHomeOnly={() => {
                    setHomeOnly(!homeOnly);
                    setFilter("all");
                  }}
                />

                {canSearchHistory && (
                  <LabHistorySearch key={term} term={term} onViewReport={setViewingDoc} />
                )}

                {waiting && (
                  <div className="lab-stage">
                    <LoadingRows page label="Loading the lab queue" rows={6} />
                  </div>
                )}

                {isError && !data && (
                  <LabEmpty
                    icon={TriangleAlert}
                    title="Unable to load the lab queue"
                    action={{ label: "Try again", onClick: () => refetch() }}
                  >
                    {errorText(error)}
                  </LabEmpty>
                )}

                {data && !waiting && homeView && (
                  <LabSection
                    icon={House}
                    tone="home"
                    title="Home collection — sample not collected yet"
                    count={homeOrders.length + homeRows.length}
                  >
                    {homeOrders.length || homeRows.length ? (
                      <ul className="pt-list">
                        {[
                          ...homeOrders.map((row) => ({ source: "giniflow", row })),
                          ...homeRows.map((row) => ({ source: "healthray", row })),
                        ].map((r) => queueRow(r, FIRST_GROUP))}
                      </ul>
                    ) : (
                      <LabEmpty
                        icon={House}
                        title="Every home-collection sample for today is marked."
                        action={{ label: "Show all", onClick: () => setHomeOnly(false) }}
                      />
                    )}
                  </LabSection>
                )}

                {showSections &&
                  MID_GROUPS.filter((g) => filter === "all" || filter === g.filterKey).map(
                    (group) => {
                      const orders = data[group.key] || [];
                      const cases = healthray.filter(
                        (r) => r.stage.key === GROUP_TO_STAGE[group.key],
                      );
                      const total = orders.length + cases.length;
                      const open = total > 0 && (openStages[group.key] ?? true);
                      return (
                        <LabSection
                          key={group.key}
                          icon={STAGE_ICONS[group.stageKey]}
                          tone={group.stageKey}
                          title={plainLabel(group.label)}
                          count={total}
                          detail={total ? `${orders.length} Gini · ${cases.length} hospital` : null}
                          open={open}
                          onToggle={
                            total
                              ? () => setOpenStages((v) => ({ ...v, [group.key]: !open }))
                              : null
                          }
                          action={statusToggle(group.key, open)}
                        >
                          <ul className="pt-list">
                            {[
                              ...cases.map((row) => ({ source: "healthray", row })),
                              ...orders.map((row) => ({ source: "giniflow", row })),
                            ]
                              .sort(byTimeAsc)
                              .map((r) =>
                                queueRow(
                                  r,
                                  group,
                                  r.source === "healthray" && cannotBeWorked(r.row),
                                  showsStatus(group.key),
                                ),
                              )}
                          </ul>
                        </LabSection>
                      );
                    },
                  )}

                {showSections && (showsEntry || showsLast) && (
                  <div
                    className={`ar-split${filter === "all" ? "" : " ar-split--one"}${resizable ? " lab-split" : ""}`}
                    style={resizable ? { "--lab-entry": `${entryWidth}px` } : undefined}
                  >
                    {showsEntry && (
                      <LabSection
                        className="ar-col"
                        icon={roomIcons.first}
                        tone="entry"
                        title={rooming.firstLabel}
                        count={toCall.length}
                        action={statusToggle(
                          "entry",
                          toCall.length + unreachable.length + uncollected.length > 0,
                        )}
                      >
                        {toCallNow.length ? (
                          <ul className="pt-list">
                            {toCallNow.map((r) =>
                              queueRow(r, FIRST_GROUP, false, showsStatus("entry")),
                            )}
                          </ul>
                        ) : (
                          <LabEmpty icon={roomIcons.first} title={rooming.firstEmpty} />
                        )}

                        {!!leftPaid.length && (
                          <LabGroup
                            icon={UserX}
                            title="Paid, patient left — sample not marked collected"
                            hint="If the sample was taken, tap Start collection, then Send to lab. If it was not taken, call the patient back."
                            count={leftPaid.length}
                          >
                            {leftPaid.map((r) =>
                              queueRow(r, FIRST_GROUP, false, showsStatus("entry")),
                            )}
                          </LabGroup>
                        )}

                        {!!uncollected.length && (
                          <LabGroup
                            icon={UserX}
                            title="Paid — sample not marked collected"
                            hint="These tests are paid, but the collection room has not recorded a sample. If you already have the tube, ask them to mark it collected and send it."
                            count={uncollected.length}
                          >
                            {uncollected.map((row) => (
                              <LabCard
                                key={row.orderId}
                                order={row}
                                group={UNCOLLECTED_GROUP}
                                showStatus={showsStatus("entry")}
                              />
                            ))}
                          </LabGroup>
                        )}

                        {UNREACHABLE_GROUPS.map((g) => {
                          const rows = unreachable.filter((r) => g.holds(r.row));
                          if (!rows.length) return null;
                          return (
                            <LabGroup
                              key={g.key}
                              icon={g.icon}
                              title={g.label}
                              hint={g.hint}
                              count={rows.length}
                            >
                              {rows.map((r) =>
                                queueRow(r, FIRST_GROUP, true, showsStatus("entry")),
                              )}
                            </LabGroup>
                          );
                        })}

                        {!!awaiting.length && (
                          <LabGroup
                            icon={RECORD_ICON}
                            title="Here for samples — no case registered"
                            hint="Here for lab tests only, but no test has reached the lab yet. They join the queue above once their tests are paid for on the bill, or registered in HealthRay."
                            count={awaiting.length}
                          >
                            {awaiting.map((row) => (
                              <AwaitingCard key={row.key} row={row} />
                            ))}
                          </LabGroup>
                        )}
                      </LabSection>
                    )}

                    {resizable && (
                      <ListResizer
                        width={entryWidth}
                        limits={entryLimits}
                        onChange={setEntryWidth}
                        label={`Resize the ${rooming.firstLabel} panel`}
                      />
                    )}

                    {showsLast && (
                      <LabSection
                        className="ar-col"
                        icon={roomIcons.last}
                        tone="reported"
                        title={rooming.lastLabel}
                        count={doneTotal}
                        action={statusToggle("last", doneRows.length > 0)}
                      >
                        {!doneTotal && !doneHere.length && (
                          <LabEmpty icon={roomIcons.last} title={rooming.lastEmpty} />
                        )}
                        {doneSplit.map((part) => {
                          const rows = doneRows.filter(part.holds);
                          if (!rows.length) return null;
                          return (
                            <LabGroup
                              key={part.key}
                              title={part.label}
                              hint={part.hint}
                              count={rows.length}
                            >
                              {rows.map((r) => queueRow(r, LAST_GROUP, false, showsStatus("last")))}
                            </LabGroup>
                          );
                        })}
                        {!!doneHere.length && (
                          <LabGroup
                            icon={CircleCheck}
                            title="Done here today — with the lab now"
                            hint="Collected and sent from this bench. The lab room has them — nothing here is waiting on you."
                            count={doneHere.length}
                          >
                            {doneHere.map((row) => (
                              <DoneHereCard key={row.key} row={row} />
                            ))}
                          </LabGroup>
                        )}
                      </LabSection>
                    )}
                  </div>
                )}

                {data && !waiting && !homeView && nothingToShow && (
                  <LabEmpty
                    icon={term ? SearchX : FlaskConical}
                    title={
                      term
                        ? `Nobody matches “${search.trim()}” ${filter === "all" ? onDay(date) : `in ${filterLabel}`}.`
                        : filter === "all"
                          ? `No lab work ${onDay(date)}`
                          : `Nobody in ${filterLabel}.`
                    }
                    action={
                      filter !== "all"
                        ? { label: "Show all", onClick: () => setFilter("all") }
                        : term
                          ? { label: "Clear search", onClick: () => setSearch("") }
                          : null
                    }
                  >
                    {!term && !date && filter === "all"
                      ? "A patient lands here the moment tests are ordered on the Chief Endocrinologist station, or the hospital lab registers a case of their own."
                      : null}
                  </LabEmpty>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {viewingDoc && <PdfViewerModal doc={viewingDoc} onClose={() => setViewingDoc(null)} />}

      <HealthrayCasePane
        canSeeReadings={canSearchHistory}
        room={inRoom}
        onViewReport={setViewingDoc}
        onResultsSaved={onResultsSaved}
        onResultsApproved={onResultsApproved}
        onResultsFailed={onResultsFailed}
        row={openCaseRow}
        focusTest={focusTest}
        onClose={closeCasePane}
        onAction={onCaseAction}
        onUploadCase={onUploadCase}
        onFinish={onFinish}
        finishing={finishWithoutRest.isPending}
        canFileReport={canFileReport}
        onCancelCase={onCancelCase}
        onCancelCaseTest={onCancelCaseTest}
        canCancelTest={canCancelTest}
        canCancelAny={canCancelAny}
        onHomeCollect={openHomeForCase}
        onBill={canBill ? homeBill.open : null}
        onPrintLabels={(caseNo) => setLabelsFor({ kind: "case", caseNo })}
        onReports={setFilesFor}
        onSwitchLab={canSwitchLab ? setSwitchFor : null}
        onToast={showToast}
        date={data?.date}
        busy={caseAction.isPending || caseUpload.isPending || cancelLabCase.isPending}
      />

      <LabDetailPane
        canSeeReadings={canSearchHistory}
        room={inRoom}
        onViewReport={setViewingDoc}
        order={openOrder}
        focusTest={focusTest}
        group={openGroup}
        busy={
          advance.isPending || upload.isPending || cancelStart.isPending || cancelLabTest.isPending
        }
        onClose={closePane}
        onAdvance={onAdvance}
        onCancelStart={onCancelStart}
        onUpload={onUpload}
        onFinish={onFinish}
        finishing={finishWithoutRest.isPending}
        onResultsSaved={onResultsSaved}
        onResultsApproved={onResultsApproved}
        onResultsFailed={onResultsFailed}
        onCancelTest={onCancelTest}
        onCancelAll={onCancelAll}
        canCancelTest={canCancelTest}
        canCancelAny={canCancelAny}
        onHomeCollect={openHomeForOrder}
        onBill={canBill ? homeBill.open : null}
        canManageReport={canFileReport}
        onPrintLabels={(order) => setLabelsFor({ kind: "order", orderId: order.orderId })}
        onReports={setFilesFor}
        onSwitchLab={canSwitchLab ? setSwitchFor : null}
        onSplit={canSplit ? setSplitFor : null}
        onToast={showToast}
      />

      {splitFor && (
        <SplitTestsDialog
          order={splitFor}
          room={inRoom}
          onClose={() => setSplitFor(null)}
          onDone={(message) => {
            closePane();
            showToast(message);
          }}
        />
      )}

      {filesFor && (
        <LabAttachmentsDialog
          target={filesFor}
          onClose={() => setFilesFor(null)}
          onToast={showToast}
        />
      )}

      {switchFor && (
        <LabRouteDialog target={switchFor} onClose={() => setSwitchFor(null)} onDone={showToast} />
      )}

      {labelsFor && (
        <PrintLabelsDialog
          target={labelsFor}
          printBlob={printBlob}
          onDone={(message) => {
            setLabelsFor(null);
            refetch();
            showToast(message);
          }}
          onClose={() => {
            setLabelsFor(null);
            refetch();
          }}
        />
      )}

      {homeTarget && (
        <HomeCollectDialog
          target={homeTarget}
          busy={advance.isPending || caseAction.isPending}
          error={homeError}
          onHome={markHome}
          onGhm={cameToGhm}
          onClose={closeHome}
        />
      )}

      <ConfirmModal
        open={!!confirmDue}
        title="Some results are still pending"
        message={
          confirmDue && (
            <>
              <strong>{confirmDue.name}</strong> — {confirmDue.due.done} of {confirmDue.due.total}{" "}
              results in.
              <br />
              <br />
              Not in yet: <strong>{dueText(confirmDue.due)}</strong>
              <br />
              <br />
              {confirmDue.kind === "upload"
                ? `Uploading ${confirmDue.file.name} marks everything complete and tells the MO. Go on only if this report has all the results.`
                : "Go on only if the rest are not coming, or they are in the report you will upload."}
            </>
          )
        }
        confirmLabel={
          confirmDue?.kind === "upload" ? "Upload — it has all results" : "Mark results done"
        }
        cancelLabel="Wait for the rest"
        onCancel={() => setConfirmDue(null)}
        onConfirm={() => {
          const { run } = confirmDue;
          setConfirmDue(null);
          run();
        }}
      />

      <ConfirmModal
        open={!!confirmUpload}
        variant="brand"
        title="A report is already here"
        message={
          confirmUpload && (
            <>
              {confirmUpload.kind === "order"
                ? `${confirmUpload.order.name} already has a report on this order${
                    confirmUpload.at ? `, uploaded at ${clock(confirmUpload.at)}` : ""
                  }.`
                : `Case ${confirmUpload.caseNo} already has a report from the ${confirmUpload.source || "hospital lab"}.`}{" "}
              Uploading <strong>{confirmUpload.file.name}</strong>{" "}
              {confirmUpload.kind === "order"
                ? "replaces the current report."
                : "adds it alongside — nothing is replaced or deleted."}
            </>
          )
        }
        confirmLabel={confirmUpload?.kind === "order" ? "Replace report" : "Add as another report"}
        onCancel={() => setConfirmUpload(null)}
        onConfirm={() => {
          const c = confirmUpload;
          setConfirmUpload(null);
          if (c.kind === "order") uploadNow(c.order, c.file, true);
          else uploadCaseNow(c.caseNo, c.file, true);
        }}
      />

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
