import { errorText } from "../../lib/errorText";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ban,
  Check,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDot,
  HeartPulse,
  Hourglass,
  Layers,
  List,
  Mic,
  Pause,
  Plus,
  Scale,
  ShieldAlert,
  Timer,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  useVitalsQueue,
  useVitalsPatient,
  useSaveVitals,
  useStartVitals,
  useReleaseVitals,
  useSaveAllergy,
  useSkipVitals,
} from "../../queries/hooks/useGiniflowVitals";
import {
  useGiniflowPauseVisit,
  useGiniflowResumeVisit,
} from "../../queries/hooks/useGiniflowQueue";
import { useVoiceVitals } from "../../hooks/useVoiceVitals";
import useFieldNavigation from "../../hooks/useFieldNavigation";
import { SPOKEN_EXAMPLE, flagLargeChanges } from "../../../shared/giniflowVitalsSpeech";
import {
  hasNotStarted,
  pauseReasonLabel,
  isResting,
  VITALS_REST_MINUTES,
} from "../../../shared/giniflowStatus";
import { useTick, minutesSince, budgetColour } from "../../lib/giniflowTime";
import {
  ALLERGY_OPTIONS,
  parseAllergyNote,
  formatAllergyNote,
} from "../../../shared/giniflowAllergy";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import StationBar from "../../components/giniflow/StationBar";
import "../../styles/giniflow-station.css";
import "../../components/giniflow/lab/labRoom.css";
import "./VitalsStationPage.css";
import StationDateFilter, {
  StationPastDayBanner,
  onDay,
} from "../../components/giniflow/StationDateFilter";
import useStationDate from "../../hooks/useStationDate";
import StationNotice from "../../components/giniflow/StationNotice";
import StabilityChip from "../../components/giniflow/StabilityChip";
import RecentConsultChip from "../../components/giniflow/RecentConsultChip";
import BreakButton from "../../components/giniflow/BreakButton";
import Ico from "../../components/giniflow/Ico";
import StationTilesToggle from "../../components/giniflow/StationTilesToggle";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import { Tile } from "../../components/giniflow/lab/LabStageTiles";
import LabStepTrack from "../../components/giniflow/lab/LabStepTrack";
import { journeySteps } from "../../components/giniflow/mo/moDisplay";
import { CHAIN } from "../../../shared/giniflowStatus";
import SearchBox from "../../components/ui/SearchBox";
import ListResizer, { useListWidth } from "../../components/ui/ListResizer";
import LoadingRows from "../../components/giniflow/LoadingRows";
import VitalsForm, {
  VITAL_BOUNDS,
  num,
  outOfRange,
} from "../../components/giniflow/vitals/VitalsForm";
import { initials } from "../../components/giniflow/lab/labDisplay";
import { longDay } from "../../components/billing/counter/CounterDate";
import TextArea from "../../components/ui/TextArea.jsx";

const LIST_WIDTH = { min: 240, max: 560, initial: 370, key: "giniflow.vitals.listWidth" };

const CATEGORY_BADGE = {
  worse_out_of_range: { cls: "b-red", label: "HbA1c: Red", tag: "HbA1c", Icon: Circle },
  worse_in_range: { cls: "b-amb", label: "HbA1c: Amber", tag: "HbA1c", Icon: Circle },
  getting_better: { cls: "b-amb", label: "HbA1c: Getting better", Icon: Circle },
  in_control: { cls: "b-grn", label: "HbA1c: Green", tag: "HbA1c", Icon: CircleCheck },
  no_reports: { cls: "b-blu", label: "HbA1c: No reports", Icon: Circle },
};

const ALLERGY_ICON = { not_known: TriangleAlert, none_known: Check, known: Ban };

const ARROW_STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

const KEYBOARD_STOPS = {
  stops: ".allergy-opt, #allergy-note, .vitals-grid input, .rc-btn, .db-btn",
  end: ".db-btn",
  invalid: ".vitals-grid input.bad",
};

const EMPTY = {
  weight: "",
  height: "",
  bpSys: "",
  bpDia: "",
  bpStandingSys: "",
  bpStandingDia: "",
  waist: "",
  bodyFat: "",
  pulse: "",
  spo2: "",
  temp: "",
};

const FIELD_LABEL = {
  weight: "weight",
  height: "height",
  bp: "BP",
  bpStanding: "standing BP",
  bpSys: "BP",
  bpDia: "BP",
  bpStandingSys: "standing BP",
  bpStandingDia: "standing BP",
  waist: "waist",
  bodyFat: "body fat",
  pulse: "pulse",
  spo2: "SpO2",
  temp: "temperature",
};

// "weight and BP", not "weight, bpSys, bpDia" — and never a bare list ending in
// a comma.
const nameList = (fields) => {
  const names = [...new Set(fields.map((f) => FIELD_LABEL[f] || f))];
  if (names.length <= 1) return names[0] || "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

// Height rarely changes and temperature is not always taken, so neither is
// treated as a gap worth chasing out loud.
const EXPECTED_SPOKEN = ["weight", "bpSys", "bpDia", "pulse", "spo2"];

const countdown = (until, now) => {
  const seconds = Math.max(0, Math.ceil((new Date(until).getTime() - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const PRIORITY_CHIP = {
  urgent: { cls: "pri-urgent", label: "Urgent", Icon: CircleAlert },
  high: { cls: "pri-high", label: "High", Icon: ArrowUp },
};

const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Kolkata",
      })
    : null;

// The screen top to bottom, in the order the station reads it. Several staff
// work this station at once, so "at the station" is a group rather than a
// single "Now" row — each colleague has their own patient in front of them.
// `short` is the filter chip's label. The headings below keep the full wording;
// the chips have to fit one line of a narrow column, and "Finished and left 47"
// alone eats half of it.
const SECTIONS = [
  {
    key: "atStation",
    icon: CircleDot,
    short: "At station",
    title: "At the station",
    sub: "being seen now",
  },
  { key: "waiting", icon: Hourglass, short: "Waiting", title: "Waiting", sub: "ready to call" },
  {
    key: "onBreak",
    icon: Pause,
    short: "On break",
    title: "On break",
    sub: "tap when they are back",
  },
  { key: "held", icon: Ban, short: "Held", title: "Held", sub: "cannot be called" },
  {
    key: "moved",
    icon: ArrowRight,
    short: "Done",
    title: "Vitals done",
    sub: "still on the floor",
    done: true,
  },
  {
    key: "exited",
    icon: CircleCheck,
    short: "Exited",
    title: "Finished and left",
    sub: "",
    done: true,
  },
];

function Avatar({ name, large = false }) {
  return (
    <span className={`v-av${large ? " v-av--lg" : ""}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

function PaneEmpty({ icon, title, children }) {
  return (
    <div className="sd-empty">
      <div className="v-empty">
        <span className="v-empty__icon">
          <Ico as={icon} size={22} />
        </span>
        <p className="v-empty__title">{title}</p>
        {children && <p className="v-empty__text">{children}</p>}
      </div>
    </div>
  );
}

// A patient the station can act on: at the station, or waiting to be called.
function QueueRow({ q, active, now, onPick }) {
  const waited = minutesSince(q.statusSince, now) ?? q.waitMinutes ?? 0;
  const tone = budgetColour(waited, q.waitBudget);
  const chip = PRIORITY_CHIP[q.priority];
  const category = CATEGORY_BADGE[q.category];
  const resting = isResting(q.restUntil, now);
  return (
    <button
      type="button"
      className={`sq-item${active ? " active" : ""}${chip ? ` ${chip.cls}` : ""}${
        resting ? " is-readonly" : ""
      }`}
      disabled={resting}
      aria-label={
        resting
          ? `${q.name}, resting before BP, ready in ${countdown(q.restUntil, now)}`
          : undefined
      }
      onClick={() => onPick(q.visitId)}
    >
      <Avatar name={q.name} />
      <div className="si-slot">{q.slot}</div>
      <div className="si-name">{q.name}</div>
      <div className="si-meta">
        {q.age}
        {(q.sex || "")[0] || ""} · {q.fileNo} · Visit {q.visitNumber}
      </div>
      <div className="si-tags">
        {category && (
          <span className={`badge ${category.cls}`} title={category.label}>
            <Ico as={category.Icon} size={11} /> {category.tag || category.label}
            {category.tag && <span className="sr-only"> — {category.label}</span>}
          </span>
        )}
        <RecentConsultChip recent={q.recentConsult} />
        {chip && (
          <span className={`si-pri ${chip.cls}`}>
            <Ico as={chip.Icon} size={12} /> {chip.label}
          </span>
        )}
      </div>
      {/* The wait is what the station can act on, so it reads before the
          biomarkers, and the words say which clock it is: time at the station
          once they have sat down, time queueing until then. */}
      <div className="si-wait">
        {resting ? (
          <span className="si-tmr si-tmr-rest">Rest {countdown(q.restUntil, now)} left</span>
        ) : (
          <span className={`si-tmr si-tmr-${tone}`}>
            <Ico as={Timer} size={12} /> {waited}m{" "}
            {q.status === "with_vitals" ? "at vitals" : "waiting"}
          </span>
        )}
        {q.checkedInAt && <span className="si-since">in since {clock(q.checkedInAt)}</span>}
      </div>
      {q.priorityReason && (
        <div className="si-reason">
          <Ico as={CircleAlert} size={12} /> {q.priorityReason}
        </div>
      )}
      {q.bios?.length > 0 && (
        <div className="si-bios">
          {q.bios.map((b) => (
            <span key={b.label} className={`sbio sbio-${b.tone}`}>
              {b.label}
            </span>
          ))}
        </div>
      )}
    </button>
  );
}

function BreakRow({ b, active, onPick }) {
  return (
    <button
      type="button"
      className={`sq-done${active ? " active" : ""}`}
      onClick={() => onPick(b.visitId)}
    >
      <Avatar name={b.name} />
      <div className="si-name">{b.name}</div>
      <div className="si-meta">
        {b.age}
        {(b.sex || "")[0] || ""} · {b.fileNo}
      </div>
      <div className="si-nowat">
        <Ico as={Pause} size={12} /> {pauseReasonLabel(b.pausedReason) || "On break"} · left{" "}
        {clock(b.pausedAt)}
      </div>
    </button>
  );
}

// A patient whose vitals are recorded. Tapping reopens the reading — saveVitals
// stores a correction without walking them back through the chain, so this
// needs no new write path.
function DoneRow({ d, active, onPick }) {
  return (
    <button
      type="button"
      className={`sq-done${active ? " active" : ""}`}
      onClick={() => onPick(d.visitId)}
    >
      <Avatar name={d.name} />
      <div className="si-name">{d.name}</div>
      <div className="si-meta">
        {d.age}
        {(d.sex || "")[0] || ""} · {d.fileNo}
      </div>
      {d.notTakenReason ? (
        <div className="si-meta">
          {clock(d.recordedAt)} · <span className="si-na">Vitals NA</span> · {d.notTakenReason}
        </div>
      ) : (
        <div className="si-meta">
          {clock(d.recordedAt)} · {d.bp ? `BP ${d.bp}` : "BP —"}
          {d.weight ? ` · ${d.weight} kg` : ""}
        </div>
      )}
      {CHAIN.includes(d.status) ? (
        <LabStepTrack steps={journeySteps(d.status)} label="Visit progress" bar />
      ) : (
        <div className="si-nowat">now: {d.nowAt}</div>
      )}
    </button>
  );
}

export default function VitalsStationPage() {
  const [selected, setSelected] = useState(null);
  const [listWidth, setListWidth] = useListWidth(LIST_WIDTH);
  const [form, setForm] = useState(EMPTY);
  const [toast, setToast] = useState("");
  const [spokeAnything, setSpokeAnything] = useState(false);
  const [rechecked, setRechecked] = useState(false);
  const [search, setSearch] = useState("");
  // The search now costs a round trip, so it waits for a pause in typing
  // instead of querying on every keystroke. Same 250ms the lab station uses.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  // The two history groups start closed: they are a record of work already
  // done, and on a full day they are the longest lists on the screen. The two
  // groups the station acts on must not sit below fifty rows of history.
  const [collapsed, setCollapsed] = useState(() => new Set(["moved", "exited"]));
  // Which group the queue is narrowed to. "all" keeps the stacked sections the
  // station has always had; picking one shows that group alone, expanded, so a
  // filter never lands the user on a collapsed heading with nothing under it.
  const [filter, setFilter] = useState("all");
  const [tilesShown, setTilesShown] = useState(false);
  const [mobileView, setMobileView] = useState("list");
  const toastTimer = useRef(null);
  const detailRef = useRef(null);
  const focusedStage = useRef(null);
  const keys = useFieldNavigation(detailRef, KEYBOARD_STOPS);
  const { focusFirst } = keys;

  const toggleGroup = (key) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const now = useTick();
  const { date, setDate, today } = useStationDate();
  const {
    data: queueData,
    isLoading,
    isError,
    error,
    refetch,
  } = useVitalsQueue(date, filter, debouncedSearch);
  useGiniflowLive({ date: queueData?.date });
  const saveVitals = useSaveVitals();
  const saveAllergy = useSaveAllergy();
  const [allergy, setAllergy] = useState({ status: "not_known", list: [], draft: "" });
  const startVitals = useStartVitals();
  const releaseVitals = useReleaseVitals();
  const skipVitals = useSkipVitals();
  const pauseVisit = useGiniflowPauseVisit();
  const resumeVisit = useGiniflowResumeVisit();
  const breakBusy = pauseVisit.isPending || resumeVisit.isPending || startVitals.isPending;
  const [naOpen, setNaOpen] = useState(false);
  const [naReason, setNaReason] = useState("");

  // Both the search and the group filter are applied by the server, so these
  // are the rows as sent. `term` is kept only for the wording of the empty
  // state, which has to name what was searched for.
  const term = search.trim().toLowerCase();

  const atStation = queueData?.atStation || [];
  const waitingList = queueData?.waiting || [];
  const onBreak = queueData?.onBreak || [];
  const held = queueData?.held || [];
  const moved = queueData?.moved || [];
  const exited = queueData?.exited || [];
  // Everyone the station can claim out of what came back. The search and the
  // group filter are both applied by the server now, so this is the searched
  // set rather than the whole day — the pane opens on the first patient the
  // station is actually looking at, and on a done-only filter it opens on none.
  const queue = [...atStation, ...waitingList, ...onBreak];
  const sectionRows = { atStation, waiting: waitingList, onBreak, held, moved, exited };
  // Counts come from the server, whole-day and search-aware, so a chip says how
  // many of the searched-for patients are in that group — never the returned
  // array lengths, which hold one group once a filter is on.
  const counts = queueData?.counts || {};
  const countOf = (key) => counts[key] ?? sectionRows[key].length;
  const totalShown = Object.keys(sectionRows).reduce((n, k) => n + countOf(k), 0);

  // Derived, not set in an effect: the screen opens on whoever is at the station
  // with no click and no flash of the empty state.
  const activeVisitId =
    selected ??
    [...atStation, ...waitingList.filter((q) => !isResting(q.restUntil, now))][0]?.visitId ??
    null;
  // A patient reopened from the done list has already left the station, and
  // saveVitals will store the correction without moving them. The bar must say
  // that rather than promising to send them on again.
  const correcting = !!activeVisitId && !queue.some((q) => q.visitId === activeVisitId);
  const {
    data: patient,
    isLoading: patientLoading,
    isError: patientFailed,
    refetch: refetchPatient,
  } = useVitalsPatient(activeVisitId);
  const activeRow = queue.find((q) => q.visitId === activeVisitId);
  const restingNow = !!patient && isResting(patient.restUntil, now);

  // A different patient means a fresh form — never carry one patient's numbers
  // onto another's record.
  useEffect(() => {
    if (!patient) return;
    const r = patient.recorded;
    setForm(
      r
        ? {
            weight: r.weight ?? "",
            height: r.height ?? "",
            bpSys: r.bp_sys ?? "",
            bpDia: r.bp_dia ?? "",
            bpStandingSys: r.bp_standing_sys ?? "",
            bpStandingDia: r.bp_standing_dia ?? "",
            waist: r.waist ?? "",
            bodyFat: r.body_fat ?? "",
            pulse: r.pulse ?? "",
            spo2: r.spo2 ?? "",
            temp: r.temp ?? "",
          }
        : { ...EMPTY, height: patient.lastVisit?.height ?? "" },
    );
    setSpokeAnything(false);
    setRechecked(false);
  }, [patient?.visitId, patient?.recorded, patient?.lastVisit?.height]);

  // Keyed on the visit alone: a background refetch must not wipe an answer the
  // nurse has picked but not yet saved.
  useEffect(() => {
    setAllergy({
      status: patient?.allergyStatus || "not_known",
      list: parseAllergyNote(patient?.allergyNote),
      draft: "",
    });
    setNaOpen(false);
    setNaReason("");
  }, [patient?.visitId]);

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3000);
  };

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  // Voice fills the fields it heard and leaves the rest alone, so a nurse can
  // speak the four common readings and type the two that vary.
  const voice = useVoiceVitals({
    onFields: (values) => {
      setForm((f) => {
        const next = { ...f };
        for (const [k, v] of Object.entries(values)) next[k] = String(v);
        return next;
      });
      setSpokeAnything(true);
    },
  });

  const last = patient?.lastVisit;
  const selectedId = activeVisitId;

  // What voice heard but the form still lacks — recomputed from the form, so
  // typing a missing value makes the prompt disappear.
  const stillMissing = voice.result
    ? EXPECTED_SPOKEN.filter((f) => form[f] === "" || form[f] === null || form[f] === undefined)
    : [];

  // A reading can be plausible and still wrong. Flag anything that has moved a
  // long way since the last visit and make the nurse acknowledge it.
  const changeFlags = flagLargeChanges(
    Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === "" ? null : Number(v)])),
    last,
  );

  const invalid = Object.keys(VITAL_BOUNDS).filter((f) => form[f] !== "" && outOfRange(f, form[f]));
  const anyEntered = Object.values(form).some((v) => v !== "");
  const needsRecheck = changeFlags.length > 0 && !rechecked;
  const notCalled = !!activeRow && (activeRow.status !== "with_vitals" || !!activeRow.pausedAt);
  const canSave =
    !notCalled && anyEntered && invalid.length === 0 && !needsRecheck && !saveVitals.isPending;

  useEffect(() => {
    if (!patient || restingNow || naOpen) return;
    const stage = `${patient.visitId}:${notCalled}`;
    if (focusedStage.current === stage || document.activeElement?.type === "search") return;
    const allergyUnasked = (patient.allergyStatus || "not_known") === "not_known";
    const target = notCalled
      ? ".db-btn"
      : allergyUnasked
        ? ".allergy-opt:first-child"
        : ".vitals-grid input";
    if (focusFirst(target)) focusedStage.current = stage;
  }, [patient?.visitId, patient?.allergyStatus, restingNow, naOpen, notCalled, focusFirst]);

  const onAllergyKey = (e, index) => {
    const step = ARROW_STEP[e.key];
    if (step) {
      e.preventDefault();
      const next = (index + step + ALLERGY_OPTIONS.length) % ALLERGY_OPTIONS.length;
      setAllergy((a) => ({ ...a, status: ALLERGY_OPTIONS[next].value }));
      e.currentTarget.parentElement.children[next].focus();
      return;
    }
    if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.repeat) return;
    e.preventDefault();
    const button = e.currentTarget;
    setAllergy((a) => ({ ...a, status: ALLERGY_OPTIONS[index].value }));
    requestAnimationFrame(() => keys.move(button));
  };

  const toggleRechecked = () => {
    setRechecked((r) => !r);
    if (!rechecked) requestAnimationFrame(() => focusFirst(".db-btn:not(:disabled)"));
  };

  // Claiming the station only makes sense for someone still in the queue.
  // Tapping a patient in the done list opens their reading for correction — it
  // must not walk them back to "at vitals" from wherever they have got to.
  const pick = (visitId) => {
    if (!queue.some((q) => q.visitId === visitId)) {
      setSelected(visitId);
      setMobileView("detail");
      return;
    }
    // Selection follows the claim rather than leading it: when the station is
    // already holding someone the claim is refused, and the panel must stay on
    // the patient in the chair instead of opening a form for one who is not.
    startVitals.mutate(visitId, {
      onSuccess: () => {
        setSelected(visitId);
        setMobileView("detail");
      },
      onError: (e) => showToast(e?.response?.data?.error || "Could not start this patient"),
    });
  };

  const toggleBreak = (visit) => {
    const { visitId, name, status, pausedAt } = visit;
    const fresh = hasNotStarted(status);
    if (pausedAt && !fresh) return pick(visitId);
    const onError = (e) =>
      showToast(e?.response?.data?.error || "Could not record that — nothing changed");
    if (pausedAt)
      return resumeVisit.mutate(
        { visitId },
        {
          onSuccess: () => showToast(`${name} is back in the vitals queue`),
          onError,
        },
      );
    return pauseVisit.mutate(
      { visitId },
      {
        onSuccess: () => {
          if (visitId === activeVisitId) {
            setSelected(null);
            setMobileView("list");
          }
          showToast(
            fresh
              ? `${name} stopped — their clock restarts when they return`
              : `${name} paused — their clocks are held until they are back`,
          );
        },
        onError,
      },
    );
  };

  const sendBackToQueue = () => {
    const name = patient?.name?.split(" ")[0] || "Patient";
    releaseVitals.mutate(selectedId, {
      onSuccess: () => {
        setSelected(null);
        setMobileView("list");
        showToast(`${name} sent back to the queue`);
      },
      onError: (e) => showToast(e?.response?.data?.error || "Could not send them back"),
    });
  };

  const allergyList = () => {
    const typed = allergy.draft.trim();
    if (!typed || allergy.list.some((x) => x.toLowerCase() === typed.toLowerCase()))
      return allergy.list;
    return [...allergy.list, typed];
  };

  const addAllergy = () => {
    const list = allergyList();
    if (formatAllergyNote(list).length > 300)
      return showToast("That is more than the allergy field holds — shorten the names");
    setAllergy((a) => ({ ...a, list, draft: "" }));
  };

  const submit = async () => {
    // A name typed but not added is still an answer the nurse gave.
    const list = allergyList();
    if (allergy.status === "known" && !list.length)
      return showToast("Name the allergy before saving");

    const note = formatAllergyNote(list);
    const allergyChanged =
      allergy.status !== (patient?.allergyStatus || "not_known") ||
      (allergy.status === "known" && note !== (patient?.allergyNote || ""));
    if (allergyChanged) {
      try {
        await saveAllergy.mutateAsync({
          visitId: selectedId,
          status: allergy.status,
          note: allergy.status === "known" ? note : null,
        });
      } catch (e) {
        return showToast(e?.response?.data?.error || "Could not save the allergy answer");
      }
    }

    saveVitals.mutate(
      {
        visitId: selectedId,
        weight: num(form.weight),
        height: num(form.height),
        bpSys: num(form.bpSys),
        bpDia: num(form.bpDia),
        bpStandingSys: num(form.bpStandingSys),
        bpStandingDia: num(form.bpStandingDia),
        waist: num(form.waist),
        bodyFat: num(form.bodyFat),
        pulse: num(form.pulse),
        spo2: num(form.spo2),
        temp: num(form.temp),
        source: spokeAnything ? "voice" : "manual",
      },
      {
        onSuccess: (saved) => {
          const who = patient?.name?.split(" ")[0] || "Patient";
          showToast(
            saved?.movedTo === "ready_for_doctor"
              ? `${who} moved to the consultant's queue — no Chief Endocrinologist step in their plan`
              : `${who} moved to the Chief Endocrinologist queue`,
          );
          // Auto-advance to the next patient, as the prototype does.
          const next = queue.find((q) => q.visitId !== selectedId);
          setSelected(next ? next.visitId : null);
          setMobileView("list");
        },
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not save — nothing was recorded"),
      },
    );
  };

  const closeWithoutVitals = () => {
    const reason = naReason.trim();
    if (reason.length < 3) return showToast("Write a remark before closing without vitals");
    const who = patient?.name?.split(" ")[0] || "Patient";
    skipVitals.mutate(
      { visitId: selectedId, reason },
      {
        onSuccess: (res) => {
          showToast(
            res?.movedTo === "ready_for_doctor"
              ? `${who} closed with vitals NA — moved to the consultant's queue`
              : `${who} closed with vitals NA — moved to the Chief Endocrinologist queue`,
          );
          const next = queue.find((q) => q.visitId !== selectedId);
          setSelected(next ? next.visitId : null);
          setMobileView("list");
        },
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not close — nothing was changed"),
      },
    );
  };

  const badge = CATEGORY_BADGE[patient?.category] || null;

  return (
    <div className="gf vitals-room">
      <StationNotice station="vitals" />
      <StationBar
        icon={<Ico as={Scale} size={16} />}
        title="Vitals Station"
        sub={longDay(date || today)}
        failed={isError}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label={`Search patients ${onDay(date)}`}
              placeholder="Name or file no…"
              alwaysOpen
            />
            <StationDateFilter date={date} today={today} onDate={setDate} inline />
          </>
        }
      >
        <StationTilesToggle
          open={tilesShown}
          onToggle={() => {
            if (tilesShown) setFilter("all");
            setTilesShown(!tilesShown);
          }}
          controls="vitals-tiles"
        />
      </StationBar>
      <StationPastDayBanner date={date} onToday={() => setDate("")} />

      {tilesShown && (
        <div id="vitals-tiles" className="lab-queue v-tiles">
          <div className="stats lab-tiles" role="group" aria-label="Filter the queue">
            <Tile
              ready={!!queueData}
              loading={isLoading}
              icon={Layers}
              tone="all"
              value={totalShown}
              label="All patients"
              sub="every stage"
              pressed={filter === "all"}
              onPress={() => setFilter("all")}
            />
            {SECTIONS.map((g) => (
              <Tile
                key={g.key}
                ready={!!queueData}
                loading={isLoading}
                icon={g.icon}
                tone={g.key}
                value={countOf(g.key)}
                label={g.title}
                sub={g.sub}
                pressed={filter === g.key}
                onPress={() => setFilter(filter === g.key ? "all" : g.key)}
              />
            ))}
          </div>
        </div>
      )}

      <div
        className={`station-layout ld-layout${mobileView === "detail" ? " is-detail" : ""}`}
        style={{ "--v-list": `${listWidth}px` }}
      >
        <div className="squeue lab-queue v-list">
          {isLoading && (
            <div className="lab-stage">
              <LoadingRows page label="Loading the vitals queue" rows={6} />
            </div>
          )}
          {isError && !queueData && (
            <LabEmpty
              icon={TriangleAlert}
              title="Unable to load the vitals queue"
              action={{ label: "Try again", onClick: () => refetch() }}
            >
              {errorText(error)}
            </LabEmpty>
          )}
          {!!queueData && totalShown === 0 && (
            <LabEmpty
              icon={Hourglass}
              title={term ? "No patients match" : "No patients in the queue"}
              action={term ? { label: "Clear search", onClick: () => setSearch("") } : undefined}
            >
              {term
                ? `Nobody matches “${search.trim()}”.`
                : `Nobody at this station ${onDay(date)}.`}
            </LabEmpty>
          )}
          {/* A search can empty the group the filter is pinned to while other
              groups still have hits. Without this the list renders nothing and
              reads as broken rather than as an empty filter. */}
          {!isLoading && totalShown > 0 && filter !== "all" && !sectionRows[filter]?.length && (
            <LabEmpty
              icon={Hourglass}
              title={`Nobody in ${SECTIONS.find((g) => g.key === filter)?.title || "this group"}`}
              action={{ label: "Show all", onClick: () => setFilter("all") }}
            >
              {term ? `No one in this group matches “${search.trim()}”.` : undefined}
            </LabEmpty>
          )}

          {SECTIONS.map((g) => {
            const rows = sectionRows[g.key];
            if (!rows.length || (filter !== "all" && filter !== g.key)) return null;
            // A search that matches inside a closed group would hide its own
            // results, so searching opens every group that has a hit. A group
            // picked from the filter row is the only thing on screen, so it is
            // always open too.
            const open = !!term || filter === g.key || !collapsed.has(g.key);
            return (
              <LabSection
                key={g.key}
                icon={g.icon}
                tone={g.key}
                title={
                  <>
                    {g.title}
                    {g.sub && <span className="v-group__sub">{g.sub}</span>}
                  </>
                }
                count={countOf(g.key)}
                open={open}
                onToggle={term || filter === g.key ? null : () => toggleGroup(g.key)}
              >
                <div>
                  {g.key === "held"
                    ? rows.map((h) => (
                        <div className="sq-held" key={h.visitId}>
                          <Avatar name={h.name} />
                          <div className="si-name">{h.name}</div>
                          <div className="si-meta">
                            {h.age}
                            {(h.sex || "")[0] || ""} · {h.fileNo}
                          </div>
                          <div className="si-reason">
                            <Ico as={Ban} size={12} /> {h.blockedReason || "On hold"}
                          </div>
                        </div>
                      ))
                    : g.key === "onBreak"
                      ? rows.map((b) => (
                          <div className="v-row v-row--break" key={b.visitId}>
                            <BreakRow b={b} active={b.visitId === activeVisitId} onPick={pick} />
                            {!date && (
                              <BreakButton
                                visit={b}
                                className="st-btn st-btn-grn v-row__act"
                                disabled={breakBusy}
                                onToggle={toggleBreak}
                              />
                            )}
                          </div>
                        ))
                      : g.done
                        ? rows.map((d) => (
                            <DoneRow
                              key={`${d.visitId}-${d.recordedAt}`}
                              d={d}
                              active={d.visitId === activeVisitId}
                              onPick={pick}
                            />
                          ))
                        : rows.map((q) => (
                            <div className="v-row" key={q.visitId}>
                              <QueueRow
                                q={q}
                                now={now}
                                active={q.visitId === activeVisitId}
                                onPick={pick}
                              />
                              {!date && (
                                <BreakButton
                                  visit={q}
                                  iconOnly
                                  className="st-btn st-btn-g v-row__act"
                                  disabled={breakBusy}
                                  onToggle={toggleBreak}
                                />
                              )}
                            </div>
                          ))}
                </div>
              </LabSection>
            );
          })}
        </div>

        <ListResizer width={listWidth} limits={LIST_WIDTH} onChange={setListWidth} />

        <div className="station-detail">
          <div className="sd-mobile-bar">
            <button type="button" className="sd-mobile-back" onClick={() => setMobileView("list")}>
              <Ico as={List} /> Patient list
            </button>
          </div>
          {!patient && patientLoading && (
            <LoadingRows label="Loading the patient" rows={6} className="v-loading" />
          )}
          {!patient && !patientLoading && patientFailed && (
            <PaneEmpty icon={TriangleAlert} title="Unable to load this patient">
              <button type="button" className="sq-clearfilter" onClick={() => refetchPatient()}>
                Try again
              </button>
            </PaneEmpty>
          )}
          {!patient && !patientLoading && !patientFailed && (
            <PaneEmpty icon={HeartPulse} title="No patient selected">
              Choose a patient from the queue to record their vitals.
            </PaneEmpty>
          )}
          {restingNow && (
            <div className="sd-empty" role="status">
              <div>
                <div className="sd-rest-name">
                  {patient.name} · {patient.fileNo}
                </div>
                <div className="sd-rest-clock">Rest {countdown(patient.restUntil, now)} left</div>
                <div>
                  BP is taken after {VITALS_REST_MINUTES} minutes of rest from arrival — ready at{" "}
                  {clock(patient.restUntil)}.
                </div>
              </div>
            </div>
          )}
          {patient && !restingNow && (
            <>
              <div className="sd-header">
                <Avatar name={patient.name} large />
                <div className="sdh-body">
                  <h2 className="sdh-name">{patient.name}</h2>
                  <div className="sdh-meta">
                    {patient.age}
                    {(patient.sex || "")[0] || ""} · {patient.fileNo} · Visit {patient.visitNumber}
                    {clock(patient.checkedInAt)
                      ? ` · Checked in ${clock(patient.checkedInAt)}`
                      : ""}
                  </div>
                </div>
                <div className="sdh-acts">
                  <StabilityChip stability={patient.stability} detail />
                  <RecentConsultChip recent={patient.recentConsult} detail />
                  {badge && (
                    <span className={`badge ${badge.cls}`}>
                      <Ico as={badge.Icon} size={11} /> {badge.label}
                    </span>
                  )}
                  {activeRow && !date && (
                    <BreakButton
                      visit={activeRow}
                      className="tr-back"
                      disabled={breakBusy}
                      onToggle={toggleBreak}
                    />
                  )}
                  {/* The chair holds one patient, so there has to be a way to
                      give it up without recording a reading — the patient who
                      got up, or the wrong row tapped. Only for the patient
                      actually in it: releasing anyone else is refused by
                      releaseVitals, so offering the button to a queued patient
                      only buys a toast saying no. */}
                  {!correcting && patient.status === "with_vitals" && (
                    <button
                      type="button"
                      className="tr-back"
                      onClick={sendBackToQueue}
                      disabled={releaseVitals.isPending}
                    >
                      {releaseVitals.isPending ? (
                        "Sending…"
                      ) : (
                        <>
                          <Ico as={ArrowLeft} /> Back to queue
                        </>
                      )}
                    </button>
                  )}
                  {!correcting && (
                    <button
                      type="button"
                      className={`vna-toggle${naOpen ? " on" : ""}`}
                      aria-expanded={naOpen}
                      aria-controls="vna-panel"
                      onClick={() => setNaOpen((o) => !o)}
                    >
                      Vitals NA
                    </button>
                  )}
                </div>
              </div>

              <div
                className="sd-body"
                ref={detailRef}
                onKeyDown={keys.onKeyDown}
                onWheel={keys.onWheel}
              >
                {!correcting && naOpen && (
                  <div className="vna" id="vna-panel">
                    <label className="vna-title" htmlFor="vna-reason">
                      Close without vitals (NA)
                    </label>
                    <div className="vna-sub">
                      No readings are recorded. {patient.name} moves on to the{" "}
                      {patient.skipsChief ? "consultant's" : "Chief Endocrinologist"} queue with
                      this remark.
                    </div>
                    <TextArea
                      id="vna-reason"
                      className="vf-inp"
                      maxLength={300}
                      placeholder="Remark — e.g. 3-day follow-up, vitals NA in HealthRay"
                      value={naReason}
                      onChange={(e) => setNaReason(e.target.value)}
                      autoFocus
                    />
                    <div className="vna-acts">
                      <button
                        type="button"
                        className="vna-cancel"
                        onClick={() => {
                          setNaOpen(false);
                          setNaReason("");
                        }}
                        disabled={skipVitals.isPending}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="vna-confirm"
                        onClick={closeWithoutVitals}
                        disabled={naReason.trim().length < 3 || skipVitals.isPending}
                      >
                        {skipVitals.isPending ? "Closing…" : "Close with vitals NA"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="voice-bar">
                  <button
                    type="button"
                    className={`voice-pill${voice.listening ? " listening" : ""}`}
                    onClick={voice.toggle}
                    disabled={voice.busy}
                  >
                    {voice.listening ? <span className="voice-dot" /> : <Ico as={Mic} />}{" "}
                    {voice.busy ? "Reading back…" : voice.listening ? "Stop" : "Speak vitals"}
                  </button>
                  <div className="vb-desc">
                    {voice.listening ? (
                      <>
                        <strong>Listening…</strong>{" "}
                        {voice.live
                          ? "say it in one go — the words appear below as you speak."
                          : "say it in one go, then press Stop."}
                      </>
                    ) : (
                      <>
                        <strong>Just say it:</strong> "{SPOKEN_EXAMPLE}" — the fields fill
                        themselves. Check them before pressing Done.
                      </>
                    )}
                  </div>
                </div>

                {/* The live caption: what the recogniser is hearing, right now. A
                    wrong number is visible while the nurse is still speaking,
                    instead of after the form has been filled from it. */}
                {(voice.listening || voice.caption) && (
                  <div className={`caption${voice.listening ? " live" : ""}`}>
                    {voice.listening && <span className="cap-dot" />}
                    <span className="cap-text">
                      {voice.caption ||
                        (voice.live ? "Listening…" : "Recording — press Stop when done")}
                    </span>
                    {!voice.listening && (
                      <button
                        type="button"
                        className="cap-clear"
                        onClick={voice.clear}
                        aria-label="Clear"
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}

                {voice.error && (
                  <div className="voice-note voice-err">
                    <Ico as={TriangleAlert} /> {voice.error}
                  </div>
                )}

                {voice.result && (
                  <div className="voice-note">
                    <div className="vn-detail">
                      {voice.result.filled.length ? (
                        <>
                          Filled <strong>{nameList(voice.result.filled)}</strong>.
                        </>
                      ) : (
                        "No readings recognised — type them instead."
                      )}{" "}
                      {stillMissing.length > 0 && (
                        <>
                          Didn’t catch <strong>{nameList(stillMissing)}</strong> — say it or type
                          it.
                        </>
                      )}
                      {voice.result.rejected.length > 0 && (
                        <>
                          {" "}
                          Ignored{" "}
                          {voice.result.rejected
                            .map((r) => `${FIELD_LABEL[r.field] || r.field} "${r.heard}"`)
                            .join(", ")}{" "}
                          as a mishearing.
                        </>
                      )}
                    </div>
                  </div>
                )}

                {last ? (
                  <div className="last-visit">
                    Last visit:{" "}
                    <strong>
                      {[
                        last.weight != null ? `Weight ${Number(last.weight).toFixed(1)} kg` : null,
                        last.bp_sys && last.bp_dia ? `BP ${last.bp_sys}/${last.bp_dia}` : null,
                        last.pulse != null ? `Pulse ${last.pulse}` : null,
                        last.spo2 != null ? `SpO2 ${last.spo2}%` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "no readings recorded"}
                    </strong>
                  </div>
                ) : (
                  <div className="last-visit">No previous vitals on record for this patient.</div>
                )}

                {/* Asked here because this is the first station that sits the
                    patient down. Recorded against the patient, so every station
                    reads one answer — and "not asked" stays visible until
                    somebody actually asks. */}
                <section className="v-card vf-allergy" aria-labelledby="vitals-allergies">
                  <div className="v-card__head">
                    <span className="v-card__icon">
                      <Ico as={ShieldAlert} size={15} />
                    </span>
                    <h3 className="v-card__title" id="vitals-allergies">
                      Allergies
                    </h3>
                  </div>
                  <div className="allergy-choices" role="group" aria-label="Allergy status">
                    {ALLERGY_OPTIONS.map((o, index) => {
                      const on = allergy.status === o.value;
                      return (
                        <button
                          type="button"
                          key={o.value}
                          aria-pressed={on}
                          tabIndex={on ? 0 : -1}
                          onKeyDown={(e) => onAllergyKey(e, index)}
                          className={`allergy-opt ao-${o.tone}${on ? " on" : ""}`}
                          onClick={() => setAllergy((a) => ({ ...a, status: o.value }))}
                        >
                          <span className="ao-head">
                            <span className="ao-ico" aria-hidden="true">
                              <Ico as={ALLERGY_ICON[o.value] || CircleAlert} />
                            </span>
                            {o.label}
                            {on && (
                              <span className="ao-tick" aria-hidden="true">
                                <Check size={14} />
                              </span>
                            )}
                          </span>
                          <em>{on ? "Selected" : o.sub}</em>
                        </button>
                      );
                    })}
                  </div>
                  {allergy.status === "known" && (
                    <>
                      <div className="allergy-name">
                        <label className="sr-only" htmlFor="allergy-note">
                          Name the allergy
                        </label>
                        <input
                          id="allergy-note"
                          className="vf-inp"
                          placeholder={
                            allergy.list.length
                              ? "Add another — press Enter"
                              : "Name the allergy — sulfa, penicillin…"
                          }
                          value={allergy.draft}
                          onChange={(e) => setAllergy((a) => ({ ...a, draft: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
                            if (!allergy.draft.trim()) return;
                            e.preventDefault();
                            addAllergy();
                          }}
                        />
                        <button
                          type="button"
                          className="btn-sm on"
                          disabled={!allergy.draft.trim()}
                          onClick={addAllergy}
                        >
                          <Ico as={Plus} /> Add
                        </button>
                      </div>
                      {allergy.list.length > 0 && (
                        <div className="allergy-chips">
                          {allergy.list.map((name) => (
                            <span className="allergy-chip" key={name}>
                              {name}
                              <button
                                type="button"
                                aria-label={`Remove ${name}`}
                                onClick={() =>
                                  setAllergy((a) => ({
                                    ...a,
                                    list: a.list.filter((x) => x !== name),
                                  }))
                                }
                              >
                                <X size={12} aria-hidden="true" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </section>

                <p className="vf-keys">
                  <kbd>Enter</kbd> or <kbd>Tab</kbd> next field · <kbd>Shift</kbd> + either to go
                  back · <kbd>←</kbd> <kbd>→</kbd> choose allergy status · <kbd>Ctrl</kbd> +{" "}
                  <kbd>Enter</kbd> jump to Done
                </p>

                <div className="v-cards">
                  <VitalsForm form={form} last={last} onField={set} />
                </div>

                {changeFlags.length > 0 && (
                  <div className={`recheck${rechecked ? " done" : ""}`}>
                    <div className="rc-body">
                      <div className="rc-title">
                        <Ico as={TriangleAlert} /> Large change — recheck{" "}
                        {nameList(changeFlags.map((f) => f.field))}
                      </div>
                      <div className="rc-detail">
                        {changeFlags.map((f) => (
                          <span key={f.field}>
                            {f.label} was{" "}
                            {f.field === "bpSys" || f.field === "bpDia"
                              ? `${last?.bp_sys}/${last?.bp_dia}`
                              : `${f.was}${f.unit}`}{" "}
                            last visit, now{" "}
                            {f.field === "bpSys" || f.field === "bpDia"
                              ? `${form.bpSys || "—"}/${form.bpDia || "—"}`
                              : `${f.now}${f.unit}`}
                            .{" "}
                          </span>
                        ))}
                        Take it again before moving the patient on.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="rc-btn"
                      onClick={toggleRechecked}
                      aria-pressed={rechecked}
                    >
                      {rechecked ? (
                        <>
                          <Ico as={Check} /> Rechecked
                        </>
                      ) : (
                        "I rechecked it"
                      )}
                    </button>
                  </div>
                )}

                <div className={`done-bar${canSave || notCalled ? "" : " pending"}`}>
                  <div className="db-text">
                    <div className="db-title">
                      {notCalled
                        ? "Call the patient to the station first"
                        : invalid.length
                          ? "Check the highlighted readings"
                          : needsRecheck
                            ? "Recheck before saving"
                            : anyEntered
                              ? correcting
                                ? "Correcting a recorded reading"
                                : "Vitals done"
                              : "Enter the readings"}
                    </div>
                    <div className="db-sub">
                      {notCalled
                        ? "Vitals can be recorded once the patient is at your station"
                        : invalid.length
                          ? "A value is outside the plausible range — correct it before saving"
                          : needsRecheck
                            ? "Confirm you have taken the reading again"
                            : correcting
                              ? "Already recorded — saving updates the reading, the patient stays where they are"
                              : patient?.skipsChief
                                ? "Patient moves to the consultant's queue — their plan has no Chief Endocrinologist step"
                                : "Patient moves to the Chief Endocrinologist queue automatically"}
                    </div>
                  </div>
                  {notCalled ? (
                    <button
                      type="button"
                      className="db-btn"
                      disabled={startVitals.isPending}
                      onClick={() => pick(selectedId)}
                    >
                      {startVitals.isPending ? (
                        "Calling…"
                      ) : (
                        <>
                          Call to station <Ico as={ArrowRight} />
                        </>
                      )}
                    </button>
                  ) : (
                    <button type="button" className="db-btn" disabled={!canSave} onClick={submit}>
                      {saveVitals.isPending ? (
                        "Saving…"
                      ) : correcting ? (
                        "Save correction"
                      ) : (
                        <>
                          Done <Ico as={ArrowRight} />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {toast && <div className="toast show">{toast}</div>}
    </div>
  );
}
