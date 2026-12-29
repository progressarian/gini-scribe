import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import OrderedServicesPanel from "../../components/billing/OrderedServicesPanel";
import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from "recharts";
import { STATUS_LABEL } from "../../../shared/giniflowStatus";
import { UNDRAWN_SAMPLE_STATUSES } from "../../../shared/labStages.js";
import { moActions } from "../../lib/moActions.js";
import { isBeforeConsult, testsOpenNote, vitalsOpenNote } from "../../lib/patientAway.js";
import MedicinesLoading from "../../components/giniflow/MedicinesLoading";
import PatientAwayNote from "../../components/giniflow/PatientAwayNote";
import { unsentEntries } from "../../lib/finalizeChecklist.js";
import RxPreviewButton from "../../components/giniflow/RxPreviewButton";
import { AUTOSAVE_MS, DEFAULT_URGENCY, readDraft, sameDraft } from "../../lib/moDraft.js";
import {
  useMoQueue,
  useMoPatient,
  useTestPanels,
  useStartWorkup,
  usePrepareWorkup,
  useExtractPlan,
  useSavePlan,
  useSaveWorkupDraft,
  useOrderTests,
  useRemoveOrderedTest,
  useRescheduleOrder,
  useSaveOrderNote,
  useReadyForDoctor,
  useReleaseWorkup,
  useTakeOver,
  useCloseWithoutDoctor,
  useMoSuggestions,
} from "../../queries/hooks/useGiniflowMo";
import { VoiceButton } from "../../components/giniflow/VoiceInput";
import OrderedTests from "../../components/giniflow/OrderedTests";
import TestOrderDialog from "../../components/giniflow/TestOrderDialog";
import TeamNoteInput from "../../components/giniflow/TeamNoteInput";
import RepeatOrderWarning, { TodayTag } from "../../components/giniflow/RepeatOrderWarning";
import RxSection from "./consult/RxSection";
import RxTextSection from "./consult/RxTextSection";
import VisitSummarySection from "./consult/VisitSummarySection";
import RxParameterSection from "./consult/RxParameterSection";
import VisitNewPatientWorkup from "../../components/visit/VisitNewPatientWorkup";
import ChiefSuggestions from "../../components/giniflow/ChiefSuggestions";
import TestsDueRibbon from "../../components/giniflow/TestsDueRibbon";
import EditNextVisit from "../../components/giniflow/EditNextVisit";
import ConsultEditBar, { AmendedNote, EditPrescriptionButton } from "./consult/ConsultEditBar";
import {
  buildTestIndex,
  isSearching,
  monthLabel,
  MIN_SEARCH_LENGTH,
  pickPopular,
  searchTests,
  TEST_URGENCY,
} from "./consult/testSearch";
import useAuthStore from "../../stores/authStore";
import { useTick } from "../../lib/giniflowTime";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import {
  Activity,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleUser,
  ClipboardList,
  Eye,
  FileText,
  FlaskConical,
  Gauge,
  HeartPulse,
  Lightbulb,
  List,
  Minus,
  NotebookPen,
  Pill,
  Plus,
  Save,
  SearchX,
  Send,
  Sparkles,
  Stethoscope,
  Syringe,
  TestTubes,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Undo2,
  X,
} from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import StationBar from "../../components/giniflow/StationBar";
import StationTilesToggle from "../../components/giniflow/StationTilesToggle";
import LoadingRows from "../../components/giniflow/LoadingRows";
import MoPatientLoading from "../../components/giniflow/MoPatientLoading";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LabStepTrack from "../../components/giniflow/lab/LabStepTrack";
import { ageSex, avatarColour, initials } from "../../components/giniflow/lab/labDisplay";
import MoQueueRow, { QueueCard } from "../../components/giniflow/mo/MoQueueRow";
import MoStatTiles from "../../components/giniflow/mo/MoStatTiles";
import SectionTitle from "../../components/giniflow/SectionTitle";
import {
  CATEGORY,
  MO_GROUPS,
  OTHER_CONSULTANTS,
  journeySteps,
} from "../../components/giniflow/mo/moDisplay";
import { PANEL_ICONS } from "./consult/testPanelIcons";
import SearchBox from "../../components/ui/SearchBox";
import ListResizer, { useListWidth } from "../../components/ui/ListResizer";
import ReportsList from "../../components/giniflow/ReportsList";
import StationDateFilter, {
  StationPastDayBanner,
  onDay,
} from "../../components/giniflow/StationDateFilter";
import useStationDate from "../../hooks/useStationDate";
import StabilityChip from "../../components/giniflow/StabilityChip";
import RecentConsultChip from "../../components/giniflow/RecentConsultChip";
import PatientHistorySection from "../../components/patientHistory/PatientHistorySection";
import VisitNotesSection from "../../components/visitNotes/VisitNotesSection";
import { isUnsavedHistory } from "../../lib/moHistoryDraft.js";
import DiagnosisTextBox from "../../components/diagnosis/DiagnosisTextBox";
import { useDiagnosisTextEditor } from "../../queries/hooks/useDiagnosisTextEditor";
import StationNotice from "../../components/giniflow/StationNotice";
import PrintRxButton from "../../components/giniflow/PrintRxButton";
import InteractionWarning from "../../components/giniflow/InteractionWarning";
import { INTENDED_BY_PRESCRIBER } from "../../../shared/giniflowInteractions.js";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "./MoStationPage.css";
import TextArea from "../../components/ui/TextArea.jsx";
import { doctorLabel } from "../../../shared/labOnly.js";

const LIST_WIDTH = {
  min: 300,
  max: 560,
  initial: 370,
  key: "giniflow.mo.listWidth",
};

const dayLabel = (ymd) => {
  const [y, m, d] = (ymd || "").split("-").map(Number);
  if (!y) return "";
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
};

const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : null;

// The MO reads a change, not a number — so every vital taken today carries what
// it was at the last visit. Lower is better for all four, which is why one
// direction is enough. Plan §2.4 item 3.
const VITAL_ROWS = [
  {
    key: "bp",
    label: "BP sitting",
    of: (v) => (v?.bp_sys ? `${v.bp_sys}/${v.bp_dia}` : null),
    delta: (a, b) => a.bp_sys - b.bp_sys,
    unit: "",
  },
  {
    key: "bpStanding",
    label: "BP standing",
    of: (v) => (v?.bp_standing_sys ? `${v.bp_standing_sys}/${v.bp_standing_dia}` : null),
    delta: (a, b) => a.bp_standing_sys - b.bp_standing_sys,
    unit: "",
  },
  {
    key: "waist",
    label: "Waist",
    of: (v) => v?.waist ?? null,
    delta: (a, b) => a.waist - b.waist,
    unit: " cm",
  },
  {
    key: "bodyFat",
    label: "Body fat",
    of: (v) => v?.body_fat ?? null,
    delta: (a, b) => a.body_fat - b.body_fat,
    unit: "%",
  },
  {
    key: "weight",
    label: "Weight",
    of: (v) => v?.weight ?? null,
    delta: (a, b) => a.weight - b.weight,
    unit: " kg",
  },
  {
    key: "pulse",
    label: "Pulse",
    of: (v) => v?.pulse ?? null,
    delta: (a, b) => a.pulse - b.pulse,
    unit: "",
  },
  {
    key: "spo2",
    label: "SpO2",
    of: (v) => v?.spo2 ?? null,
    delta: (a, b) => a.spo2 - b.spo2,
    unit: "%",
  },
];

const deltaText = (today, last, row) => {
  if (!last || row.of(last) == null || row.of(today) == null) return null;
  const d = Number(row.delta(today, last).toFixed(1));
  if (!d) return "no change";
  return `${d > 0 ? "up" : "down"} ${Math.abs(d)} from ${row.of(last)}`;
};

// Lab-track statuses that mean the sample has not been taken yet — the server
// refuses a repeat of any test still sitting in one of them.
const UNCOLLECTED = new Set(UNDRAWN_SAMPLE_STATUSES);
const STILL_WITH_MO = new Set(["with_sd", "vitals_done", "sd_pending"]);

const OPEN_WITHOUT_CALLING = new Set(["inPipeline", "awaitingResults", "waitingForDoctor"]);

const URGENCY = TEST_URGENCY;

// The markers a Gini patient is managed on. Lower is better for every one of
// them, which is why a single `direction` is enough.
const MARKERS = [
  { key: "hba1c", label: "HbA1c", unit: "%", good: 7, watch: 9, dp: 1 },
  { key: "fg", label: "FBS", unit: "", good: 130, watch: 180, dp: 0 },
  {
    key: "creatinine",
    label: "Creatinine",
    unit: "",
    good: 1.3,
    watch: 1.6,
    dp: 2,
  },
  { key: "weight", label: "Weight", unit: "kg", dp: 1 },
];

const toneOf = (m, value) => {
  if (value == null || m.good == null) return "n";
  return value <= m.good ? "g" : value <= m.watch ? "a" : "r";
};

const readMarkers = (biomarkers, previous) =>
  MARKERS.map((m) => {
    const value = biomarkers?.[m.key] == null ? null : Number(biomarkers[m.key]);
    const prev = previous?.[m.key] == null ? null : Number(previous[m.key]);
    const delta = value != null && prev != null ? Number((value - prev).toFixed(m.dp)) : null;
    return { ...m, value, prev, delta, tone: toneOf(m, value) };
  }).filter((m) => m.value != null);

function TrendChart({ marker, history }) {
  const series = history
    .map((h) => ({
      date: h.date,
      value: h.biomarkers?.[marker.key] == null ? null : Number(h.biomarkers[marker.key]),
    }))
    .filter((p) => p.value != null);
  if (series.length < 2)
    return <div className="dp-hint">Only one reading on record — nothing to trend yet.</div>;
  return (
    <div className="mo-trend">
      <ResponsiveContainer width="100%" height={120}>
        <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <YAxis width={34} tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
          <Tooltip
            formatter={(v) => [`${v}${marker.unit}`, marker.label]}
            labelFormatter={(d) => d}
          />
          <Line type="monotone" dataKey="value" stroke="#2563eb" strokeWidth={2} dot />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const HISTORY_NOT_SAVED =
  "The patient history you typed is not saved — press Save history first to keep it.";

const withNotes = (dialog, notes) => ({
  ...dialog,
  body: [dialog.body, ...notes].filter(Boolean).join(" "),
});

// Escape closes, click outside closes, focus returns — the same contract the
// board's modal and the lab pane follow. A station tablet has no business
// showing a browser confirm().

function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "grn",
  onConfirm,
  onClose,
}) {
  const boxRef = useRef(null);
  const opener = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    const onKey = (e) => e.key === "Escape" && onClose();
    const onDown = (e) => boxRef.current && !boxRef.current.contains(e.target) && onClose();
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="detail-overlay">
      <div className="confirm-box" ref={boxRef} role="dialog" aria-label={title}>
        <div className="cb-title">{title}</div>
        <div className="cb-body">{body}</div>
        <div className="cb-acts">
          <button type="button" className="st-btn st-btn-ghost" onClick={onClose}>
            {cancelLabel}
          </button>
          {onConfirm && (
            <button type="button" className={`st-btn st-btn-${tone}`} onClick={onConfirm}>
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Does the plan ask for a test the MO never actually ordered?
//
// An MO can write "order HbA1c and TSH today", never tap the chips, and hand
// over. The consultant then reads a plan saying those tests were ordered while
// no lab order exists — reception sees no payment to collect and the lab sees no
// sample, so the tests simply do not happen. `readyForDoctor` only checks that a
// plan exists, not that it matches what was ordered.
//
// Matched against the catalogue rather than against loose verbs, so the
// vocabulary is exact. No AI call — the names are already on screen.
const ORDER_INTENT =
  /(\border\b|\bre-?check\b|\brepeat\b|\bsend for\b|\brequest\b|\barrange\b|\bask for\b|\bbook\b)/i;

// Escaped, because catalogue names carry "-" and "/" — hs-CRP, Urine R/M. The
// boundaries are groups rather than lookbehind: this runs on whatever tablet the
// desk has, and lookbehind is the one thing older Safari lacks.
const namePattern = (name) =>
  new RegExp(`(^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i");

const mentionsUnordered = (plan, catalogue) => {
  const text = String(plan || "");
  if (!text.trim() || !catalogue) return [];

  // A panel is never discussed as a result — "kidney panel" in a plan is a
  // request — so naming one is intent on its own.
  const panels = (catalogue.panels || [])
    .map((p) => p.label)
    .filter((label) => label && namePattern(label).test(text));

  // A bare test name is NOT. An MO's note is mostly about results already in:
  // "HbA1c 5.8, all in control" names a test and asks for nothing, and firing on
  // that would train the desk to click through the box without reading it. So a
  // test only counts alongside a word that asks for something.
  const tests = ORDER_INTENT.test(text)
    ? (catalogue.tests || [])
        .map((t) => t.name)
        .filter((name) => name && namePattern(name).test(text))
    : [];

  return [...new Set([...panels, ...tests])];
};

function GroupTitle({ title, detail }) {
  return (
    <>
      {title}
      {detail && <span className="mo-group__detail">{detail}</span>}
    </>
  );
}

export default function MoStationPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("visit");
  const setSelected = useCallback(
    (visitId) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (visitId) next.set("visit", visitId);
          else next.delete("visit");
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const [plan, setPlan] = useState("");
  const [urgency, setUrgency] = useState(DEFAULT_URGENCY);
  const [picked, setPicked] = useState([]);
  const [pinned, setPinned] = useState(false);
  const [reportsToggle, setReportsToggle] = useState({
    visitId: null,
    open: false,
  });
  const [toast, setToast] = useState("");
  const [openMarker, setOpenMarker] = useState(null);
  // What the last read of the plan found, shown until the MO acts on it or
  // edits the plan again. Held here rather than applied silently: the point of
  // this feature is that the MO sees what was understood.
  const [extracted, setExtracted] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [historyDrafts, setHistoryDrafts] = useState({});
  const setHistoryDraft = useCallback(
    (patientId, next) => setHistoryDrafts((prev) => ({ ...prev, [patientId]: next })),
    [],
  );
  const anyHistoryUnsaved = Object.values(historyDrafts).some(isUnsavedHistory);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [filter, setFilter] = useState("all");
  const [tilesShown, setTilesShown] = useState(false);
  const [listShown, setListShown] = useState(false);
  const [listWidth, setListWidth] = useListWidth(LIST_WIDTH);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const toastTimer = useRef(null);
  const saveTimer = useRef(null);
  // The visit a pending save belongs to — not `activeId`, which may already have
  // moved on by the time the debounce fires.
  const pendingSave = useRef(null);

  // The search runs in Postgres, so it reaches the whole day and can match a
  // phone number the browser never receives. Debounced, because every keystroke
  // would otherwise be a query.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const me = useAuthStore((st) => st.currentDoctor);
  const now = useTick();
  const { date, setDate, today } = useStationDate();
  const { data: queue, isLoading, isError, refetch } = useMoQueue(date, term);
  const searching = !!queue?.query;
  // Auto-select the head of the queue so the screen is usable without a click —
  // but stop following it the moment the MO types, or a 15-second refetch would
  // swap the patient out from under the textarea.
  const activeId = selected;
  const heldByOther = (visitId) =>
    [...(queue?.withOtherSd || []), ...(queue?.inPipeline || [])].find(
      (c) => c.visitId === visitId && c.heldByOther,
    ) || null;
  const viewOnly = heldByOther(activeId);
  const {
    data: patient,
    isLoading: patientLoading,
    isError: patientFailed,
    refetch: refetchPatient,
  } = useMoPatient(activeId);
  const workable = !!patient && !viewOnly && (patient.canWork || !!patient.edit?.editingMine);
  const readMode = !!viewOnly || (!!patient && !workable);
  const showReports = reportsToggle.visitId === activeId ? reportsToggle.open : readMode;
  const toggleReports = () => setReportsToggle({ visitId: activeId, open: !showReports });
  const dx = useDiagnosisTextEditor(patient?.patientId);
  const leavingLosesText = anyHistoryUnsaved || dx.anyUnsaved;
  useEffect(() => {
    if (!leavingLosesText) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [leavingLosesText]);
  const { data: catalogue } = useTestPanels(activeId);

  // `paused` is the same guard the textarea already uses: a live refetch must
  // never pull the queue out from under an MO who is typing a plan.
  useGiniflowLive({ date: queue?.date, paused: pinned });

  const start = useStartWorkup();
  const prepare = usePrepareWorkup();
  const [prepared, setPrepared] = useState({ visitId: null, error: null });
  const savePlan = useSavePlan();
  const saveDraft = useSaveWorkupDraft();
  const [pendingParams, setPendingParams] = useState(null);
  const [saving, setSaving] = useState(false);
  const orderTests = useOrderTests();
  const removeTest = useRemoveOrderedTest(activeId);
  const saveNote = useSaveOrderNote(activeId);
  const reschedule = useRescheduleOrder(activeId);
  const [confirmingTests, setConfirmingTests] = useState(false);
  const [confirmTestsError, setConfirmTestsError] = useState(null);
  const [freshOrderIds, setFreshOrderIds] = useState([]);
  const [teamNote, setTeamNote] = useState("");
  // Typed in for THIS patient: the line goes on their order, never into the
  // clinic list every other patient is offered.
  const [custom, setCustom] = useState([]);
  const [testFilter, setTestFilter] = useState("");
  const [showAllTests, setShowAllTests] = useState(false);
  const testFilterRef = useRef(null);
  const ready = useReadyForDoctor();
  const release = useReleaseWorkup();
  const takeOver = useTakeOver();
  const close = useCloseWithoutDoctor();
  const { data: suggestions } = useMoSuggestions(activeId);
  const suggestedNextVisit = (suggestions?.suggestions || []).find(
    (sg) => sg.field === "next_visit" && sg.status !== "dismissed",
  );
  const hasNextVisit = !!(
    suggestedNextVisit?.editedValue?.date ||
    suggestedNextVisit?.value?.date ||
    patient?.edit?.nextVisit?.date
  );
  const chiefName = patient?.finalizeUnder || null;
  const rxLocked = !!patient?.edit?.finalized && !patient?.edit?.editingMine;
  const acts = moActions({ hasNextVisit, finalizeHere: !!chiefName });

  const toggleGroup = (key) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3500);
  };

  // "Once the report is done the MO is notified." The live channel already
  // refetches the queue, which silently moves the patient from "waiting on
  // results" to "waiting for me" — an MO deep in another workup never sees it.
  // The transition itself is the signal: anyone who was on the results list and
  // is now actionable has had their reports land. 31 §3 G2.
  const wasAwaiting = useRef(new Set());
  useEffect(() => {
    if (!queue) return;
    const arrived = (queue.waitingForMe || []).filter((r) => wasAwaiting.current.has(r.visitId));
    if (arrived.length === 1) showToast(`Reports in for ${arrived[0].name}`);
    else if (arrived.length > 1) showToast(`Reports in for ${arrived.length} patients`);
    wasAwaiting.current = new Set((queue.awaitingResults || []).map((r) => r.visitId));
    // showToast is stable for the life of the page; re-running on it would fire
    // the notice again on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  const claimed = useRef(new Set());
  const watching = useRef(new Set());
  useEffect(() => {
    if (!selected || claimed.current.has(selected) || start.isPending) return;
    if (viewOnly) watching.current.add(selected);
    if (watching.current.has(selected)) return;
    if (!(queue?.waitingForMe || []).some((r) => r.visitId === selected)) return;
    claimed.current.add(selected);
    start.mutate(selected, {
      onError: (e) => showToast(e?.response?.data?.error || "Could not open this patient"),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, queue]);

  const away = workable && isBeforeConsult(patient.status);
  const rxReady = !away || (prepared.visitId === activeId && !prepared.error);
  const prepareActive = () => {
    const visitId = activeId;
    watching.current.add(visitId);
    setPrepared({ visitId: null, error: null });
    prepare.mutate(visitId, {
      onSuccess: () => setPrepared({ visitId, error: null }),
      onError: (e) =>
        setPrepared({
          visitId,
          error: e?.response?.data?.error || "The current medicines could not be loaded",
        }),
    });
  };
  const awaitingClaim =
    !claimed.current.has(activeId) &&
    !watching.current.has(activeId) &&
    (queue?.waitingForMe || []).some((r) => r.visitId === activeId);
  useEffect(() => {
    if (!queue || !away || awaitingClaim || start.isPending || prepare.isPending) return;
    if (prepared.visitId === activeId) return;
    prepareActive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, away, awaitingClaim, activeId, start.isPending, prepare.isPending, prepared.visitId]);

  // A different patient means a fresh plan — never carry one patient's notes
  // onto another's record.
  useEffect(() => {
    if (!patient) return;
    const saved = readDraft(patient.draft);
    const ordered = new Set(
      (patient.orders || [])
        .filter((o) => UNCOLLECTED.has(o.sample_status))
        .flatMap((o) => o.tests),
    );
    setPlan(patient.plan || "");
    setPicked(saved.picked.filter((name) => !ordered.has(name)));
    setCustom(saved.custom.filter((t) => !ordered.has(t.name)));
    setTestFilter("");
    setTeamNote(saved.teamNote);
    setUrgency(saved.urgency);
    setOpenMarker(null);
    setExtracted(null);
  }, [patient?.visitId]);

  // Autosave: an MO interrupted mid-workup should find what they typed.
  const flushPlan = () => {
    clearTimeout(saveTimer.current);
    const pending = pendingSave.current;
    pendingSave.current = null;
    if (pending) savePlan.mutate(pending);
  };

  const queueSave = (value, source) => {
    // Typing pins the selection: a refetch must not swap the patient out from
    // under the textarea.
    setPinned(true);
    pendingSave.current = { visitId: activeId, plan: value, source };
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flushPlan, 800);
  };

  const onPlanChange = (value) => {
    setPlan(value);
    queueSave(value, "typed");
    // What was read no longer describes what is written.
    setExtracted(null);
  };

  const extractPlan = useExtractPlan();

  const readPlan = () => {
    extractPlan.mutate(
      { visitId: activeId, plan },
      {
        onSuccess: (data) => {
          const found = (data.tests?.length || 0) + (data.unmatched?.length || 0);
          setExtracted(found ? data : null);
          if (!found) showToast("Nothing to order in that plan");
        },
        onError: (e) => showToast(e?.response?.data?.error || "Could not read the plan"),
      },
    );
  };

  // Applying is one deliberate act, and it only ever ADDS: an MO who ticked a
  // chip by hand before pressing the button does not lose it.
  const applyExtracted = () => {
    if (!extracted) return;
    if (extracted.tests?.length) {
      setPicked((prev) => [...new Set([...prev, ...extracted.tests])]);
    }
    if (extracted.urgency) setUrgency(extracted.urgency);
    setExtracted(null);
    showToast("Filled in below — check it before you send");
  };

  // Dictation appends rather than replaces: an MO speaks one finding, types the
  // next, and speaks again. Overwriting what is already there loses work.
  const appendSpoken = (text) =>
    setPlan((prev) => {
      const next = prev.trim() ? `${prev.trim()} ${text}` : text;
      queueSave(next, "spoken");
      return next;
    });

  const workupDraft = {
    picked,
    custom,
    urgency,
    teamNote,
    diagnosis: readDraft(patient?.draft).diagnosis,
  };
  const historyUnsaved = !!patient && isUnsavedHistory(historyDrafts[patient.patientId]);
  const planUnsaved = !!patient && plan !== (patient.plan || "");
  const unsaved =
    !!patient &&
    (planUnsaved || !!pendingParams || dx.dirty || !sameDraft(workupDraft, patient.draft));

  const flushPlanNow = async () => {
    const source = pendingSave.current?.source || "typed";
    clearTimeout(saveTimer.current);
    pendingSave.current = null;
    if (planUnsaved) await savePlan.mutateAsync({ visitId: activeId, plan, source });
  };

  const prepareRxPreview = async () => {
    await flushPlanNow();
    await dx.save();
  };

  const saveWorkup = async ({ auto = false } = {}) => {
    const source = pendingSave.current?.source || "typed";
    clearTimeout(saveTimer.current);
    pendingSave.current = null;
    setSaving(true);
    try {
      await dx.save();
      await Promise.all([
        planUnsaved && savePlan.mutateAsync({ visitId: activeId, plan, source }),
        saveDraft.mutateAsync({ visitId: activeId, draft: workupDraft }),
        pendingParams?.run(),
      ]);
      if (!auto) showToast("Saved — you can continue this workup later");
    } catch (e) {
      const reason = e?.response?.data?.error || e?.message || "Could not save. Please try again.";
      showToast(auto ? `Autosave failed: ${reason}` : reason);
    } finally {
      setSaving(false);
    }
  };

  const clearFromSavedDraft = (visitId, patch) => {
    if (!patient?.draft) return;
    saveDraft.mutate(
      { visitId, draft: { ...readDraft(patient.draft), ...patch } },
      {
        onError: () => showToast("Could not update the saved draft. Press Save again."),
      },
    );
  };

  // Never lose the last thing typed — flush on the way out of the screen.
  useEffect(() => () => flushPlan(), []);

  const openPatient = (visitId) => {
    setListShown(false);
    // Save whatever is in the textarea before the patient changes.
    flushPlan();
    setPinned(false);
    // Selection follows the claim rather than leading it: opening a patient at
    // another MO's desk moves them to this desk, and the panel only opens once
    // the server has recorded that hand-off.
    claimed.current.add(visitId);
    watching.current.delete(visitId);
    start.mutate(visitId, {
      onSuccess: (r) => {
        setSelected(visitId);
        if (r?.takenOverFrom) showToast(`Moved to you from ${r.takenOverFromName || "another MO"}`);
      },
      onError: (e) => showToast(e?.response?.data?.error || "Could not open this patient"),
    });
  };

  const viewClosed = (visitId) => {
    setListShown(false);
    flushPlan();
    setPinned(false);
    if (heldByOther(visitId)) watching.current.add(visitId);
    setSelected(visitId);
  };

  const openWithoutCalling = (visitId) => {
    watching.current.add(visitId);
    viewClosed(visitId);
  };

  const orderablePanelTests = (panel) => panel.tests.filter((t) => !alreadyOrdered.has(t));

  const isPanelPicked = (panel) =>
    panel.tests.every((t) => picked.includes(t) || alreadyOrdered.has(t));

  const togglePanel = (panel) => {
    const orderable = orderablePanelTests(panel);
    if (orderable.length === 0) return;
    setPicked((prev) => {
      const all = orderable.every((t) => prev.includes(t));
      return all
        ? prev.filter((t) => !orderable.includes(t))
        : [...new Set([...prev, ...orderable])];
    });
  };

  const toggleTest = (name) =>
    setPicked((prev) => (prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name]));

  const confirmTests = () => {
    const customNames = new Set(custom.map((t) => t.name));
    return orderTests.mutate(
      {
        visitId: activeId,
        urgency,
        tests: picked.filter((n) => !customNames.has(n)),
        customTests: custom.filter((t) => picked.includes(t.name)),
        note: teamNote.trim() || undefined,
      },
      {
        onSuccess: (r) => {
          setPicked([]);
          setCustom([]);
          setTeamNote("");
          setConfirmingTests(false);
          setFreshOrderIds((r.orders || []).map((o) => o.orderId));
          clearFromSavedDraft(activeId, {
            picked: [],
            custom: [],
            teamNote: "",
            urgency: DEFAULT_URGENCY,
          });
          showToast(
            r.reachesReceptionToday
              ? `${r.tests.length} tests ordered — sent to reception`
              : `${r.tests.length} tests saved for ${urgency.replace("_", " ")}`,
          );
        },
        onError: (e) =>
          setConfirmTestsError(e?.response?.data?.error || "Could not order those tests"),
      },
    );
  };

  const sendToDoctor = async () => {
    try {
      await dx.save();
    } catch (e) {
      showToast(e.message);
      return;
    }
    ready.mutate(activeId, {
      onSuccess: () => {
        showToast(`${patient.name} is ready for the doctor`);
        setSelected(null);
      },
      onError: (e) => showToast(e?.response?.data?.error || "Could not hand over"),
    });
  };

  const handOver = () => {
    // Only when NOTHING was ordered for this visit — neither ticked now nor
    // ordered earlier in the session. An MO who ordered one test and wrote about
    // another has made a judgement, and second-guessing it would train them to
    // click through the box without reading it.
    const named =
      picked.length || patient?.orders?.length ? [] : mentionsUnordered(plan, catalogue);
    if (!named.length && !historyUnsaved) return sendToDoctor();
    const testsWarning =
      named.length &&
      `Your plan mentions ${named.slice(0, 4).join(", ")}${named.length > 4 ? " and others" : ""}, but no tests are selected. The doctor will read the plan; reception and the lab will see nothing to do.`;
    setConfirm({
      key: named.length ? "unordered-tests" : "unsaved-history",
      title: named.length
        ? "Hand over without ordering those tests?"
        : "Hand over without saving the history?",
      body: [testsWarning, historyUnsaved && HISTORY_NOT_SAVED].filter(Boolean).join(" "),
      confirmLabel: "Hand over anyway",
      tone: "tl",
      onConfirm: () => {
        setConfirm(null);
        sendToDoctor();
      },
    });
  };

  // The server refuses a write to somebody else's patient, so the screen offers
  // the one action that makes it yours — and says whose it was.
  const takeOverPatient = (visitId, name) =>
    takeOver.mutate(visitId, {
      onSuccess: () => {
        setConfirm(null);
        setSelected(visitId);
        showToast(`${name} is yours now`);
      },
      onError: (e) => showToast(e?.response?.data?.error || "Could not take this patient over"),
    });

  const releasePatient = () =>
    release.mutate(activeId, {
      onSuccess: () => {
        showToast(`${patient.name} is back in the queue`);
        setConfirm(null);
        setSelected(null);
      },
      onError: (e) => showToast(e?.response?.data?.error || "Could not put this patient back"),
    });

  const closeReason = useRef("");

  const showCloseIssue = (e) => {
    const data = e?.response?.data || {};
    const actionLabel = chiefName ? "Finalize" : "Close";
    if (data.code === "interactions_unacknowledged" && data.interactions?.length) {
      closeReason.current = "";
      setConfirm({
        key: "close-interactions",
        title: "Severe interaction on this prescription",
        body: (
          <InteractionWarning
            patient={patient}
            interactions={data.interactions}
            actionLabel={actionLabel}
            onReason={(value) => {
              closeReason.current = value;
            }}
          />
        ),
        confirmLabel: `Go ahead — ${actionLabel.toLowerCase()}`,
        tone: "red",
        onConfirm: () => closePatient(closeReason.current.trim() || INTENDED_BY_PRESCRIBER),
      });
      return;
    }
    setConfirm({
      key: "close-failed",
      title: chiefName ? "Prescription not finalized" : "Patient not closed",
      body:
        data.error ||
        (chiefName ? "Could not finalize this prescription" : "Could not close this patient"),
      cancelLabel: "OK",
    });
  };

  const closePatient = async (interactionReason) => {
    setConfirm(null);
    try {
      await dx.save();
    } catch (e) {
      showToast(e.message);
      return;
    }
    close.mutate(
      { visitId: activeId, interactionReason },
      {
        onSuccess: (r) => {
          showToast(
            r?.nextDoctor
              ? `${patient.name} — prescription finalized, now goes to ${r.nextDoctor}`
              : chiefName
                ? `${patient.name} — prescription finalized, on to the Rx desk`
                : `${patient.name} closed — prescription written, on to the Rx desk`,
          );
          setConfirm(null);
          setSelected(null);
        },
        onError: showCloseIssue,
      },
    );
  };

  const cat = CATEGORY[patient?.category];
  const busy =
    dx.saving ||
    ready.isPending ||
    close.isPending ||
    orderTests.isPending ||
    release.isPending ||
    takeOver.isPending;

  const canEditWorkup = workable && !rxLocked;
  const workupKey = JSON.stringify(workupDraft);
  const saveWorkupRef = useRef(saveWorkup);
  saveWorkupRef.current = saveWorkup;
  useEffect(() => {
    if (!canEditWorkup || !unsaved || saving || busy || dx.stale) return undefined;
    const timer = setTimeout(() => saveWorkupRef.current({ auto: true }), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [
    canEditWorkup,
    unsaved,
    saving,
    busy,
    dx.stale,
    activeId,
    plan,
    workupKey,
    pendingParams,
    dx.text,
  ]);

  // A test already ordered and not yet collected must not be orderable again —
  // the server refuses it, and the chip says why before the MO taps it.
  const alreadyOrdered = useMemo(() => {
    const names = new Set();
    for (const o of patient?.orders || [])
      if (UNCOLLECTED.has(o.sample_status)) for (const t of o.tests) names.add(t);
    return names;
  }, [patient?.orders]);

  const testCatalog = useMemo(() => catalogue?.tests || [], [catalogue]);
  const testIndex = useMemo(() => buildTestIndex(testCatalog), [testCatalog]);
  const matchedTests = useMemo(() => searchTests(testIndex, testFilter), [testIndex, testFilter]);
  const popularTests = useMemo(
    () => pickPopular(testCatalog, catalogue?.panels || []),
    [testCatalog, catalogue],
  );
  const searchingTests = isSearching(testFilter);
  const visibleTests =
    searchingTests || showAllTests
      ? matchedTests
      : matchedTests.filter(
          (t) => popularTests.has(t.name) || picked.includes(t.name) || alreadyOrdered.has(t.name),
        );

  const markers = useMemo(
    () => readMarkers(patient?.biomarkers, patient?.previousBiomarkers),
    [patient?.biomarkers, patient?.previousBiomarkers],
  );

  // One definition, read by the count, the NEW flag and the highlight — three
  // copies of this filter could disagree about what arrived today.
  const reportsAll = patient?.reports || [];
  const reportsToday = reportsAll.filter(
    (r) =>
      patient?.visitDate && (r.doc_date || (r.created_at || "").slice(0, 10)) === patient.visitDate,
  ).length;
  const summary = useMemo(
    () => ({
      g: markers.filter((m) => m.tone === "g").length,
      a: markers.filter((m) => m.tone === "a").length,
      r: markers.filter((m) => m.tone === "r").length,
    }),
    [markers],
  );
  const otherConsultants = queue?.otherConsultants || [];
  const groupCounts = Object.fromEntries(
    MO_GROUPS.map((g) => [g.key, (queue?.[g.key] || []).length]),
  );
  const toggleTiles = () => {
    if (tilesShown) setFilter("all");
    setTilesShown(!tilesShown);
  };
  const totalShown =
    Object.values(groupCounts).reduce((sum, count) => sum + count, 0) + otherConsultants.length;
  const picksGroup = filter !== "all";
  const pickedGroup = MO_GROUPS.find((g) => g.key === filter);
  const isGroupOpen = (key) => searching || filter === key || !collapsed.has(key);
  const toggleFor = (key) => (searching || filter === key ? null : () => toggleGroup(key));
  const activeMeds = (patient?.medications || []).filter((m) => m.is_active !== false);

  return (
    <div className="gf lab-room mo-room">
      <StationNotice station="mo" />
      <StationBar
        icon={<Ico as={Stethoscope} size={16} />}
        title="Chief Endocrinologist Station"
        sub={[
          me?.short_name || me?.name || "Not signed in as an SD",
          me?.assists?.chief && `for ${me.assists.short_name || me.assists.name}`,
          queue?.date && dayLabel(queue.date),
        ]
          .filter(Boolean)
          .join(" · ")}
        failed={isError}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label={`Search patients ${onDay(date)}`}
              placeholder="Name, file no or phone…"
              alwaysOpen
            />
            <StationDateFilter date={date} today={today} onDate={setDate} inline />
          </>
        }
      >
        <StationTilesToggle open={tilesShown} onToggle={toggleTiles} controls="mo-tiles" />
      </StationBar>
      <StationPastDayBanner date={date} onToday={() => setDate("")} />

      {tilesShown && (
        <div id="mo-tiles" className="lab-queue mo-tiles">
          <MoStatTiles
            ready={!!queue}
            loading={isLoading}
            counts={groupCounts}
            total={totalShown}
            filter={filter}
            onFilter={(key) => {
              setFilter(key);
              setListShown(true);
            }}
          />
        </div>
      )}

      <div
        className={`station-layout ld-layout${activeId && !listShown ? " is-detail" : ""}`}
        style={{ "--mo-list": `${listWidth}px` }}
      >
        <div className="squeue lab-queue mo-list">
          {searching && (
            <p className="mo-matched" role="status">
              {queue.matched} of {queue.total} patients match “{queue.query}”
            </p>
          )}
          {isLoading && (
            <div className="lab-stage">
              <LoadingRows page label="Loading patients" rows={6} />
            </div>
          )}
          {isError && !queue && (
            <LabEmpty
              icon={TriangleAlert}
              title="Unable to load your patients"
              action={{ label: "Try again", onClick: () => refetch() }}
            >
              Please try again. If the problem continues, contact an administrator.
            </LabEmpty>
          )}
          {MO_GROUPS.map((g) => {
            const rows = queue?.[g.key] || [];
            if (!rows.length || (picksGroup && filter !== g.key)) return null;
            return (
              <LabSection
                key={g.key}
                icon={g.icon}
                tone={g.key}
                title={<GroupTitle title={g.title} detail={g.detail} />}
                count={rows.length}
                open={isGroupOpen(g.key)}
                onToggle={toggleFor(g.key)}
              >
                <ul className="pt-list">
                  {rows.map((card) => {
                    const atOtherDesk = g.key === "withOtherSd" && STILL_WITH_MO.has(card.status);
                    const viewable = card.heldByOther && !atOtherDesk;
                    const openRow = viewable
                      ? viewClosed
                      : OPEN_WITHOUT_CALLING.has(g.key)
                        ? openWithoutCalling
                        : g.key === "done"
                          ? viewClosed
                          : openPatient;
                    return (
                      <MoQueueRow
                        key={card.visitId}
                        card={card}
                        active={card.visitId === activeId}
                        onOpen={openRow}
                        viewOnly={viewable}
                        now={now}
                      />
                    );
                  })}
                </ul>
              </LabSection>
            );
          })}
          {otherConsultants.length > 0 && !picksGroup && (
            <LabSection
              icon={OTHER_CONSULTANTS.icon}
              tone={OTHER_CONSULTANTS.key}
              title={
                <GroupTitle title={OTHER_CONSULTANTS.title} detail={OTHER_CONSULTANTS.detail} />
              }
              count={otherConsultants.length}
              open={isGroupOpen(OTHER_CONSULTANTS.key)}
              onToggle={toggleFor(OTHER_CONSULTANTS.key)}
            >
              <ul className="pt-list">
                {otherConsultants.map((card) => (
                  <QueueCard
                    key={card.visitId}
                    href={`/giniflow/station/doctor/${card.visitId}`}
                    patient={card}
                    slot={card.appointmentTime}
                  >
                    <div className="pc-meta">
                      {card.fileNo} · for {doctorLabel(card.doctorName) || "another consultant"} ·{" "}
                      {card.statusLabel}
                    </div>
                  </QueueCard>
                ))}
              </ul>
            </LabSection>
          )}
          {!!queue && picksGroup && totalShown > 0 && !groupCounts[filter] && (
            <LabEmpty
              icon={pickedGroup.icon}
              title={`Nobody in “${pickedGroup.title}”`}
              action={{ label: "Show all", onClick: () => setFilter("all") }}
            />
          )}
          {!!queue && totalShown === 0 && (
            <LabEmpty
              icon={searching ? SearchX : Stethoscope}
              title={
                searching
                  ? `Nobody on the floor ${onDay(date)} matches “${queue.query}”.`
                  : date
                    ? `Nobody was in your list ${onDay(date)}.`
                    : "Nobody is waiting for you right now."
              }
              action={searching ? { label: "Clear search", onClick: () => setSearch("") } : null}
            />
          )}
        </div>

        <ListResizer width={listWidth} limits={LIST_WIDTH} onChange={setListWidth} />

        <div className="station-detail mo-detail">
          <div className="sd-mobile-bar">
            <button type="button" className="sd-mobile-back" onClick={() => setListShown(true)}>
              <Ico as={List} /> Patient list
            </button>
          </div>
          {!patient && patientLoading && <MoPatientLoading />}
          {!patient && !patientLoading && patientFailed && (
            <LabEmpty
              icon={TriangleAlert}
              title="Unable to load this patient"
              action={{ label: "Try again", onClick: () => refetchPatient() }}
            />
          )}
          {!patient && !patientLoading && !patientFailed && (
            <LabEmpty icon={CircleUser} title="No patient selected">
              Select a patient from the list to start the workup.
            </LabEmpty>
          )}
          {patient && (
            <>
              <div className="sd-header sd-header--compact">
                <span
                  className="sdh-avatar"
                  style={{ background: avatarColour(patient.patientId) }}
                  aria-hidden="true"
                >
                  {initials(patient.name)}
                </span>
                <div className="sdh-body">
                  <h2 className="sdh-name">{patient.name}</h2>
                  <div className="sdh-meta">
                    {ageSex(patient)} · {patient.fileNo} · Visit {patient.visitNumber}
                    {clock(patient.checkedInAt)
                      ? ` · Checked in ${clock(patient.checkedInAt)}`
                      : ""}
                  </div>
                  <LabStepTrack
                    label="Visit progress"
                    steps={journeySteps(
                      patient.status,
                      patient.resultsStatus !== "ready" &&
                        (patient.orders || []).some(
                          (o) => o.urgency === "today" && o.sample_status !== "uploaded",
                        ),
                    )}
                  />
                </div>
                <div className="sdh-acts">
                  {!viewOnly && patient.edit?.canEdit && (
                    <EditPrescriptionButton visitId={activeId} station="mo" onToast={showToast} />
                  )}
                  <StabilityChip stability={patient.stability} detail />
                  <RecentConsultChip recent={patient.recentConsult} detail />
                  {cat && (
                    <span className={`badge ${cat.cls}`}>
                      <Ico as={cat.icon} size={11} /> {cat.label}
                    </span>
                  )}
                  {!viewOnly && patient.status === "with_sd" && (
                    <button
                      type="button"
                      className="st-btn st-btn-g"
                      onClick={() =>
                        setConfirm({
                          key: "release",
                          title: `Put ${patient.name} back in the queue?`,
                          body: "Anything you have written is kept. They return to the waiting list for any Chief Endocrinologist to pick up.",
                          confirmLabel: "Put back",
                          tone: "ghost",
                          onConfirm: releasePatient,
                        })
                      }
                    >
                      <Ico as={Undo2} /> Not my patient
                    </button>
                  )}
                </div>
              </div>

              <TestsDueRibbon
                visitId={activeId}
                station="mo"
                enabled={!viewOnly}
                onToast={showToast}
              />

              <div className="sd-body">
                {viewOnly && (
                  <p className="mo-viewonly-note" role="status">
                    <Ico as={Eye} /> View only — this is{" "}
                    {viewOnly.sdName ? `${viewOnly.sdName}'s` : "another Chief Endocrinologist's"}{" "}
                    patient.{" "}
                    {viewOnly.canWork ? (
                      <button
                        type="button"
                        className="btn-sm"
                        disabled={start.isPending || takeOver.isPending}
                        onClick={() =>
                          STILL_WITH_MO.has(viewOnly.status)
                            ? openPatient(viewOnly.visitId)
                            : takeOverPatient(viewOnly.visitId, viewOnly.name)
                        }
                      >
                        {start.isPending || takeOver.isPending ? "Opening…" : "Open and move to me"}
                      </button>
                    ) : (
                      "Nothing can be changed from here."
                    )}
                  </p>
                )}
                {away && (
                  <PatientAwayNote patient={patient}>
                    {patient.canCallIn && (
                      <button
                        type="button"
                        className="btn-sm"
                        disabled={start.isPending}
                        onClick={() => openPatient(activeId)}
                      >
                        {start.isPending ? "Calling…" : "Call in"}
                      </button>
                    )}
                  </PatientAwayNote>
                )}
                <div className="mo-viewonly">
                  {patient.edit?.finalized && !patient.edit.editingMine && (
                    <div className="fin-done">
                      <strong>
                        <Ico as={CircleCheck} /> Finalized
                      </strong>
                      {patient.edit.editing && (
                        <span className="fin-gap">
                          {patient.edit.editing.name || "Another doctor"} is editing this
                          prescription now.
                        </span>
                      )}
                      <AmendedNote amendedAt={patient.edit.amendedAt} />
                      {patient.edit.canEdit && !viewOnly && (
                        <span className="fin-gap">Press Edit medicines to make changes.</span>
                      )}
                      {!patient.edit.scribeRx && (
                        <span className="fin-gap">
                          This prescription was not written in Scribe — change it in HealthRay.
                        </span>
                      )}
                    </div>
                  )}
                  {/* No allergy field exists in the database yet, so this says what
                    is true rather than "None recorded", which would read as a
                    check somebody performed. Plan §7. */}
                  <div className="allergy-strip unknown">
                    <Ico as={TriangleAlert} size={15} />
                    <span>
                      Allergies: <strong>not recorded anywhere</strong> — ask the patient
                    </span>
                  </div>

                  {patient.vitals ? (
                    <div className="dp-sec">
                      {/* Where the reading came from, because there are two
                        places it can be: the Gini Flow vitals station, or
                        HealthRay's own screen, which is where most of the floor
                        still works. Saying "just taken" about a HealthRay
                        reading would credit a station that never saw them. */}
                      <div className="cs-head">
                        <SectionTitle icon={HeartPulse}>
                          {patient.vitals.readingSource === "healthray"
                            ? "Vitals — from HealthRay"
                            : "Vitals just taken"}
                        </SectionTitle>
                        {clock(patient.vitals.recorded_at) && (
                          <span className="cs-sub">{clock(patient.vitals.recorded_at)}</span>
                        )}
                      </div>
                      <div className="mo-vitals">
                        {VITAL_ROWS.filter((r) => r.of(patient.vitals) != null).map((r) => {
                          const change = deltaText(patient.vitals, patient.lastVitals, r);
                          return (
                            <span key={r.key}>
                              {r.label}{" "}
                              <strong>
                                {r.of(patient.vitals)}
                                {r.unit}
                              </strong>
                              {change && <em className="mo-delta">{change}</em>}
                            </span>
                          );
                        })}
                        {patient.vitals.bmi && (
                          <span>
                            BMI <strong>{patient.vitals.bmi}</strong>
                          </span>
                        )}
                      </div>
                      {!patient.lastVitals && (
                        <div className="dp-hint">
                          No earlier reading on record to compare against.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="dp-sec">
                      <SectionTitle icon={HeartPulse}>Vitals</SectionTitle>
                      {/* Both places have been looked in — the station's table and
                        HealthRay's — so this can say "no reading", not merely
                        "not taken here". */}
                      <div className="dp-hint">
                        No reading on file for today, at this station or on HealthRay.
                      </div>
                    </div>
                  )}

                  {markers.length > 0 && (
                    <div className="dp-sec">
                      <SectionTitle icon={Gauge}>Key numbers</SectionTitle>
                      <div className="mo-concern-line">
                        <span className="badge b-grn">
                          <Ico as={CircleCheck} size={11} /> {summary.g} in control
                        </span>
                        <span className="badge b-amb">
                          <Ico as={Eye} size={11} /> {summary.a} to watch
                        </span>
                        <span className="badge b-red">
                          <Ico as={TrendingUp} size={11} /> {summary.r} out of range
                        </span>
                      </div>
                      <div className="mo-bios">
                        {markers.map((m) => (
                          <button
                            key={m.key}
                            type="button"
                            className={`mo-bio mo-bio-${m.tone}${openMarker === m.key ? " on" : ""}`}
                            aria-expanded={openMarker === m.key}
                            onClick={() => setOpenMarker(openMarker === m.key ? null : m.key)}
                          >
                            <div className="mb-val">
                              {m.value}
                              <span className="mb-unit">{m.unit}</span>
                            </div>
                            <div className="mb-lbl">{m.label}</div>
                            <div className="mb-prev">
                              {m.prev == null ? (
                                "first reading"
                              ) : (
                                <>
                                  <Ico
                                    as={
                                      m.delta > 0 ? TrendingUp : m.delta < 0 ? TrendingDown : Minus
                                    }
                                    size={11}
                                  />{" "}
                                  {m.delta === 0 ? "no change" : `from ${m.prev}`}
                                </>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                      {openMarker && (
                        <TrendChart
                          marker={MARKERS.find((m) => m.key === openMarker)}
                          history={[
                            ...(patient.biomarkerHistory || []),
                            { date: "today", biomarkers: patient.biomarkers },
                          ]}
                        />
                      )}
                      {patient.compliancePct != null && (
                        <div className="dp-hint">{patient.compliancePct}% compliance reported</div>
                      )}
                    </div>
                  )}

                  {/* Sits with the vitals and the numbers, because it is the same
                    thing: what is known about this patient before anyone decides
                    anything. It used to be the last section on the screen, below
                    the prescription editor and twenty-five test chips — so the
                    reports an MO is meant to read before closing a visit were
                    the furthest thing from them.

                    Still folded shut. Twelve full-width document rows would put
                    the plan off the bottom, and the MO who wants a report knows
                    they want one — what has to stand open is the count, and
                    whether any of it arrived today. */}
                  {/* The same field ReportsList groups on, so the count, the
                    highlight and the "Today's visit" group underneath cannot
                    disagree about what arrived today. */}
                  {/* Values the lab typed in rather than scanned. They live in
                    the patient's labs like any other result, but the MO reading
                    what came back should not have to scroll past the whole
                    prescription editor to reach them — so they sit with the
                    reports. docs/gini-flow/32-LAB-TYPED-RESULTS-PLAN.md */}
                  {(patient.orders || []).some((o) => o.values?.length > 0) && (
                    <div className="dp-sec mo-results">
                      <SectionTitle icon={FlaskConical}>Results the lab entered</SectionTitle>
                      <div className="mo-values">
                        {(patient.orders || []).flatMap((o) =>
                          (o.values || []).map((v) => (
                            <span
                              key={`${o.id}-${v.testName}`}
                              className={`mo-val${v.flag ? ` mo-val-${v.flag.toLowerCase()}` : ""}`}
                            >
                              {v.testName} <strong>{v.value ?? v.valueText}</strong>
                              {v.unit ? ` ${v.unit}` : ""}
                              {v.flag ? ` ${v.flag}` : ""}
                            </span>
                          )),
                        )}
                      </div>
                    </div>
                  )}

                  <div className={`dp-sec${reportsToday > 0 ? " mo-reports-new" : ""}`}>
                    <button
                      type="button"
                      className="mo-reports"
                      aria-expanded={showReports}
                      aria-controls="mo-reports"
                      onClick={toggleReports}
                    >
                      <span className="sec-title">
                        <span className="sec-title__icon">
                          <Ico as={FileText} size={15} />
                        </span>
                        Reports
                      </span>
                      {reportsToday > 0 && <span className="sq-new">New</span>}
                      <span className="lab-count">
                        {reportsAll.length
                          ? `${reportsAll.length}${reportsToday ? ` · ${reportsToday} from today` : ""}`
                          : "none on file"}
                      </span>
                      <span className={`lab-stage__chev${showReports ? " open" : ""}`}>
                        <Ico as={ChevronRight} size={16} />
                      </span>
                    </button>
                    <div id="mo-reports" hidden={!showReports}>
                      <ReportsList
                        reports={patient.reports || []}
                        visitDate={patient.visitDate}
                        empty="No documents on file for this patient."
                      />
                    </div>
                  </div>

                  <div className="dp-sec">
                    <SectionTitle icon={CircleAlert}>Today's concerns</SectionTitle>
                    {markers.filter((m) => m.tone !== "g").length > 0 && (
                      <ul className="mo-concerns">
                        {markers
                          .filter((m) => m.tone !== "g")
                          .map((m) => (
                            <li key={m.key} className={`mc-${m.tone}`}>
                              <strong>
                                {m.label} {m.value}
                                {m.unit}
                              </strong>{" "}
                              — {m.tone === "r" ? "out of range" : "above target"}
                              {m.prev != null && ` (was ${m.prev})`}
                              <span className="mc-src">from reports</span>
                            </li>
                          ))}
                      </ul>
                    )}
                    {patient.compliance?.missed && (
                      <div className="mo-concern-note">
                        <strong>Since the last visit:</strong> {patient.compliance.missed}
                        <span className="mc-src">between visits</span>
                      </div>
                    )}
                    {patient.compliance?.diet && (
                      <div className="mo-concern-note">
                        <strong>Diet advised:</strong> {patient.compliance.diet}
                      </div>
                    )}
                    {/* The MyHealth Genie symptom tables are still unreconciled
                      (plan §7), so this says nothing was read rather than
                      implying the patient reported nothing. */}
                    <div className="dp-hint">
                      Patient-reported concerns from the MyHealth Genie app are not wired to this
                      screen yet — ask.
                    </div>
                  </div>

                  <fieldset className="mo-viewonly" disabled={!!viewOnly || rxLocked}>
                    <div className="dp-sec">
                      <SectionTitle icon={Activity}>Diagnoses</SectionTitle>
                      <DiagnosisTextBox
                        editor={dx}
                        editable={!viewOnly && !rxLocked}
                        onToast={showToast}
                      />
                    </div>
                  </fieldset>

                  <VisitNotesSection
                    key={`visit-notes-${patient.patientId}`}
                    patientId={patient.patientId}
                    patientName={patient.name}
                    variant="mo"
                    onError={showToast}
                  />

                  <fieldset className="mo-viewonly" disabled={!!viewOnly || rxLocked}>
                    <PatientHistorySection
                      key={patient.patientId}
                      patientId={patient.patientId}
                      variant="mo"
                      editable
                      draft={historyDrafts[patient.patientId] ?? null}
                      onDraftChange={setHistoryDraft}
                      onSaved={() => showToast(`History saved for ${patient.name}`)}
                      autoSaveMs={AUTOSAVE_MS}
                    />

                    {activeMeds.length > 0 && (
                      <div className="dp-sec">
                        <SectionTitle icon={Pill}>Current medicines</SectionTitle>
                        <ul className="mo-meds">
                          {activeMeds.map((m, i) => (
                            <li key={`${m.name}-${i}`}>
                              <strong>{m.name}</strong>
                              {m.dose ? ` · ${m.dose}` : ""}
                              {m.frequency ? ` · ${m.frequency}` : ""}
                              {m.timing ? ` · ${m.timing}` : ""}
                            </li>
                          ))}
                        </ul>
                        {/* Plan §2.4 item 7: a dose proposal made without sight of
                        what another hospital prescribed is unsafe, and no
                        external_medicines table exists yet (brief §3, Phase 3). */}
                        <div className="dp-hint">
                          This is what Gini prescribed. Medicines from another hospital are not
                          recorded anywhere — ask before suggesting a change.
                        </div>
                      </div>
                    )}

                    <div className="dp-sec">
                      <div className="cs-head">
                        <SectionTitle icon={NotebookPen}>Plan (optional)</SectionTitle>
                        <span className="cs-sub" role="status">
                          {savePlan.isPending ? "Saving…" : plan ? "Saved" : ""}
                        </span>
                      </div>
                      <TextArea
                        className="mo-plan"
                        rows={5}
                        placeholder="What did you find, and what should the doctor know?"
                        value={plan}
                        onChange={(e) => onPlanChange(e.target.value)}
                      />
                      <div className="mo-dictate">
                        <VoiceButton
                          label="Dictate the plan"
                          title="Speak the plan — you can edit it before it is added"
                          onText={appendSpoken}
                        />
                      </div>

                      {/* Reads back what the MO wrote and points at the two panels
                      below — it never adds a test the plan did not name. The
                      result is shown, not applied: the MO sees what was
                      understood and can drop any of it. */}
                      <div className="mo-extract">
                        <button
                          type="button"
                          className="st-btn st-btn-g"
                          onClick={readPlan}
                          disabled={!plan.trim() || extractPlan.isPending}
                        >
                          <Ico as={Sparkles} />
                          {extractPlan.isPending
                            ? "Reading…"
                            : "Pull tests & suggestions from my plan"}
                        </button>
                      </div>

                      {extracted && (
                        <div className="mo-xtr">
                          <div className="mo-xtr-head">From your plan — nothing is saved yet</div>
                          {extracted.tests?.length > 0 && (
                            <div className="mo-xtr-row">
                              <span className="mo-xtr-lbl">Tests</span>
                              <span className="mo-xtr-vals">{extracted.tests.join(" · ")}</span>
                            </div>
                          )}
                          {extracted.urgency && (
                            <div className="mo-xtr-row">
                              <span className="mo-xtr-lbl">When</span>
                              <span className="mo-xtr-vals">
                                {(() => {
                                  const u = URGENCY.find((x) => x.key === extracted.urgency);
                                  return u ? `${u.label} — ${u.sub}` : extracted.urgency;
                                })()}
                              </span>
                            </div>
                          )}
                          {/* Named, not silently dropped: a test the catalogue does
                          not stock is something the MO has to do something
                          about, and hiding it would look like it was ordered. */}
                          {extracted.unmatched?.length > 0 && (
                            <div className="mo-xtr-row mo-xtr-warn">
                              <span className="mo-xtr-lbl">Not in the catalogue</span>
                              <span className="mo-xtr-vals">{extracted.unmatched.join(" · ")}</span>
                            </div>
                          )}
                          <div className="mo-xtr-acts">
                            <button
                              type="button"
                              className="st-btn st-btn-tl"
                              onClick={applyExtracted}
                            >
                              Fill these in
                            </button>
                            <button
                              type="button"
                              className="st-btn st-btn-g"
                              onClick={() => setExtracted(null)}
                            >
                              Discard
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="dp-hint">Optional. Autosaves as you type.</div>
                    </div>

                    {/* The MO edits the actual prescription; their rows reach the
                    doctor as proposals to approve, adjust or reject (addendum
                    v1.1 §3). The same section the consultant uses — one inline
                    editor, not a second one that could drift from it. */}
                    <div className="dp-sec mo-rx">
                      <VisitSummarySection
                        visitId={activeId}
                        station="mo"
                        readOnly={!workable}
                        onToast={showToast}
                      />
                    </div>

                    <div className="dp-sec mo-rx">
                      <VisitNewPatientWorkup
                        patientId={patient.patientId}
                        appointmentId={patient.appointmentId}
                        visitId={activeId}
                        mode="auto"
                        variant="station"
                      />
                    </div>

                    <div className="dp-sec mo-rx">
                      <RxParameterSection
                        key={activeId}
                        visitId={activeId}
                        onPendingSave={setPendingParams}
                        station="mo"
                        readOnly={!workable || rxLocked}
                        onToast={showToast}
                      />
                    </div>

                    <div className="dp-sec mo-rx">
                      {rxReady ? (
                        <RxSection
                          visitId={activeId}
                          station="mo"
                          amending={!!patient.edit?.editingMine}
                          readOnly={!workable}
                          onToast={showToast}
                          autoSaveMs={AUTOSAVE_MS}
                        />
                      ) : (
                        <MedicinesLoading error={prepared.error} onRetry={prepareActive} />
                      )}
                    </div>

                    {patient.edit?.editingMine ? (
                      <EditNextVisit
                        key={activeId}
                        visitId={activeId}
                        fromDate={patient.visitDate}
                        saved={patient.edit.nextVisit}
                        onToast={showToast}
                      />
                    ) : (
                      <div className="dp-sec mo-suggest">
                        <SectionTitle icon={Lightbulb}>Suggest advice &amp; care plan</SectionTitle>
                        <ChiefSuggestions
                          visitId={activeId}
                          readOnly={!workable}
                          nextVisitRequired={!!chiefName}
                          onToast={showToast}
                        />
                      </div>
                    )}

                    <div className="dp-sec mo-rx">
                      <RxTextSection
                        field="notes"
                        key={`notes-${activeId}`}
                        visitId={activeId}
                        station="mo"
                        readOnly={!workable}
                        onToast={showToast}
                      />
                    </div>

                    <div className="dp-sec mo-rx">
                      <RxTextSection
                        key={`follow-up-${activeId}`}
                        field="followUp"
                        visitId={activeId}
                        station="mo"
                        readOnly={!workable}
                        onToast={showToast}
                      />
                    </div>

                    <div className="dp-sec mo-rx">
                      <RxTextSection
                        key={`referral-${activeId}`}
                        field="referral"
                        visitId={activeId}
                        station="mo"
                        readOnly={!workable}
                        onToast={showToast}
                      />
                    </div>

                    <div className="dp-sec">
                      <div className="cs-head">
                        <SectionTitle icon={TestTubes}>Tests to order</SectionTitle>
                        <span className="cs-sub">
                          panels or individual tests · set when they are needed
                        </span>
                        <div className="cs-head-r">
                          <VoiceButton
                            small
                            label="Voice"
                            title={'Say: "Order diabetes panel for next visit" or "Add TSH today"'}
                            onText={(text) => {
                              setTestFilter(text);
                              testFilterRef.current?.focus();
                            }}
                          />
                        </div>
                      </div>
                      <div className="cn-head">When are these needed?</div>
                      <div className="cp-chips">
                        {URGENCY.map((u) => (
                          <button
                            key={u.key}
                            type="button"
                            className={urgency === u.key ? "on" : ""}
                            onClick={() => setUrgency(u.key)}
                          >
                            {u.label}
                            {u.key === "next_visit" && patient.nextVisitDate
                              ? ` · ${monthLabel(patient.nextVisitDate)}`
                              : ""}{" "}
                            <em>— {u.sub}</em>
                          </button>
                        ))}
                      </div>
                      <div className="cn-head">Quick panels</div>
                      <div className="tst-panels">
                        {(catalogue?.panels || []).map((p) => (
                          <button
                            key={p.key}
                            type="button"
                            className={`tst-panel${isPanelPicked(p) ? " on" : ""}`}
                            onClick={() => togglePanel(p)}
                          >
                            <strong>
                              <Ico as={PANEL_ICONS[p.key] || ClipboardList} /> {p.label}
                            </strong>
                            <em>{p.tests.join(" · ")}</em>
                            <span>{p.tests.length} tests</span>
                          </button>
                        ))}
                      </div>
                      <div className="cn-head tst-head">
                        {searchingTests
                          ? "Matching tests"
                          : showAllTests
                            ? "All tests"
                            : "Most used tests"}
                        {!searchingTests && (
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => setShowAllTests((v) => !v)}
                          >
                            {showAllTests
                              ? "Show most used only"
                              : `Show all ${testCatalog.length}`}
                          </button>
                        )}
                      </div>
                      <div className="tst-heard">
                        <input
                          ref={testFilterRef}
                          type="search"
                          className="cp-inp tst-filter"
                          value={testFilter}
                          placeholder="Search tests by name or purpose — e.g. TSH, kidney, lipid"
                          aria-label="Search tests"
                          onChange={(e) => setTestFilter(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setTestFilter("");
                          }}
                        />
                        {testFilter && (
                          <span className="tst-count" aria-live="polite">
                            {searchingTests
                              ? `${visibleTests.length} of ${testCatalog.length} tests`
                              : `Type at least ${MIN_SEARCH_LENGTH} characters to search`}
                          </span>
                        )}
                        {testFilter && (
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => setTestFilter("")}
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      {(() => {
                        const typed = testFilter.trim();
                        const known = [...testCatalog, ...custom].some(
                          (t) => t.name.toLowerCase() === typed.toLowerCase(),
                        );
                        if (typed.length < 2 || known) return null;
                        return (
                          <div className="tst-new">
                            <span>
                              “{typed}” is not in the list — order it for this patient only?
                            </span>
                            <button
                              type="button"
                              className="btn-sm on"
                              onClick={() => {
                                setCustom((prev) => [...prev, { name: typed, price: 0 }]);
                                setPicked((prev) => [...new Set([...prev, typed])]);
                                setTestFilter("");
                              }}
                            >
                              <Ico as={Plus} /> Add for this patient
                            </button>
                          </div>
                        );
                      })()}
                      {custom.length > 0 && (
                        <div className="tst-customlist">
                          {custom.map((t) => (
                            <span key={t.name} className="tst-custom">
                              {t.name}
                              <button
                                type="button"
                                aria-label={`Remove ${t.name}`}
                                onClick={() => {
                                  setCustom((prev) => prev.filter((c) => c.name !== t.name));
                                  setPicked((prev) => prev.filter((n) => n !== t.name));
                                }}
                              >
                                <Ico as={X} size={12} />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="tst-list">
                        {visibleTests.map((t) => {
                          const dup = alreadyOrdered.has(t.name);
                          return (
                            <button
                              key={t.name}
                              type="button"
                              disabled={dup}
                              title={dup ? "Already ordered and not yet collected" : undefined}
                              className={`tst-chip${dup ? " done" : picked.includes(t.name) ? " on" : ""}`}
                              onClick={() => toggleTest(t.name)}
                            >
                              <span className="tst-name">
                                {t.name}
                                {dup && <Ico as={Check} size={12} />}
                              </span>
                              {t.gloss && <span className="tst-gloss">{t.gloss}</span>}
                              {dup && <span className="tst-price">ordered</span>}
                              {!dup && <TodayTag today={t.today} />}
                            </button>
                          );
                        })}
                        {searchingTests && visibleTests.length === 0 && (
                          <div className="cn-empty">No test matches “{testFilter.trim()}”.</div>
                        )}
                      </div>
                      {picked.length > 0 && (
                        <TeamNoteInput value={teamNote} onChange={setTeamNote} />
                      )}
                      <RepeatOrderWarning names={picked} catalog={testCatalog} urgency={urgency} />
                      {picked.length > 0 && (
                        <div className="tst-bar">
                          <span>
                            <strong>{picked.length} tests</strong> ·{" "}
                            {urgency === "today"
                              ? "goes to reception now"
                              : `saved for ${urgency.replace("_", " ")}`}
                          </span>
                          <button
                            type="button"
                            className="btn-sm on"
                            disabled={busy}
                            onClick={() => {
                              setConfirmTestsError(null);
                              setConfirmingTests(true);
                            }}
                          >
                            <Ico as={Check} /> Confirm
                          </button>
                        </div>
                      )}
                      <TestOrderDialog
                        open={confirmingTests && picked.length > 0}
                        patient={{ name: patient.name, fileNo: patient.fileNo }}
                        tests={picked}
                        urgency={urgency}
                        nextVisitDate={patient.nextVisitDate}
                        busy={orderTests.isPending}
                        error={confirmTestsError}
                        onUrgency={setUrgency}
                        onConfirm={confirmTests}
                        onCancel={() => setConfirmingTests(false)}
                      />
                      <OrderedTests
                        orders={patient.orders}
                        readOnly={!!viewOnly}
                        removeTest={removeTest}
                        saveNote={saveNote}
                        reschedule={reschedule}
                        onToast={showToast}
                        patient={{ name: patient.name, fileNo: patient.fileNo }}
                        nextVisitDate={patient.nextVisitDate}
                        freshIds={freshOrderIds}
                        autoSaveMs={AUTOSAVE_MS}
                      />
                    </div>

                    <div className="dp-sec">
                      <SectionTitle icon={Syringe}>Procedures</SectionTitle>
                      <OrderedServicesPanel
                        station="mo"
                        visitId={activeId}
                        hidePrices
                        onToast={showToast}
                      />
                    </div>
                  </fieldset>
                </div>
              </div>

              {!viewOnly && patient.edit?.editingMine && (
                <ConsultEditBar
                  visitId={activeId}
                  station="mo"
                  onBeforeSave={dx.save}
                  onToast={showToast}
                  needsNextVisit={!patient.edit.nextVisit?.date}
                  consult={{
                    name: patient.name,
                    fileNo: patient.fileNo,
                    statusLabel: STATUS_LABEL[patient.status] || patient.status,
                  }}
                />
              )}

              <div className="mo-actions" hidden={!!viewOnly}>
                {workable && (
                  <>
                    <button
                      type="button"
                      className="st-btn st-btn-g"
                      disabled={saving || busy}
                      onClick={() => saveWorkup()}
                    >
                      <Ico as={Save} /> {saving ? "Saving…" : "Save"}
                    </button>
                    <span className="mo-close-note" role="status">
                      {unsaved
                        ? "Unsaved changes"
                        : patient.draftSavedAt
                          ? `Saved ${clock(patient.draftSavedAt)}`
                          : ""}
                    </span>
                  </>
                )}
                {acts.showHandOver && patient.status === "with_sd" && (
                  <button
                    type="button"
                    className="st-btn st-btn-tl"
                    disabled={busy}
                    onClick={handOver}
                  >
                    <Ico as={Send} /> Ready for the doctor
                  </button>
                )}
                <button
                  type="button"
                  className="st-btn st-btn-grn"
                  disabled={busy || acts.closeDisabled || !patient.canWork || !rxReady}
                  title={acts.closeDisabled ? acts.note : undefined}
                  onClick={() =>
                    setConfirm(
                      withNotes(
                        chiefName
                          ? {
                              key: "close",
                              title: `Finalize ${patient.name}'s prescription?`,
                              body: `It is written now under ${chiefName} and ${patient.name} (${patient.fileNo}) goes to the Prescription Explain desk, then the pharmacy. Changes after this need Edit medicines.`,
                              confirmLabel: "Finalize",
                              tone: "grn",
                              onConfirm: () => closePatient(),
                            }
                          : {
                              key: "close",
                              title: `Close ${patient.name} without the doctor?`,
                              body: "Their prescription is written now and they go to the Prescription Explain desk, then the pharmacy. No consultant will see them today.",
                              confirmLabel: "Close — no doctor needed",
                              tone: "grn",
                              onConfirm: () => closePatient(),
                            },
                        [
                          vitalsOpenNote(patient),
                          testsOpenNote(patient),
                          dx.dirty && "Your diagnosis changes are saved first.",
                          dx.removing.length > 0 &&
                            `Removed from the diagnosis list: ${dx.removing.join(", ")}.`,
                          historyUnsaved && HISTORY_NOT_SAVED,
                        ],
                      ),
                    )
                  }
                >
                  <Ico as={CircleCheck} />
                  {chiefName ? "Finalize prescription" : "Close — no doctor needed"}
                </button>
                {patient.canWork && (
                  <RxPreviewButton
                    key={activeId}
                    visitId={activeId}
                    patient={patient}
                    canFinalize
                    unsent={unsentEntries({
                      picked,
                      tableUnsaved: !!pendingParams,
                      historyUnsaved,
                      unwrittenDiagnoses: dx.missing,
                    })}
                    onBeforeOpen={prepareRxPreview}
                    className="st-btn st-btn-g"
                    disabled={saving || busy}
                    onToast={showToast}
                  />
                )}
                <PrintRxButton
                  visitId={activeId}
                  doctor="chief"
                  patientName={patient.name}
                  className="st-btn st-btn-ghost"
                  onToast={showToast}
                />
                {acts.note && <span className="mo-close-note">{acts.note}</span>}
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title}
        body={confirm?.body}
        confirmLabel={confirm?.confirmLabel}
        cancelLabel={confirm?.cancelLabel}
        tone={confirm?.tone}
        onConfirm={confirm?.onConfirm}
        onClose={() => setConfirm(null)}
      />

      {toast && (
        <div className="toast show" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
