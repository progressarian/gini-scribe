import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import api from "../../services/api";
import useAuthStore from "../../stores/authStore";
import { hasCapability, CAPABILITIES as CAP } from "../../../shared/permissions";
import {
  CHAIN,
  chainIndex,
  isChainStatus,
  isTerminalStatus,
  STATUS_LABEL,
  STATUS_TO_SLA_KEY,
  BOARD_COLUMNS,
  PRIORITIES,
  PRIORITY_LABEL,
  canDropInColumn,
  isEmergencyToken,
  queueComparator,
  CATEGORIES,
  CATEGORY_META,
  STATION_STATUSES,
  TERMINAL_STATUSES,
  hasNotStarted,
  isMachineColumn,
  isSampleBreak,
  pauseReasonLabel,
  SIDE_TRACK_COLUMNS,
  consultStarted,
  VITALS_REST_MINUTES,
  WAIT_ONLY,
  CONSULTANT_ONLY,
  CHIEF_ONLY,
  BOOKING_STATUSES,
  TEST_STEP_STATUSES,
} from "../../../shared/giniflowStatus";
import {
  useGiniflowBoard,
  useGiniflowTestsDue,
  useGiniflowSearch,
  useGiniflowTimeline,
} from "../../queries/hooks/useGiniflowBoard";
import {
  useGiniflowPauseVisit,
  useGiniflowResumeVisit,
  useGiniflowReleaseStation,
  useGiniflowSetPriority,
  useGiniflowReorder,
  useGiniflowMove,
} from "../../queries/hooks/useGiniflowQueue";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import { useJourney } from "../../queries/hooks/useGiniflowJourney";
import ConsultChoiceControl from "../../components/giniflow/ConsultChoiceControl";
import {
  useTriageStaff,
  useAssignVisit,
  useConsultFee,
} from "../../queries/hooks/useGiniflowTriage";
import { consultFeeText } from "../../lib/consultFeeText";
import { dayClock } from "../../lib/giniflowTime";
import useDebounced from "../../hooks/useDebounced";
import StabilityChip from "../../components/giniflow/StabilityChip";
import RecentConsultChip from "../../components/giniflow/RecentConsultChip";
import StationDateFilter, {
  StationPastDayBanner,
} from "../../components/giniflow/StationDateFilter";
import TokenChip from "../../components/giniflow/TokenChip";
import TokenQueue from "../../components/giniflow/TokenQueue";
import CardPopover from "../../components/giniflow/manager/CardPopover";
import CategoryIcon from "../../components/giniflow/manager/CategoryIcon";
import DrawerHead from "../../components/giniflow/manager/DrawerHead";
import VisitReports from "../../components/giniflow/manager/VisitReports";
import StationAverages from "../../components/giniflow/manager/StationAverages";
import StationBar from "../../components/giniflow/StationBar";
import LoadingRows from "../../components/giniflow/LoadingRows";
import { Tile } from "../../components/giniflow/lab/LabStageTiles";
import { initials } from "../../components/giniflow/lab/labDisplay";
import { longDay } from "../../components/billing/counter/CounterDate";
import ConfirmModal from "../../components/ui/ConfirmModal";
import SearchBox from "../../components/ui/SearchBox";
import { lastDoneText } from "../../lib/testsDueText.js";
import { downloadFile } from "../../lib/downloadBlob.js";
import {
  Activity,
  Ban,
  ChartColumn,
  Check,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleStop,
  Clock,
  Download,
  CreditCard,
  Droplet,
  EllipsisVertical,
  FlaskConical,
  Handshake,
  Hospital,
  Hourglass,
  House,
  Lightbulb,
  LockOpen,
  Pause,
  PenLine,
  Play,
  Plus,
  RotateCcw,
  Search,
  SearchX,
  Send,
  Settings,
  ShieldCheck,
  Siren,
  Stethoscope,
  Ticket,
  Timer,
  TriangleAlert,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { ColumnIcon, HintIcon, Ico, PriorityIcon } from "../../components/giniflow/flowIcons.jsx";
import "../../components/giniflow/lab/labRoom.css";
import "../../styles/giniflow.css";
import { homeSampleText } from "../../../shared/homeCollection.js";
import { plainLabel } from "../../components/giniflow/lab/labDisplay";
import { doctorLabel } from "../../../shared/labOnly.js";

// How many categories carry an override for one station — the count on the
// drawer's toggle, so a folded row still says it holds something.
const countOverrides = (overrides, station) =>
  Object.entries(overrides).filter(
    ([k, v]) => k.startsWith(`${station}:`) && String(v).trim() !== "",
  ).length;

// The same three-way rule the server applies (statusEngine.budgetColour), kept
// here so a card that ticks past its budget between two polls turns red on the
// tick rather than up to 10s later (GF-09).
const budgetColour = (minutes, budget) => {
  if (!budget) return "neutral";
  const pct = (minutes / budget) * 100;
  if (pct > 100) return "red";
  if (pct >= 80) return "amber";
  return "green";
};

const plainText = (text) => (text || "").replace(/^(?:\p{Extended_Pictographic}\uFE0F?\s*)+/u, "");

const clockAt = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      })
    : "—";

// Recomputed from the timestamp on every tick rather than incremented, so a
// backgrounded tab (where browsers throttle timers) self-corrects instead of drifting.
const minutesSince = (iso, now) =>
  iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000)) : null;

// Neutral is its own style, not a fall-through to green. A lab card carries no
// budget — the board has never timed a HealthRay lab case — and mapping that to
// the green chip told the floor a 169-minute wait was inside a budget that was
// never applied to it. Grey says the only true thing: this clock is running and
// nothing is judging it.
const colourClass = (colour) =>
  colour === "red"
    ? "tmr-r"
    : colour === "amber"
      ? "tmr-a"
      : colour === "green"
        ? "tmr-g"
        : "tmr-n";

// Escape closes the topmost overlay and focus returns to whatever opened it —
// without this a keyboard user who opens the timeline is stranded inside it (GF-16).
// Pass `ref` to also close on a click outside that element. The control that
// opened it is exempt, marked with data-gf-toggle, so clicking it again toggles
// rather than closing and immediately reopening.
function useDismissable(open, onClose, ref = null) {
  const opener = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    const otherLayerOpen = () =>
      [...document.querySelectorAll("[data-popover-layer]")].some(
        (layer) => !ref?.current || (layer !== ref.current && !ref.current.contains(layer)),
      );
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (otherLayerOpen()) return;
      closeRef.current();
    };
    const onPointerDown = (e) => {
      if (!ref?.current) return;
      if (ref.current.contains(e.target)) return;
      if (e.target instanceof Element && e.target.closest("[data-gf-toggle], [data-popover-layer]"))
        return;
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    if (ref) document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (ref) document.removeEventListener("pointerdown", onPointerDown);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open, ref]);
}

function useTick(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function CardMenu({ card, anchorRef, onPriority, onClose }) {
  const ref = useRef(null);
  const [pending, setPending] = useState(null);
  const [reason, setReason] = useState(card.priorityReason || "");
  useDismissable(true, onClose, ref);

  // Raising a priority asks why, the way blocking does (GF-18) — but does not
  // insist: an urgent patient is often self-evident at the desk, and a required
  // sentence would only produce empty ones. Returning to normal needs no reason
  // and applies straight away.
  const choose = (p) => (p === "normal" ? onPriority(p, null) : setPending(p));

  return (
    <CardPopover
      key={pending ? "why" : "pick"}
      anchorRef={anchorRef}
      popoverRef={ref}
      title="Priority"
      patient={card.name}
      label={`Priority for ${card.name}`}
    >
      {PRIORITIES.map((p) => (
        <button
          key={p}
          type="button"
          aria-pressed={card.priority === p}
          className={`pcm-item${card.priority === p ? " on" : ""}${pending === p ? " pending" : ""}`}
          onClick={() => choose(p)}
        >
          <span className={`pri-dot pri-${p}`} aria-hidden="true">
            {p === "normal" ? <Ico icon={Circle} size={9} /> : <PriorityIcon priority={p} />}
          </span>
          {PRIORITY_LABEL[p]}
          {card.priority === p && <Ico icon={Check} size={13} className="pcm-tick" />}
        </button>
      ))}
      {pending && (
        <div className="pcm-reason">
          <label htmlFor={`why-${card.id}`}>Why? (optional)</label>
          <input
            id={`why-${card.id}`}
            type="text"
            maxLength={200}
            value={reason}
            data-first-focus
            placeholder="e.g. chest pain, elderly, travelling far"
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && onPriority(pending, reason.trim() || null)}
          />
          <button
            type="button"
            className="pcm-apply"
            onClick={() => onPriority(pending, reason.trim() || null)}
          >
            Set {PRIORITY_LABEL[pending]}
          </button>
        </div>
      )}
    </CardPopover>
  );
}

function ConsultantMenu({ card, staff, anchorRef, onAssign, onClose }) {
  const ref = useRef(null);
  const [picked, setPicked] = useState(null);
  const [query, setQuery] = useState("");
  useDismissable(true, onClose, ref);
  const consultants = staff.filter((d) => d.isChief || String(d.role || "").toLowerCase() !== "mo");
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? consultants.filter((d) =>
        `${d.shortName || ""} ${d.name || ""}`.toLowerCase().includes(needle),
      )
    : consultants;
  const fee = useConsultFee(card.id, picked?.id, Boolean(picked));
  const pickable = shown.filter((d) => d.id !== card.assignedDoctorId);

  return (
    <CardPopover
      anchorRef={anchorRef}
      popoverRef={ref}
      title="Change consultant"
      patient={card.name}
      className="consult"
      label={`Change consultant for ${card.name}`}
    >
      {consultants.length > 0 && (
        <div className="pcm-search">
          <Ico icon={Search} size={14} />
          <input
            type="search"
            value={query}
            data-first-focus
            aria-label="Search consultants"
            placeholder="Search consultant"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pickable.length === 1)
                setPicked({ id: pickable[0].id, name: pickable[0].shortName });
            }}
          />
        </div>
      )}
      <div className="pcm-list">
        {!consultants.length && <div className="pcm-note">Nobody on today</div>}
        {consultants.length > 0 && !shown.length && (
          <div className="pcm-note">No consultant matches “{query.trim()}”</div>
        )}
        {shown.map((d) => (
          <button
            key={d.id}
            type="button"
            role="menuitemradio"
            aria-checked={picked?.id === d.id}
            className={`pcm-item${picked?.id === d.id ? " on" : ""}`}
            disabled={d.id === card.assignedDoctorId}
            onClick={() => setPicked({ id: d.id, name: d.shortName })}
          >
            <span className="pcm-name">
              {d.shortName}
              {d.id === card.assignedDoctorId ? " · now" : ""}
            </span>
            <span className="pcm-load">{d.assignedToday}</span>
          </button>
        ))}
      </div>
      {picked && (
        <div className="pcm-reason pcm-foot">
          <div className="pcm-note" role="status">
            {fee.isLoading
              ? "Checking the consultation fee…"
              : fee.isError
                ? "The fee could not be checked — the counter will settle any difference."
                : fee.data && consultFeeText(fee.data, doctorLabel(picked.name))}
          </div>
          <button
            type="button"
            className="pcm-apply"
            onClick={() => onAssign(card.id, picked.id, picked.name)}
          >
            Change to {doctorLabel(picked.name)}
          </button>
        </div>
      )}
    </CardPopover>
  );
}

function ReleaseControl({ card, onRelease }) {
  const ref = useRef(null);
  const anchorRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, close, ref);
  const ready = reason.trim().length >= 3;
  const submit = () => {
    if (!ready) return;
    setOpen(false);
    onRelease(reason.trim());
    setReason("");
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className="pc-wide pc-wide--amb"
        data-gf-toggle
        aria-haspopup="dialog"
        aria-expanded={open}
        title="A station started a test and has not marked it done — free this patient for the other stations"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Ico icon={LockOpen} size={13} /> Release
      </button>
      {open && (
        <CardPopover
          anchorRef={anchorRef}
          popoverRef={ref}
          title="Release from station"
          patient={card.name}
          label={`Release ${card.name} from the station`}
        >
          <div className="pcm-reason">
            <label htmlFor={`release-${card.id}`}>Why?</label>
            <input
              id={`release-${card.id}`}
              type="text"
              maxLength={160}
              value={reason}
              data-first-focus
              placeholder="e.g. started by mistake, machine down"
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
            <button type="button" className="pcm-apply" disabled={!ready} onClick={submit}>
              Release
            </button>
          </div>
        </CardPopover>
      )}
    </>
  );
}

// Handing a samples-only patient to a consultant. It reuses the triage board's
// own assign endpoint rather than adding a second way to write the same column —
// which is also why an assignment made here shows up there, and why the board
// refreshes itself without a reload.
function AssignMenu({ card, staff, anchorRef, onAssign, onClose }) {
  const ref = useRef(null);
  useDismissable(true, onClose, ref);

  return (
    <CardPopover
      anchorRef={anchorRef}
      popoverRef={ref}
      title="Send to"
      patient={card.name}
      role="menu"
      label={`Send ${card.name} to`}
    >
      {!staff.length && <div className="pcm-note">Nobody on today</div>}
      {staff.map((d) => (
        <button
          key={d.id}
          type="button"
          role="menuitem"
          className="pcm-item"
          onClick={() => onAssign(d.id, d.shortName)}
        >
          <span>{d.shortName}</span>
          {/* The load each already carries, for the same reason the triage
              board shows it: assigning blind is how one list reaches thirty. */}
          <span className="pcm-load">{d.assignedToday}</span>
        </button>
      ))}
    </CardPopover>
  );
}

function RxMoMenu({ card, rxMos, anchorRef, onAssign, onClose }) {
  const ref = useRef(null);
  useDismissable(true, onClose, ref);
  return (
    <CardPopover
      anchorRef={anchorRef}
      popoverRef={ref}
      title="MO writing the prescription"
      patient={card.name}
      role="menu"
      label={`Rx MO for ${card.name}`}
    >
      {rxMos.map((d) => (
        <button
          key={d.id}
          type="button"
          role="menuitemradio"
          aria-checked={d.id === card.rxMoId}
          className={`pcm-item${d.id === card.rxMoId ? " on" : ""}`}
          disabled={d.id === card.rxMoId}
          onClick={() => onAssign(d.id, d.shortName)}
        >
          <span>
            {d.shortName}
            {d.id === card.rxMoId ? " · now" : ""}
          </span>
          <span className="pcm-load">{d.assignedToday}</span>
        </button>
      ))}
      {card.rxMoId && (
        <button type="button" role="menuitem" className="pcm-item" onClick={() => onAssign(null)}>
          <span>Remove the MO</span>
        </button>
      )}
    </CardPopover>
  );
}

function PatientCard({
  card,
  offsetMs,
  now,
  onOpen,
  flagged,
  canManage,
  canMenu,
  dragging,
  onDragStart,
  onDragEnd,
  onPriority,
  onPause,
  onResume,
  onRelease,
  canAssign,
  staff,
  onAssign,
  rxMos = [],
  onAssignRxMo,
  testsDue = null,
}) {
  const [rxMoOpen, setRxMoOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [consultantOpen, setConsultantOpen] = useState(false);
  const consultantBtnRef = useRef(null);
  const rxMoBtnRef = useRef(null);
  const menuBtnRef = useRef(null);
  const assignBtnRef = useRef(null);
  const isMachine = !!card.machine && isMachineColumn(card.column);
  const trackData = isMachine
    ? card.machine
    : !!card.lab && card.column === "lab"
      ? card.lab
      : null;
  const isLab = !!trackData;
  const isLabOnly = isLab && !isMachine && !!card.labOnly;
  const canHold = !TERMINAL_STATUSES.includes(card.status);
  const canPickRxMo = canAssign && !isTerminalStatus(card.status) && rxMos.length > 0;
  const anchor = isLab ? trackData.since : card.statusSince;
  const machineNow = now - offsetMs;
  const machineTests = isMachine
    ? card.machine.tests.map((t) => ({
        ...t,
        live:
          t.stage !== "in_progress"
            ? null
            : card.paused
              ? t.minutesOnMachine
              : (minutesSince(t.startedAt, machineNow) ?? t.minutesOnMachine),
      }))
    : [];
  const machineRunningOver = machineTests.some((t) => t.budget && t.live > t.budget);
  // Only a patient still in the building is timed against the present moment.
  // The server already stops the clock at the exit; recomputing it here from the
  // anchor ignored that and started it again, so a patient who left at 09:21 was
  // still gaining a minute a minute — 61m on the server, 474m on the screen.
  // A paused card must not tick between polls either: the server froze its
  // numbers, and recomputing them here from `now` would undo that a second
  // later — the same class of bug the exit clock had.
  const live = card.finished || card.paused ? null : minutesSince(anchor, now - offsetMs);
  const minutes = live ?? (isLab ? trackData.minutes : card.statusMinutes);
  const budget = isLab ? trackData.budget : card.statusBudget;
  // A finished visit's timer counts up from the exit, and no budget covers
  // "time since exit" — the server marks those green deliberately. Only a LIVE
  // clock with no budget behind it goes grey, which is the lab track.
  const colour =
    card.finished || card.paused
      ? "green"
      : machineRunningOver
        ? "red"
        : budgetColour(minutes, budget);
  const totalMinutes =
    card.finished || card.paused
      ? card.totalMinutes
      : (minutesSince(card.journeyStartedAt, now - offsetMs) ?? card.totalMinutes);
  // Derived live rather than taken from the poll, so the red styling and the
  // number it describes can never disagree.
  const totalOver = !!card.totalBudget && totalMinutes !== null && totalMinutes > card.totalBudget;
  // The lab track is keyed on a lab order rather than on a point in the chain,
  // and a finished visit has no next station — neither can be dragged anywhere.
  const draggable = canManage && !isLab && !card.finished;
  const homeLabel = plainLabel(homeSampleText(card.homeSample));
  const act =
    (fn) =>
    (...args) => {
      setMenuOpen(false);
      fn(...args);
    };

  return (
    <div
      className={`pc${flagged ? " flagged" : ""}${dragging ? " dragging" : ""}${
        card.priority && card.priority !== "normal" ? ` pri-${card.priority}` : ""
      }${canMenu && isLab && card.heldByStation ? " pc-held" : ""}${
        isEmergencyToken(card.token) ? " pc-emergency" : ""
      }${card.finished && !isLab ? " pc-finished" : ""}`}
      data-card-id={card.id}
      draggable={draggable}
      onDragStart={(e) => {
        // Text/plain as well, so a card dragged into a text field or another
        // window degrades to the patient's name rather than to nothing.
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", card.name);
        onDragStart(card);
      }}
      onDragEnd={onDragEnd}
    >
      <button type="button" className="pc-open" onClick={() => onOpen(card)}>
        <div className="pc-top">
          <div className="pc-av">
            <span aria-hidden="true">{initials(card.name)}</span>
            <CategoryIcon category={card.category} />
          </div>
          <div className="pc-name" title={card.name}>
            {card.name}
          </div>
        </div>
        {((card.priority && card.priority !== "normal") ||
          card.labOnly ||
          card.homeCollection ||
          card.online ||
          card.backForTests) && (
          <div className="pc-tags">
            {card.priority && card.priority !== "normal" && (
              <span
                className={`pc-pri pri-${card.priority}`}
                title={`${PRIORITY_LABEL[card.priority]} priority${
                  card.priorityReason ? ` — ${card.priorityReason}` : ""
                }`}
              >
                <PriorityIcon priority={card.priority} /> {PRIORITY_LABEL[card.priority]}
              </span>
            )}
            {card.labOnly && (
              <span className="pc-lo" title="Registered for samples only — no consultation booked">
                LAB ONLY
              </span>
            )}
            {card.homeCollection && (
              <span className="pc-lo" title={`Booked for home collection — ${homeLabel}`}>
                <Ico icon={card.homeSample?.site === "ghm" ? Hospital : House} size={11} />{" "}
                {homeLabel}
              </span>
            )}
            {card.online && (
              <span className="pc-lo" title="Online consultation — not seen on the floor">
                ONLINE
              </span>
            )}
            {card.backForTests && (
              <span
                className="pc-lo"
                title="Exited, then sent back for tests ordered after the visit"
              >
                BACK FOR TESTS
              </span>
            )}
          </div>
        )}
        <div className="pc-id">
          <TokenChip token={card.token} className="pc-tok" />
          <span>
            {card.age}
            {(card.sex || "")[0] || ""} · {card.fileNo || "—"} · Visit {card.visitNumber ?? "—"}
          </span>
        </div>
        {!card.labOnly && card.stability && (
          <div className="pc-stab">
            <StabilityChip stability={card.stability} />
            <RecentConsultChip recent={card.recentConsult} />
          </div>
        )}
        {!isLab && testsDue?.due?.length > 0 && (
          <div
            className="pc-due"
            title={testsDue.due
              .map((test) => `${test.label} — ${lastDoneText(test, testsDue.date)}`)
              .join("\n")}
          >
            <Ico icon={Stethoscope} size={11} />
            <span>Tests due: {testsDue.due.map((test) => test.label).join(" · ")}</span>
          </div>
        )}
        {isLabOnly && !!card.labTests?.length && (
          <div className="pc-tests" title={card.labTests.join(" · ")}>
            {card.labTests.join(" · ")}
          </div>
        )}
        {isMachine && (
          <div className="pc-tests">
            {machineTests
              .map((t) =>
                t.stage === "in_progress"
                  ? {
                      icon: Play,
                      text: `${t.label} ${t.live ?? 0}m${t.budget ? ` of ${t.budget}m` : ""}`,
                    }
                  : t.stage === "done"
                    ? { icon: Check, text: t.label }
                    : t.unpaid
                      ? { icon: CreditCard, text: `${t.label} — pay at reception` }
                      : t.heldBy
                        ? {
                            icon: Hourglass,
                            text: `${t.label} — ${t.heldBy.label} ${t.heldBy.unpaid ? "to be paid and done first" : "first"}`,
                          }
                        : {
                            icon: Hourglass,
                            text: `${t.label}${t.budget ? ` · ${t.budget}m` : ""}`,
                          },
              )
              .concat(
                card.labStillToCollect ? [{ icon: Droplet, text: "Lab 1 still to collect" }] : [],
              )
              .map((item, i) => (
                <Fragment key={item.text}>
                  {i > 0 && " · "}
                  <Ico icon={item.icon} size={10} /> {item.text}
                </Fragment>
              ))}
          </div>
        )}
        <div className="pc-mid">
          {isMachine
            ? card.machine.running
              ? "On the machine"
              : card.machine.awaitingPayment
                ? "Payment pending at reception"
                : machineTests.every((t) => t.stage === "done")
                  ? "Test done — report pending"
                  : "Waiting for the machine"
            : isLab
              ? plainText(card.lab.subtitle)
              : plainText(card.subtitle)}
        </div>
        {/* What this patient still has left of their own journey — the columns
            say where they are, not how much of it is done. */}
        {!isLab && card.journey && (
          <div className="pc-journey">
            <span className="pc-steps" aria-hidden="true">
              <span
                style={{
                  width: `${card.journey.total ? (card.journey.done / card.journey.total) * 100 : 0}%`,
                }}
              />
            </span>
            {card.journey.done}/{card.journey.total}
            {card.journey.next
              ? `${card.journey.nextStarted ? " · now: " : " · next: "}${card.journey.next}`
              : " · all stops done"}
          </div>
        )}
        <div className="pc-bot">
          {/* A finished card's station clock is always 0m — the floor time is the
              only number left worth reading, so it takes the chip. */}
          {card.finished && !isLab ? (
            totalMinutes !== null && (
              <span className={`tmr tmr-t${totalOver ? " over" : ""}`}>
                <Ico icon={Timer} size={11} /> {totalMinutes}m on the floor
              </span>
            )
          ) : (
            <>
              <span className={`tmr ${colourClass(colour)}`}>
                <Ico icon={Timer} size={11} /> {minutes ?? 0}m
              </span>
              {!isLab && totalMinutes !== null && (
                <span className={`tot${totalOver ? " over" : ""}`}>{totalMinutes}m total</span>
              )}
            </>
          )}
          {!isLab && card.queuePosition != null && (
            <span className="pc-pos" title="Manually placed in this queue">
              #{card.queuePosition}
            </span>
          )}
        </div>
        {/* Says the timer is held on purpose. Without it a card frozen at 42m
            reads as a board that has stopped updating. */}
        {card.paused && (
          <div className="wait4 blocked">
            <span className="w-ico">
              <Ico icon={hasNotStarted(card.status) ? CircleStop : Pause} size={11} />
            </span>{" "}
            {isSampleBreak(card.pausedReason)
              ? `Sample given — on break since ${clockAt(card.pausedAt)}`
              : hasNotStarted(card.status)
                ? "Left before being seen"
                : "On a break — clock held"}
            {card.pausedReason && !isSampleBreak(card.pausedReason)
              ? ` · ${pauseReasonLabel(card.pausedReason)}`
              : ""}
          </div>
        )}
        {isLab && !isMachine && card.finished && !card.lab.collected && (
          <div className="wait4 blocked">
            <span className="w-ico">
              <Ico icon={Ban} size={11} />
            </span>{" "}
            Left without giving a sample
          </div>
        )}
        {isLab && !isMachine && (
          <div className="pc-parallel">
            {isLabOnly
              ? "Samples only · not in the consultation queue"
              : card.finished || STATION_STATUSES.includes(card.status)
                ? "Lab track · also on the main board"
                : "At the lab · rejoins the queue when reports land"}
          </div>
        )}
        {!isLab && card.blockedReason && (
          <div className="wait4 blocked">
            <span className="w-ico">
              <Ico icon={Ban} size={11} />
            </span>{" "}
            {card.blockedReason}
          </div>
        )}
        {!isLab && card.awaitingReports > 0 && (
          <div className="wait4">
            <span className="w-ico">
              <Ico icon={Hourglass} size={11} />
            </span>{" "}
            Waiting for {card.awaitingReports} report
            {card.awaitingReports === 1 ? "" : "s"} — the doctor sees them once every one is in
          </div>
        )}
        {card.behind && (
          <div className="wait4 behind">
            <span className="w-ico">
              <Ico icon={TriangleAlert} size={11} />
            </span>{" "}
            HealthRay: {card.behind.healthrayLabel || card.behind.healthrayStatus} · not ticked at{" "}
            {card.behind.label}
            {card.behind.minutes > 0 ? ` · ${card.behind.minutes}m` : ""}
          </div>
        )}
        {isLab && !isMachine && card.lab.hint && (
          <div className={`wait4${card.lab.blocking ? " blocked" : ""}`}>
            <span className="w-ico">
              <HintIcon icon={card.lab.hintIcon} />
            </span>{" "}
            {card.lab.hint}
          </div>
        )}
        {!isLab && card.coordinator?.waiting && (
          <div className={`wait4${card.coordinator.blocking ? " blocked" : ""}`}>
            <span className="w-ico">
              <Ico icon={Handshake} size={11} />
            </span>{" "}
            With Care Coordinator
            {card.coordinator.minutes > 0 ? ` · ${card.coordinator.minutes}m` : ""}
          </div>
        )}
        {!isLab && !card.blockedReason && card.hint && (
          <div className="wait4">
            <span className="w-ico">
              <HintIcon icon={card.hintIcon} />
            </span>{" "}
            {card.hint}
          </div>
        )}
      </button>
      {canMenu && !isLab && (
        <div className="pc-acts">
          {canHold && !card.paused && (
            <button
              type="button"
              className="pc-act"
              title={
                hasNotStarted(card.status)
                  ? "They left before anyone saw them — stop their clock until they come back"
                  : "They have stepped out — hold their clocks until they are back"
              }
              aria-label={`${hasNotStarted(card.status) ? "Stop" : "Pause"} the clock for ${card.name}`}
              onClick={onPause}
            >
              <Ico icon={hasNotStarted(card.status) ? CircleStop : Pause} size={13} />
            </button>
          )}
          <button
            ref={menuBtnRef}
            type="button"
            className="pc-act"
            data-gf-toggle
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            aria-label={`Priority for ${card.name}`}
            title="Priority"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <Ico icon={EllipsisVertical} size={15} />
          </button>
        </div>
      )}
      {canMenu && !isLab && canHold && card.paused && (
        <button
          type="button"
          className="pc-wide pc-wide--on"
          title={
            hasNotStarted(card.status)
              ? "They are back — their wait starts again from zero, because nobody had seen them yet"
              : "They are back — the clocks start again and the break is left out of their waiting time"
          }
          onClick={onResume}
        >
          <Ico icon={Play} size={13} />{" "}
          {isSampleBreak(card.pausedReason)
            ? "Back"
            : hasNotStarted(card.status)
              ? "Restart"
              : "Resume"}
        </button>
      )}
      {canMenu && isLab && card.heldByStation && (
        <ReleaseControl card={card} onRelease={onRelease} />
      )}
      {canAssign && !isLab && !isTerminalStatus(card.status) && (
        <div className="pc-consult">
          <span className={`pc-consult-tag${card.assignedDoctorName ? "" : " none"}`}>
            {card.assignedDoctorName ? (
              <>
                <Ico icon={Stethoscope} size={12} /> {doctorLabel(card.assignedDoctorName)}
              </>
            ) : (
              <>
                <Ico icon={TriangleAlert} size={12} /> No consultant
              </>
            )}
          </span>
          {!consultStarted(card.status) && (
            <button
              ref={consultantBtnRef}
              type="button"
              className="pc-consult-btn"
              data-gf-toggle
              aria-haspopup="dialog"
              aria-expanded={consultantOpen}
              aria-label={`Change consultant for ${card.name}`}
              onClick={() => setConsultantOpen((v) => !v)}
            >
              <Ico icon={card.assignedDoctorName ? RotateCcw : Plus} size={11} />{" "}
              {card.assignedDoctorName ? "Change" : "Assign"}
            </button>
          )}
        </div>
      )}
      {!isLabOnly && (card.rxMoId || canPickRxMo) && (
        <div className="pc-consult">
          <span className={`pc-consult-tag${card.rxMoId ? "" : " unset"}`}>
            {card.rxMoId ? (
              <>
                <Ico icon={PenLine} size={12} /> Rx MO · {card.rxMoName || "MO"}
              </>
            ) : (
              <>
                <Ico icon={PenLine} size={12} /> No Rx MO
              </>
            )}
          </span>
          {canPickRxMo && (
            <button
              ref={rxMoBtnRef}
              type="button"
              className="pc-consult-btn"
              data-gf-toggle
              aria-haspopup="menu"
              aria-expanded={rxMoOpen}
              aria-label={`MO writing the prescription for ${card.name}`}
              onClick={() => setRxMoOpen((v) => !v)}
            >
              <Ico icon={card.rxMoId ? RotateCcw : Plus} size={11} />{" "}
              {card.rxMoId ? "Change" : "Rx MO"}
            </button>
          )}
        </div>
      )}
      {rxMoOpen && (
        <RxMoMenu
          card={card}
          rxMos={rxMos}
          anchorRef={rxMoBtnRef}
          onAssign={(rxMoId, name) => {
            setRxMoOpen(false);
            onAssignRxMo(card.id, rxMoId, name);
          }}
          onClose={() => setRxMoOpen(false)}
        />
      )}
      {canAssign && isLabOnly && (
        <button
          ref={assignBtnRef}
          type="button"
          className="pc-wide"
          data-gf-toggle
          aria-haspopup="menu"
          aria-expanded={assignOpen}
          onClick={() => setAssignOpen((v) => !v)}
        >
          <Ico icon={Plus} size={13} /> Assign doctor
        </button>
      )}
      {assignOpen && (
        <AssignMenu
          card={card}
          staff={staff || []}
          anchorRef={assignBtnRef}
          onAssign={(doctorId, doctorName) => {
            setAssignOpen(false);
            onAssign(card.id, doctorId, doctorName);
          }}
          onClose={() => setAssignOpen(false)}
        />
      )}
      {menuOpen && (
        <CardMenu
          card={card}
          anchorRef={menuBtnRef}
          onPriority={act(onPriority)}
          onClose={() => setMenuOpen(false)}
        />
      )}
      {consultantOpen && (
        <ConsultantMenu
          card={card}
          staff={staff || []}
          anchorRef={consultantBtnRef}
          onAssign={(visitId, doctorId, doctorName) => {
            setConsultantOpen(false);
            onAssign(visitId, doctorId, doctorName);
          }}
          onClose={() => setConsultantOpen(false)}
        />
      )}
    </div>
  );
}

// Columns the manager can rearrange by hand. The lab track is ordered by its own
// timers rather than by the chain, and "Done today" is a record of what already
// happened — neither has a queue to arrange.
const ORDERABLE = (key) =>
  key !== "done" && key !== "coordinator" && !SIDE_TRACK_COLUMNS.includes(key);

function BoardMessage({ title, text, onRetry }) {
  return (
    <div className="gf mgr-room">
      <StationBar icon={<Ico icon={Workflow} size={16} />} title="Flow Manager" />
      <div className="td-empty mgr-message" role="alert">
        <Ico icon={CircleAlert} size={26} />
        <strong>{title}</strong>
        {text}
        {onRetry && (
          <button type="button" className="mgr-btn" onClick={() => onRetry()}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="gf mgr-room" aria-busy="true">
      <StationBar icon={<Ico icon={Workflow} size={16} />} title="Flow Manager" />
      <div className="lab-queue mgr-tiles">
        <div className="stats lab-tiles" role="status" aria-label="Loading floor…">
          {STAT_TILES.map((tile) => (
            <Tile
              key={tile.key}
              loading
              icon={tile.icon}
              tone={tile.tone}
              label={tile.label}
              sub={tile.sub}
            />
          ))}
        </div>
      </div>
      <div className="board-wrap">
        <div className="board">
          {BOARD_COLUMNS.map((column) => (
            <div className="col" key={column.key}>
              <div className="col-hd">
                <span className="col-ico">
                  <ColumnIcon columnKey={column.key} size={15} />
                </span>
                <span className="col-name">{column.name}</span>
                <span className="col-count">…</span>
              </div>
              <div className="col-body" aria-hidden="true">
                {[0, 1, 2].map((n) => (
                  <div className="col-skel" key={n} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Column({
  testsDue,
  canAssign,
  staff,
  onAssign,
  rxMos,
  onAssignRxMo,
  column,
  offsetMs,
  now,
  onOpen,
  canManage,
  canMenu,
  drag,
  onDragStart,
  onDragEnd,
  onReorder,
  onMove,
  onPriority,
  onPause,
  onResume,
  onRelease,
}) {
  const bodyRef = useRef(null);
  const [dropIndex, setDropIndex] = useState(null);
  const cards = useMemo(
    () =>
      ORDERABLE(column.key) ? [...column.cards].sort(queueComparator(column.key)) : column.cards,
    [column.cards, column.key],
  );
  const sameColumn = drag?.column === column.key;
  const accepts =
    canManage && !!drag && (sameColumn ? ORDERABLE(column.key) : canDropInColumn(drag, column.key));

  // Which gap the card would land in, measured against the rendered cards rather
  // than tracked per card: one handler on the column body stays correct while the
  // list re-sorts underneath the pointer.
  const gapAt = (clientY) => {
    const els = [...(bodyRef.current?.querySelectorAll("[data-card-id]") || [])];
    const i = els.findIndex((el) => {
      const box = el.getBoundingClientRect();
      return clientY < box.top + box.height / 2;
    });
    return i === -1 ? els.length : i;
  };

  const handleDragOver = (e) => {
    if (!accepts) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropIndex(sameColumn ? gapAt(e.clientY) : cards.length);
  };

  const handleDrop = (e) => {
    if (!accepts) return;
    e.preventDefault();
    const gap = dropIndex ?? cards.length;
    setDropIndex(null);
    if (!sameColumn) return onMove(drag.id, column.key, drag.name, drag.fileNo);
    const from = cards.findIndex((c) => c.id === drag.id);
    const to = gap > from ? gap - 1 : gap;
    if (from === -1 || from === to) return;
    const ids = cards.map((c) => c.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    onReorder(column.key, ids);
  };

  return (
    <div
      className={`col${column.hot ? " hot" : ""}${accepts ? " drop-ok" : ""}${
        accepts && dropIndex !== null ? " drop-active" : ""
      }`}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDropIndex(null);
      }}
      onDrop={handleDrop}
    >
      <div className="col-hd">
        <span className="col-ico">
          <ColumnIcon columnKey={column.key} size={15} />
        </span>
        <span className="col-name">{column.name}</span>
        <span className="col-count">{column.count}</span>
      </div>
      {column.budgetMinutes && (
        <div className="col-sla">
          {column.key === "lab"
            ? "Sample→upload budget: "
            : isMachineColumn(column.key)
              ? "Journey budget: "
              : "Budget: "}
          <strong>{column.budgetMinutes} min</strong>
          {column.hot ? (
            <>
              {` · avg now ${column.avgMinutes}m `}
              <Ico icon={TriangleAlert} size={11} />
            </>
          ) : (
            ""
          )}
        </div>
      )}
      <div className="col-body" ref={bodyRef}>
        {cards.length === 0 && (
          <div className="col-empty">{accepts ? "Drop here" : "No patients here"}</div>
        )}
        {cards.map((card, i) => (
          <Fragment key={`${column.key}-${card.id}`}>
            {accepts && sameColumn && dropIndex === i && <div className="drop-line" />}
            <PatientCard
              card={{ ...card, column: column.key }}
              offsetMs={offsetMs}
              now={now}
              onOpen={onOpen}
              canManage={canManage}
              canMenu={canMenu}
              dragging={drag?.id === card.id}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onPriority={(priority, reason) => onPriority(card.id, priority, reason)}
              onPause={() => onPause(card.id, card.name)}
              onResume={() => onResume(card.id, card.name)}
              onRelease={(reason) => onRelease(card.id, card.name, reason)}
              canAssign={canAssign}
              staff={staff}
              onAssign={onAssign}
              rxMos={rxMos}
              onAssignRxMo={onAssignRxMo}
              testsDue={testsDue?.get(String(card.id)) ?? null}
            />
          </Fragment>
        ))}
        {accepts && sameColumn && dropIndex === cards.length && <div className="drop-line" />}
      </div>
    </div>
  );
}

function TokenDrawer({ open, date, onClose }) {
  const panelRef = useRef(null);
  useDismissable(open, onClose, panelRef);
  return (
    <div
      className={`drawer tq-drawer${open ? " open" : ""}`}
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tq-drawer-title"
      aria-hidden={!open}
    >
      <DrawerHead
        icon={Ticket}
        title="Chief Endocrinologist tokens"
        titleId="tq-drawer-title"
        sub="Token 0 is an emergency and goes first; then the lowest token, by arrival"
        onClose={onClose}
      />
      <div className="dr-body">{open && <TokenQueue date={date} compact />}</div>
    </div>
  );
}

function TestsDueDrawer({ open, boardDate, today, onClose }) {
  const panelRef = useRef(null);
  useDismissable(open, onClose, panelRef);
  const [date, setDate] = useState(boardDate);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  useEffect(() => {
    if (!open) return;
    setDate(boardDate);
    setDownloadError("");
  }, [open, boardDate]);
  const query = useGiniflowTestsDue(date === today ? null : date, open);
  const data = query.data?.date === date ? query.data : null;
  const isError = query.isError && !data;
  const patients = data?.patients || [];

  const download = async () => {
    setDownloading(true);
    setDownloadError("");
    try {
      await downloadFile(
        `/api/giniflow/tests-due/export.xlsx?date=${date}`,
        `tests-due-${date}.xlsx`,
      );
    } catch {
      setDownloadError("Could not download the Excel file. Try again.");
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div
      className={`drawer${open ? " open" : ""}`}
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="td-drawer-title"
      aria-hidden={!open}
    >
      <DrawerHead
        icon={Stethoscope}
        title={
          data
            ? `Tests due — ${patients.length} ${patients.length === 1 ? "patient" : "patients"}`
            : "Tests due"
        }
        titleId="td-drawer-title"
        info="VPT, ABI, Fundus and Echo past their repeat interval, not ordered or on a bill yet. Talk to the patient about them."
        onClose={onClose}
      />
      <div className="td-tools">
        <StationDateFilter
          date={date === today ? null : date}
          today={today}
          latest={null}
          label="Visit date"
          inline
          onDate={(day) => {
            setDownloadError("");
            setDate(day);
          }}
        />
        {date !== today && (
          <button type="button" className="mgr-btn" onClick={() => setDate(today)}>
            Today
          </button>
        )}
        <button
          type="button"
          className="mgr-btn mgr-btn--primary td-download"
          disabled={!patients.length || downloading}
          onClick={download}
        >
          <Ico icon={Download} size={13} /> {downloading ? "Downloading…" : "Download Excel"}
        </button>
        {downloadError && (
          <p className="td-error" role="alert">
            {downloadError}
          </p>
        )}
      </div>
      <div className="dr-body">
        {open && !data && !isError && <LoadingRows label="Loading tests due…" />}
        {open && isError && (
          <p className="td-empty" role="alert">
            <Ico icon={CircleAlert} size={22} />
            Could not load the tests due. They load again in two minutes.
          </p>
        )}
        {open && data && !patients.length && (
          <p className="td-empty">
            <Ico icon={CircleCheck} size={22} />
            No patient booked for this date has a VPT, ABI, Fundus or Echo due.
          </p>
        )}
        {open && patients.length > 0 && (
          <ul className="td-list">
            {patients.map((patient) => (
              <li key={patient.visitId || patient.patientId} className="td-row">
                <div className="td-row__head">
                  <span className="td-slot">{patient.slot || "—"}</span>
                  <span className="td-name">{patient.name}</span>
                  <span className="td-status">
                    {STATUS_LABEL[patient.status] || patient.status}
                  </span>
                </div>
                <div className="td-meta">
                  {patient.fileNo || "no file no"}
                  {patient.phone ? (
                    <>
                      {" · "}
                      <a href={`tel:${patient.phone}`}>{patient.phone}</a>
                    </>
                  ) : null}
                  {patient.doctor ? ` · ${doctorLabel(patient.doctor)}` : null}
                </div>
                <ul className="td-tests">
                  {patient.due.map((test) => (
                    <li key={test.key}>
                      <strong>{test.label}</strong> — {lastDoneText(test, data.date)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function SlaDrawer({ open, slaConfig, canEdit, onClose, onSave, saving, error }) {
  const [draft, setDraft] = useState({});
  const panelRef = useRef(null);
  const [overrides, setOverrides] = useState({});
  // One station open at a time — five categories under ten stations is fifty
  // inputs, and the drawer is used to change one number.
  const [expanded, setExpanded] = useState(null);
  useDismissable(open, onClose, panelRef);
  const invalid = (v) => {
    if (v === undefined || v === "") return false;
    const n = Number(v);
    return !Number.isInteger(n) || n < 1 || n > 600;
  };
  const anyInvalid = Object.values(draft).some(invalid) || Object.values(overrides).some(invalid);
  useEffect(() => {
    if (!open) return;
    setDraft(Object.fromEntries(slaConfig.map((s) => [s.station, s.budgetMinutes])));
    // Flattened to "station:category" keys so one <input> owns one value and
    // the nesting is rebuilt once, at save.
    setOverrides(
      Object.fromEntries(
        slaConfig.flatMap((s) =>
          Object.entries(s.categoryOverrides || {}).map(([cat, min]) => [
            `${s.station}:${cat}`,
            min,
          ]),
        ),
      ),
    );
    setExpanded(null);
  }, [open, slaConfig]);

  return (
    <div
      className={`drawer${open ? " open" : ""}`}
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sla-drawer-title"
      aria-hidden={!open}
    >
      <DrawerHead
        icon={Settings}
        title="Time budgets"
        titleId="sla-drawer-title"
        info="Set expected time per station — cards turn amber at 80%, red when over"
        infoLabel="time budgets"
        onClose={onClose}
      />
      <div className="dr-body">
        {slaConfig.map((s) => (
          <div
            className={`sla-row${s.station === "total_journey" ? " sla-row--total" : ""}`}
            key={s.station}
          >
            <div>
              <div className="sla-name">{s.label}</div>
              <div className="sla-desc">{s.description}</div>
            </div>
            <input
              className="sla-inp"
              type="number"
              min="1"
              max="600"
              aria-label={`${s.label} budget in minutes`}
              aria-invalid={invalid(draft[s.station])}
              disabled={!canEdit}
              value={draft[s.station] ?? s.budgetMinutes}
              onChange={(e) => setDraft((d) => ({ ...d, [s.station]: e.target.value }))}
            />
            <span className="sla-unit">min</span>

            {/* Per-category budgets (brief §3 `category_overrides`).
                
                A red-category patient is MEANT to take the doctor longer than an
                in-control follow-up. Judged against one number the board lies
                twice: the careful consultation shows red, the rushed one green.
                
                `total_journey` is excluded — it is the sum of the others, and an
                override there would silently disagree with them. */}
            {s.station !== "total_journey" && (
              <button
                type="button"
                className="sla-cat-toggle"
                aria-expanded={expanded === s.station}
                disabled={!canEdit}
                onClick={() => setExpanded((e) => (e === s.station ? null : s.station))}
              >
                {countOverrides(overrides, s.station)
                  ? `${countOverrides(overrides, s.station)} per-category`
                  : "Per category"}
              </button>
            )}

            {expanded === s.station && (
              <div className="sla-cats">
                {CATEGORIES.map((cat) => (
                  <label className="sla-cat" key={cat}>
                    <span>
                      <CategoryIcon category={cat} /> {CATEGORY_META[cat]?.short || cat}
                    </span>
                    <input
                      className="sla-inp"
                      type="number"
                      min="1"
                      max="600"
                      aria-invalid={invalid(overrides[`${s.station}:${cat}`])}
                      disabled={!canEdit}
                      placeholder={String(draft[s.station] ?? s.budgetMinutes)}
                      value={overrides[`${s.station}:${cat}`] ?? ""}
                      onChange={(e) =>
                        setOverrides((o) => ({ ...o, [`${s.station}:${cat}`]: e.target.value }))
                      }
                    />
                    <span className="sla-unit">min</span>
                  </label>
                ))}
                <div className="sla-cat-hint">
                  Blank means this category uses the station budget above.
                </div>
              </div>
            )}
          </div>
        ))}
        <div className="sla-warn">
          <Ico icon={TriangleAlert} size={14} />
          <span>
            These budgets apply hospital-wide, to every station screen and every report — not just
            to your view of the board.
          </span>
        </div>
        <div className="sla-hint">
          <Ico icon={Lightbulb} size={14} />
          <span>
            <strong>Per category</strong> sets a different budget for one kind of patient — a longer
            doctor budget for red-category, a shorter one for in-control follow-ups. Anything left
            blank uses the station budget.
          </span>
        </div>
      </div>
      <div className="dr-foot">
        {(error || anyInvalid) && (
          <div className="dr-err" role="alert">
            {anyInvalid ? "Enter whole minutes from 1 to 600." : error}
          </div>
        )}
        <button type="button" className="mgr-btn" onClick={onClose}>
          {canEdit ? "Cancel" : "Close"}
        </button>
        {canEdit && (
          <button
            type="button"
            className="mgr-btn mgr-btn--primary"
            disabled={saving || anyInvalid}
            onClick={() => onSave({ draft, overrides })}
          >
            {saving ? "Saving…" : "Save budgets"}
          </button>
        )}
      </div>
    </div>
  );
}

const vitalsNote = (v) => {
  const parts = [
    v.bp && `BP ${v.bp}`,
    v.weight && `${v.weight} kg`,
    v.pulse && `Pulse ${v.pulse}`,
    v.spo2 && `SpO₂ ${v.spo2}%`,
    v.temp && `${v.temp}°`,
  ].filter(Boolean);
  const missing = [!v.bp && "BP", !v.weight && "weight"].filter(Boolean);
  return [parts.join(" · "), missing.length ? `${missing.join(" and ")} not entered` : ""]
    .filter(Boolean)
    .join(" — ");
};

const hoursMins = (m) =>
  m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`;

function TimelineModal({ visitId, card, canEditJourney, onClose, slaConfig }) {
  const { data, isLoading, isError, refetch } = useGiniflowTimeline(visitId);
  const editsConsult = canEditJourney && !!card && !card.online && !card.labOnly && !card.finished;
  const journey = useJourney(editsConsult ? visitId : null);
  const tick = useTick();
  const pausedAt = data?.visit?.paused_at ? new Date(data.visit.paused_at).getTime() : null;
  const now = dayClock(data?.visit?.visit_date, pausedAt ? Math.min(pausedAt, tick) : tick);
  useDismissable(!!visitId, onClose);
  if (!visitId) return null;
  const visit = data?.visit;
  const journeyStops = (data?.journeySteps || [])
    .filter((s) => s.status !== "skipped")
    .map((s) => s.chain_status);
  const seesChief = !journeyStops.length || journeyStops.includes("with_sd");
  const allSteps = data?.steps || [];
  // Samples given in the morning and a consultation checked in hours later are
  // two trips, not one journey. The timeline sorts every step by timestamp, so
  // the test legs of the first trip sort above "Checked in" and the modal reads
  // as if the patient waited for reports before arriving. They get their own leg.
  const checkedInAt = allSteps.find((s) => s.status === "checked_in")?.enteredAt || null;
  // Finished before check-in, not merely started before it: a report wait still
  // running when the patient arrives belongs to today's journey, not to the
  // earlier trip.
  const preArrival = checkedInAt
    ? allSteps.filter(
        (s) =>
          !BOOKING_STATUSES.has(s.status) &&
          new Date(s.enteredAt) < new Date(checkedInAt) &&
          (s.timestampOnly || (s.leftAt && new Date(s.leftAt) <= new Date(checkedInAt))),
      )
    : [];
  const steps = preArrival.length ? allSteps.filter((s) => !preArrival.includes(s)) : allSteps;
  const labTrack = data?.labTrack || [];
  const labGroups = labTrack
    .filter((step) => step.group)
    .reduce((groups, step) => {
      const g = groups.find((x) => x.key === step.group.key);
      if (g) g.steps.push(step);
      else groups.push({ ...step.group, steps: [step] });
      return groups;
    }, [])
    .sort((a, b) => a.index - b.index);
  const labStepRow = (step, key) => (
    <div className="tstep" key={key}>
      <div className={`ts-dot ${step.isCurrent ? "tsd-now" : "tsd-done"}`}>
        <Ico icon={step.isCurrent ? Circle : Check} size={step.isCurrent ? 8 : 11} />
      </div>
      <div className="ts-body">
        <div className="ts-name">{step.label}</div>
        <div className="ts-time">{clockAt(step.enteredAt)}</div>
      </div>
    </div>
  );
  const machineTrack = data?.machineTrack || [];
  const machineLive = (m) =>
    m.state === "running" ? (minutesSince(m.startedAt, now) ?? m.minutes) : m.minutes;
  const machineMinutes = machineTrack.reduce((sum, m) => sum + (machineLive(m) || 0), 0);
  const machineRooms = [...new Set(machineTrack.map((m) => m.room).filter(Boolean))];

  // The step the patient is standing in keeps counting while the modal is open;
  // finished steps are already fixed (GF-24).
  const liveWait = (step) =>
    step.isCurrent && step.stationMinutes === 0
      ? (minutesSince(step.restUntil || step.enteredAt, now) ?? step.waitMinutes)
      : step.waitMinutes;
  const liveTotal = (step) =>
    step.isCurrent ? liveWait(step) + step.stationMinutes : step.totalMinutes;
  const liveOver = (step) =>
    step.isCurrent && step.budgetMinutes
      ? Math.max(0, liveTotal(step) - step.budgetMinutes)
      : step.overBy;
  const liveColour = (step) =>
    step.isCurrent ? budgetColour(liveTotal(step), step.budgetMinutes) : step.colour;

  // GF-14: what has not happened yet, so the modal answers "what is left" as well
  // as "what has taken so long".
  const doneStatuses = new Set(steps.map((s) => s.status));
  const budgetFor = (status) =>
    slaConfig?.find((c) => c.station === STATUS_TO_SLA_KEY[status])?.budgetMinutes ?? null;
  const finished = isTerminalStatus(visit?.current_status);
  const onChain = isChainStatus(visit?.current_status);
  // A lab-only visit walks to the lab and goes home. Projecting the rest of the
  // chain listed With SD / MO, Waiting for consultant and At pharmacy as "still
  // to come" for a patient no consultant is going to see.
  const awayForTests = steps.some((s) => s.isCurrent && TEST_STEP_STATUSES.has(s.status));
  const chiefReview =
    awayForTests && doneStatuses.has("with_sd") && !visit?.labOnly
      ? [
          {
            status: "chief_review",
            label: "Back to Chief Endocrinologist for review",
            budget: budgetFor("with_sd"),
          },
        ]
      : [];
  const onlineJourney = visit?.online && (data?.journeySteps || []).length > 0;
  const onlineToCome = onlineJourney
    ? data.journeySteps
        .filter((s) => s.status === "pending" || s.status === "in_progress")
        .map((s) => ({
          status: s.id,
          label: s.label,
          budget: s.budget,
          stop: s.chain_status,
        }))
    : [];
  const nextStop = onlineToCome.findIndex(
    (s) => s.stop && chainIndex(s.stop) >= chainIndex(visit?.current_status),
  );
  const beforeNow = onChain && nextStop > 0 ? onlineToCome.slice(0, nextStop) : [];
  const seesConsultant = !journeyStops.length || journeyStops.includes("with_doctor");
  const notInJourney = (status) =>
    (!seesConsultant && CONSULTANT_ONLY.has(status)) || (!seesChief && CHIEF_ONLY.has(status));
  const projected =
    !onChain || visit?.labOnly
      ? []
      : onlineJourney
        ? onlineToCome.slice(beforeNow.length)
        : CHAIN.slice(CHAIN.indexOf("checked_in"))
            .filter(
              (status) =>
                chainIndex(status) > chainIndex(visit.current_status) &&
                !doneStatuses.has(status) &&
                !WAIT_ONLY.has(status) &&
                !notInJourney(status),
            )
            .map((status) => ({
              status,
              label: STATUS_LABEL[status] || status,
              budget: budgetFor(status),
            }));
  const reportsToCome = data?.reportsPending
    ? [{ status: "reports_pending", label: STATUS_LABEL.results_received, budget: null }]
    : [];
  const stillToCome = [...reportsToCome, ...chiefReview, ...projected];
  const stepsLeft = stillToCome.length + beforeNow.length;
  // Elapsed since check-in, not the sum of the step durations. Summing counted
  // a pre-arrival report wait the floor never owned and silently dropped the
  // hours between the reports being ready and the patient coming back, so the
  // figure matched neither clock and was still judged against the journey SLA.
  const endedAt = finished ? steps.at(-1)?.enteredAt : null;
  const floorStartedAt =
    checkedInAt && !visit?.labOnly && !visit?.rest_skipped
      ? new Date(new Date(checkedInAt).getTime() + VITALS_REST_MINUTES * 60000).toISOString()
      : checkedInAt;
  const journeySoFar =
    (floorStartedAt
      ? minutesSince(floorStartedAt, endedAt ? new Date(endedAt).getTime() : now)
      : null) ?? steps.reduce((sum, st) => sum + liveTotal(st), 0);
  // Measured from when the last pre-arrival step happened, not from its leftAt:
  // the segment stitcher stretches a segment's end to the next step, which here
  // is check-in itself, so leftAt would always report a zero gap.
  const reportsBeforeArrival = preArrival.some((s) => s.status === "results_received");
  const preArrivalGap =
    preArrival.length && checkedInAt
      ? minutesSince(preArrival.at(-1).enteredAt, new Date(checkedInAt).getTime())
      : null;
  const journeyTarget =
    (onlineJourney && visit.journey_max_minutes) ||
    slaConfig?.find((c) => c.station === "total_journey")?.budgetMinutes ||
    null;

  // On a leg that finished before the patient checked in, "Waiting for reports"
  // reads as still pending. The wait is over and the reports are in — say so.
  const labelBeforeArrival = (step) => {
    if (step.status !== "reports_wait") return step;
    const what = step.label.replace(/^Waiting for /, "");
    const label = `${what === "reports" ? "lab reports" : what} done`;
    return { ...step, label: label[0].toUpperCase() + label.slice(1) };
  };

  const stepTimes = (step) => {
    const arrived = clockAt(step.enteredAt);
    const atStation =
      step.stationAt && step.stationAt !== step.enteredAt ? clockAt(step.stationAt) : null;
    const queued =
      atStation && step.waitStatus && step.waitStatus !== "checked_in"
        ? `Queued ${arrived} · `
        : "";
    const start = atStation || arrived;
    if (step.isCurrent) return `${queued}Since ${start}`;
    const left = step.leftAt && !step.timestampOnly ? clockAt(step.leftAt) : null;
    return `${queued}${start}${left && left !== start ? ` – ${left}` : ""}`;
  };

  const withCheckIn = (step) =>
    step.waitStatus === "checked_in" && step.stationAt && step.stationAt !== step.enteredAt
      ? [
          {
            status: "checked_in",
            label: STATUS_LABEL.checked_in,
            timestampOnly: true,
            enteredAt: step.enteredAt,
            isCurrent: false,
          },
          step,
        ]
      : [step];

  const toComeRow = (step) => (
    <div className="tstep" key={step.status}>
      <div className="ts-dot tsd-next">
        <Ico icon={Circle} size={8} />
      </div>
      <div className="ts-body">
        <div className="ts-name dim">{step.label}</div>
        <span className="ts-dur tsd-next-dur">
          {step.budget ? `still to come · ${step.budget}m budget` : "still to come"}
        </span>
      </div>
    </div>
  );

  const stepRow = (step, i) => (
    <div className="tstep" key={`${step.status}-${i}`}>
      <div className={`ts-dot ${step.isCurrent ? "tsd-now" : "tsd-done"}`}>
        <Ico icon={step.isCurrent ? Circle : Check} size={step.isCurrent ? 8 : 11} />
      </div>
      <div className="ts-body">
        <div className="ts-name">
          {step.label}
          {step.visits > 1 && <span className="ts-visits">· {step.visits} visits</span>}
        </div>
        <div className="ts-time">{stepTimes(step)}</div>
        {!step.timestampOnly && (
          <span
            className={`ts-dur ${
              liveColour(step) === "red"
                ? "tsd-r"
                : liveColour(step) === "amber"
                  ? "tsd-a"
                  : liveColour(step) === "green"
                    ? "tsd-g"
                    : "tsd-n"
            }`}
          >
            {step.unrecorded ? (
              <span className="ts-unrecorded">
                <strong>
                  <Ico icon={TriangleAlert} size={11} /> {step.totalMinutes}m — UNRECORDED
                </strong>
                <span className="ts-unrecorded-detail">
                  No station screen was used, so what happened in here was never recorded.
                </span>
              </span>
            ) : (
              `${liveWait(step)}m wait + ${step.stationMinutes}m station${
                liveOver(step) ? ` — ${liveOver(step)}m OVER budget` : ""
              }`
            )}
          </span>
        )}
        {step.meta?.correction && (
          <div className="ts-note">
            Reopened after the visit was closed
            {step.meta.reason ? ` — ${step.meta.reason}` : ""}
          </div>
        )}
        {step.meta?.vitals &&
          (step.status === "vitals_recorded" ||
            (!step.awaitingLab && !steps.some((x) => x.status === "vitals_recorded"))) && (
            <div className="ts-note">{vitalsNote(step.meta.vitals)}</div>
          )}
      </div>
    </div>
  );

  return (
    <div className="tmodal open" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tbox" role="dialog" aria-modal="true" aria-labelledby="mgr-timeline-title">
        <div className="tb-hd">
          <span className="tb-av" aria-hidden="true">
            {initials(visit?.name || card?.name || "Patient")}
          </span>
          <div className="tb-who">
            <h2 className="tb-name" id="mgr-timeline-title">
              {visit?.name || card?.name || "Patient"}{" "}
              {visit?.labOnly && (
                <span
                  className="pc-lo"
                  title="Registered for samples only — no consultation booked"
                >
                  LAB ONLY
                </span>
              )}
              {visit?.online && (
                <span className="pc-lo" title="Online consultation — not seen on the floor">
                  ONLINE
                </span>
              )}
              {visit?.current_status === "back_for_tests" && (
                <span
                  className="pc-lo"
                  title="Exited, then sent back for tests ordered after the visit"
                >
                  BACK FOR TESTS
                </span>
              )}
            </h2>
            <div className="tb-meta">
              {visit
                ? `${visit.age}${(visit.sex || "")[0] || ""} · ${visit.file_no} · Visit ${visit.visit_number}`
                : "—"}
            </div>
          </div>
          <button type="button" className="mgr-x" autoFocus onClick={onClose} aria-label="Close">
            <Ico icon={X} size={16} />
          </button>
        </div>
        <div className="tb-body">
          {!isLoading && steps.length > 0 && (
            <div className="ts-summary">
              <Ico icon={Clock} size={14} />
              <span>
                {journeySoFar}m in the building
                {journeyTarget && !visit?.labOnly ? ` of a ${journeyTarget}m target` : ""}
                {preArrivalGap !== null
                  ? ` · ${reportsBeforeArrival ? "reports ready" : "tests done"} ${hoursMins(
                      preArrivalGap,
                    )} before check-in`
                  : ""}
                {finished
                  ? " · journey complete"
                  : stepsLeft
                    ? ` · ${stepsLeft} step${stepsLeft === 1 ? "" : "s"} left`
                    : ""}
              </span>
            </div>
          )}
          {visit && (
            <VisitReports visitId={visitId} patient={{ name: visit.name, fileNo: visit.file_no }} />
          )}
          {journey.data && !journey.data.finished && (
            <ConsultChoiceControl
              className="tb-edit"
              visitId={visitId}
              steps={journey.data.steps}
              visitStatus={journey.data.visitStatus}
              patient={card}
            />
          )}
          {isLoading && <LoadingRows label="Loading the visit…" />}
          {isError && !data && (
            <div className="td-empty" role="alert">
              <Ico icon={CircleAlert} size={22} />
              Could not load this visit.
              <button type="button" className="mgr-btn" onClick={() => refetch()}>
                Try again
              </button>
            </div>
          )}
          {preArrival.length > 0 && (
            <div className="ts-track-hd">
              <Ico icon={Hourglass} size={12} /> Before check-in at {clockAt(checkedInAt)} — lab
              work already done
            </div>
          )}
          {preArrival.map((step, i) => stepRow(labelBeforeArrival(step), `pre-${i}`))}
          {preArrival.length > 0 && (
            <div className="ts-track-hd">
              <Ico icon={Hospital} size={12} /> The consultation journey — from check-in
            </div>
          )}
          {steps
            .flatMap(withCheckIn)
            .flatMap((step) => (step.isCurrent ? [...beforeNow, step] : [step]))
            .map((step, i) =>
              step.isCurrent || !beforeNow.includes(step) ? stepRow(step, i) : toComeRow(step),
            )}
          {stillToCome.map(toComeRow)}
          {labTrack.length > 0 && (
            <>
              <div className="ts-track-hd">
                <Ico icon={FlaskConical} size={12} /> Lab track — runs alongside the journey above
              </div>
              {labTrack
                .filter((step) => !step.group)
                .map((step, i) => labStepRow(step, `lab-${step.status}-${i}`))}
              {labGroups.map((g) => (
                <Fragment key={`lab-group-${g.key}`}>
                  <div className="ts-group-hd">
                    <Ico icon={g.done ? Check : Circle} size={g.done ? 11 : 8} /> {g.title}
                  </div>
                  {g.steps.map((step, i) => labStepRow(step, `lab-${g.key}-${i}`))}
                </Fragment>
              ))}
            </>
          )}
          {machineTrack.length > 0 && (
            <>
              <div className="ts-track-hd">
                <Ico icon={Activity} size={12} />{" "}
                {machineRooms.length > 1 ? `${machineRooms.join(", ")} tests` : "Machine tests"} —{" "}
                {machineMinutes}m on the machines
              </div>
              {machineTrack.map((m) => (
                <div className="tstep" key={m.orderId}>
                  <div
                    className={`ts-dot ${
                      m.state === "done"
                        ? "tsd-done"
                        : m.state === "running"
                          ? "tsd-now"
                          : "tsd-next"
                    }`}
                  >
                    <Ico
                      icon={m.state === "done" ? Check : Circle}
                      size={m.state === "done" ? 11 : 8}
                    />
                  </div>
                  <div className="ts-body">
                    <div className={`ts-name${m.state === "waiting" ? " dim" : ""}`}>
                      {m.room ? `${m.room} · ${m.label}` : m.label}
                    </div>
                    <div className="ts-time">
                      {m.state === "done"
                        ? m.startedAt
                          ? `${clockAt(m.startedAt)} → ${clockAt(m.doneAt)}`
                          : `Done ${clockAt(m.doneAt)}`
                        : m.state === "running"
                          ? `Since ${clockAt(m.startedAt)}`
                          : `Ordered ${clockAt(m.orderedAt)}`}
                    </div>
                    <span className={`ts-dur ${m.state === "waiting" ? "tsd-next-dur" : "tsd-n"}`}>
                      {m.state === "waiting"
                        ? "not started yet"
                        : m.state === "done" && !m.startedAt
                          ? "start was not recorded"
                          : `${machineLive(m) ?? 0}m on the machine`}
                    </span>
                  </div>
                </div>
              ))}
            </>
          )}
          {visit?.labOnly && !isLoading && (
            <div className="ts-note">
              <Ico icon={FlaskConical} size={12} /> Lab only — booked for the test alone. These are
              the steps the hospital actually timestamped; there is no consultation stage to show or
              to judge against a budget.
            </div>
          )}
          {visit?.blocked_reason && (
            <div className="ts-note ts-blocked">
              <Ico icon={Ban} size={12} /> {visit.blocked_reason}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Clicking a stat tile filters the board to the patients that number counts, so
// "14 over budget" answers "which 14?" without leaving the screen. A tile with no
// patient list behind it (the booked total counts appointments, which have no
// visit row yet) is not clickable.
const STAT_FILTERS = {
  inBuilding: {
    label: "In building now",
    match: (card) => !card.finished,
  },
  completed: {
    label: "Completed",
    match: (card) => card.finished,
  },
  // Both of these skip samples-only patients, to stay in step with the server's
  // own count (board.js getDayStats): they are judged against a queue they are
  // not in, so they belong in neither the over-budget list nor the within-SLA
  // one. A filter that disagreed with the tile it opens would show seven cards
  // under a count of four.
  overBudget: {
    label: "Over time budget",
    match: (card) => !card.finished && !card.labOnly && card.statusColour === "red",
  },
  withCoordinator: {
    label: "With Care Coordinator",
    match: (card) => !!card.coordinator?.waiting,
  },
  blocked: {
    label: "Blocked",
    // The status is authoritative; the reason is its text (GF-18).
    match: (card) => card.status === "blocked_reports",
  },
  withinSla: {
    label: "Within SLA",
    match: (card) => !card.finished && !card.labOnly && card.statusColour !== "red",
  },
  // The average is a number, not a set — but the journeys behind it are a set,
  // and those are what a coordinator wants when the average looks wrong. Making
  // it clickable keeps every tile in the strip behaving the same way; one inert
  // box among five buttons reads as broken rather than as different.
  avgJourney: {
    label: "Journeys behind today's average",
    match: (card) => card.finished,
  },
};

const STAT_TILES = [
  { key: "inBuilding", icon: Users, tone: "floor", label: "In building now", sub: "on the floor" },
  { key: "completed", icon: CircleCheck, tone: "good", label: "Completed", sub: "left today" },
  {
    key: "overBudget",
    icon: Timer,
    tone: "over",
    label: "Over time budget",
    sub: "need attention",
  },
  { key: "blocked", icon: Ban, tone: "warn", label: "Blocked", sub: "reports / payment" },
  {
    key: "withCoordinator",
    icon: Handshake,
    tone: "floor",
    label: "With Care Coordinator",
    sub: "nobody waiting",
  },
  {
    key: "avgJourney",
    icon: Clock,
    tone: "floor",
    label: "Avg journey today",
    sub: "check-in to exit",
  },
  {
    key: "withinSla",
    icon: ShieldCheck,
    tone: "good",
    label: "Within SLA",
    sub: "transitions today",
  },
];

export default function FlowManagerPage() {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const canEditSla = hasCapability(role, CAP.GINIFLOW_SLA_ADMIN);
  const canManageQueue = hasCapability(role, CAP.GINIFLOW_MANAGE_QUEUE);
  const canEditJourney = canManageQueue || hasCapability(role, CAP.GINIFLOW_STATION_RECEPTION);
  const canToken = hasCapability(role, CAP.GINIFLOW_TOKEN_ASSIGN);
  // Reassigning is the coordinator's triage capability, not the queue one: a
  // lab tech holding GINIFLOW_BOARD reads this board too, and moving a patient
  // onto a consultant's list is the same decision the triage board gates.
  const canAssign = hasCapability(role, CAP.GINIFLOW_TRIAGE);
  const canSeeReports = hasCapability(role, CAP.GINIFLOW_REPORTS);
  const queryClient = useQueryClient();
  const now = useTick();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
  const [testsDueOpen, setTestsDueOpen] = useState(false);
  const [statFilter, setStatFilter] = useState(null);
  const [openVisit, setOpenVisit] = useState(null);
  const [slaError, setSlaError] = useState("");
  const [date, setDate] = useState(null);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState(null);
  const [drag, setDrag] = useState(null);
  const [pendingMove, setPendingMove] = useState(null);
  const toastTimer = useRef(null);

  const debouncedSearch = useDebounced(search, 250);
  const { data: searchData, isFetching: searching } = useGiniflowSearch(debouncedSearch, date);
  const { data, isLoading, isError, error, dataUpdatedAt, refetch } = useGiniflowBoard(date);
  const testsDueQuery = useGiniflowTestsDue(date);
  const testsDueByVisit = useMemo(
    () =>
      new Map(
        (testsDueQuery.data?.patients || []).map((patient) => [
          String(patient.visitId),
          { due: patient.due, date: testsDueQuery.data.date },
        ]),
      ),
    [testsDueQuery.data],
  );
  const expired = error?.response?.status === 401;
  const pauseVisit = useGiniflowPauseVisit();
  const releaseStation = useGiniflowReleaseStation();
  const resumeVisit = useGiniflowResumeVisit();
  const setPriorityMutation = useGiniflowSetPriority(date);
  const reorderMutation = useGiniflowReorder(date);
  const moveMutation = useGiniflowMove(date, data?.slaConfig || []);
  const assignMutation = useAssignVisit();
  // Only fetched for the role that can act on it, and cached for five minutes by
  // the hook — the roster does not change during a clinic.
  const { data: staffData } = useTriageStaff(date, canAssign);
  const allStaff = canAssign ? staffData?.staff || [] : [];
  const isRxMo = (d) => String(d.role || "").toLowerCase() === "rx_mo";
  const staff = allStaff.filter((d) => !isRxMo(d));
  const rxMos = allStaff.filter(isRxMo);

  // A display left open overnight would keep asking for yesterday. When the IST
  // date rolls over, drop back to "today" and refetch (GF: day rollover).
  const istDay = new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  useEffect(() => {
    if (!date) queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
  }, [istDay, date, queryClient]);

  // One connection for the whole board: the server says a visit moved, the
  // queries it affects refetch through the API (12-REALTIME-PLAN.md).
  const live = useGiniflowLive({ date: date || istDay });

  // The wall display's own clock may drift; every timer is measured against the
  // server's, so the offset between the two is applied to each tick.
  const offsetMs = useMemo(
    () => (data?.serverTime ? dataUpdatedAt - new Date(data.serverTime).getTime() : 0),
    [data?.serverTime, dataUpdatedAt],
  );

  const [notifying, setNotifying] = useState(false);

  // Which desk a bottleneck column belongs to. The board's columns and the
  // station screens are different vocabularies — `wait_doctor` is a queue and
  // `doctor` is a desk — so the mapping is written once, here, against the
  // actual keys in BOARD_COLUMNS.
  const NOTIFY_TARGET = {
    // Checked in but not yet seen: the queue is the vitals desk's to call from.
    checked_in: ["vitals"],
    vitals: ["vitals"],
    sd: ["mo"],
    wait_doctor: ["doctor"],
    doctor: ["doctor"],
    pharmacy: ["pharmacy"],
    // The lab track stalls at either of two desks — an unpaid order is
    // reception's, an uncollected sample is the lab's — and the column does not
    // say which. Both are told rather than guessing and telling the wrong one.
    lab: ["lab", "reception"],
    machine: ["machine", "reception"],
    xray: ["xray", "reception"],
    echo: ["echo", "reception"],
    // `done` is not a queue and has no desk, so it falls through to the refusal
    // below rather than being silently mapped somewhere.
  };

  const notifyStations = async (bn) => {
    const stations = NOTIFY_TARGET[bn?.station];
    if (!stations?.length) return showToast("No station desk owns that column");
    const station = stations.join(" and ");
    setNotifying(true);
    try {
      const text = `${bn.label}: ${bn.count} waiting, avg ${bn.avgMinutes} min against a ${bn.budgetMinutes} min budget.`;
      const { data } = await api.post("/api/giniflow/notify", { stations, text });
      // Said plainly when nothing went out. A green tick over an undelivered
      // message is worse than an honest failure — the coordinator would think
      // the desk had been told.
      if (!data?.delivered) showToast("Could not reach the station screens — tell them directly");
      else if (data.reachable) showToast(`Sent to ${station}`, CircleCheck);
      else showToast(`Sent, but no ${station} screen can receive it yet — tell them directly`);
    } catch (e) {
      showToast(e?.response?.data?.error || "Could not send that");
    } finally {
      setNotifying(false);
    }
  };

  const showToast = (text, icon = CircleAlert) => {
    setToast({ text, icon });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  };

  // A rejected rearrangement is the manager's mis-drop, not a fault: say what the
  // floor can do about it instead of echoing the chain's internal status names.
  const queueError = (e) => {
    const message = e?.response?.data?.error || "";
    if (e?.response?.status === 403)
      return showToast("Your role cannot rearrange the floor board.");
    if (message.startsWith("Illegal transition"))
      return showToast("Move one station at a time — a patient cannot skip a station.");
    return showToast(message || "That move was not accepted — the board is unchanged.");
  };

  const onPriority = (visitId, priority, reason) =>
    setPriorityMutation.mutate({ visitId, priority, reason }, { onError: queueError });

  const pauseErr = (e) =>
    showToast(e?.response?.data?.error || "Could not record that — nothing changed");

  const onPause = (visitId, name) =>
    pauseVisit.mutate(
      { visitId },
      {
        onSuccess: () =>
          showToast(`${name} paused — their clocks are held until they are back`, Pause),
        onError: pauseErr,
      },
    );

  const onResume = (visitId, name) =>
    resumeVisit.mutate(
      { visitId },
      {
        onSuccess: (r) =>
          showToast(
            r?.restarted
              ? `${name} is back — their wait starts from now`
              : `${name} resumed — the break is left out of their waiting time`,
            Play,
          ),
        onError: pauseErr,
      },
    );

  const onRelease = (visitId, name, reason) =>
    releaseStation.mutate(
      { visitId, reason },
      {
        onSuccess: () => showToast(`${name} released — any station can take them now`, LockOpen),
        onError: pauseErr,
      },
    );

  // The name comes from the roster the menu drew, not from the response:
  // assign() reports doctors.short_name, which part of the roster leaves null.
  const onAssign = (visitId, doctorId, doctorName) =>
    assignMutation.mutate(
      { visitId, assignedDoctorId: doctorId },
      {
        onSuccess: (data) =>
          showToast(
            data?.assignment?.billing?.change_id
              ? `${doctorLabel(doctorName)} assigned — the Billing Counter will settle the fee difference`
              : data?.assignment?.billing?.draft
                ? `${doctorLabel(doctorName)} assigned — the draft bill now carries the new fee`
                : `${doctorLabel(doctorName)} assigned`,
            CircleCheck,
          ),
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not assign that patient — nothing changed"),
      },
    );

  const onAssignRxMo = (visitId, rxMoId, name) =>
    assignMutation.mutate(
      { visitId, rxMoId },
      {
        onSuccess: () =>
          showToast(rxMoId ? `${name} will write the prescription` : "MO removed", CircleCheck),
        onError: (e) =>
          showToast(e?.response?.data?.error || "Could not assign the MO — nothing changed"),
      },
    );

  const onReorder = (columnKey, visitIds) =>
    reorderMutation.mutate(
      { columnKey, visitIds },
      {
        onError: queueError,
        // A reorder that silently drops the cards that moved on mid-drag would
        // tell the manager the board did what they asked when it did not (BQ-08).
        onSuccess: (r) =>
          r?.ignored?.length &&
          showToast(
            `${r.ignored.length} patient${r.ignored.length === 1 ? " had" : "s had"} already moved on — the rest were reordered`,
          ),
      },
    );

  const runMove = (visitId, column) => {
    setDrag(null);
    moveMutation.mutate({ visitId, column }, { onError: queueError });
  };

  // Done is the one drop that ends a visit on the board. Under append-only rules
  // a correction can only be a further forward event, and there are none left —
  // so a mis-drop on a touch wall display would be permanent. It asks first
  // (BQ-03); every other column applies straight away.
  const onMove = (visitId, column, name, fileNo) => {
    if (column !== "done") return runMove(visitId, column);
    setDrag(null);
    setPendingMove({ visitId, column, name, fileNo });
  };

  const saveSla = useMutation({
    mutationFn: async ({ draft, overrides }) => {
      // Flat "station:category" keys back into the {category: minutes} shape the
      // column holds. A blank input drops out, which is how a category is
      // returned to the station budget — the server COALESCEs an absent field
      // but honours an explicit {}.
      const budgets = Object.entries(draft).map(([station, value]) => {
        const categoryOverrides = Object.fromEntries(
          Object.entries(overrides)
            .filter(([k, v]) => k.startsWith(`${station}:`) && String(v).trim() !== "")
            .map(([k, v]) => [k.slice(station.length + 1), parseInt(v, 10)]),
        );
        return { station, budgetMinutes: parseInt(value, 10), categoryOverrides };
      });
      return (await api.patch("/api/giniflow/sla-config", { budgets })).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["giniflow", "board"] });
      setDrawerOpen(false);
      setSlaError("");
      showToast("Time budgets saved — all timers recalculated", CircleCheck);
    },
    onError: (e) =>
      setSlaError(
        e?.response?.status === 403
          ? "Your role cannot change time budgets."
          : e?.response?.data?.error || "Could not save budgets — nothing was changed.",
      ),
  });

  if (isLoading && !data) return <BoardSkeleton />;
  if (expired)
    return (
      <BoardMessage title="Session expired" text="Sign in again to keep the floor board live." />
    );
  if (isError && !data)
    return (
      <BoardMessage
        title="Board unavailable"
        text="The floor could not be loaded. It keeps retrying on its own."
        onRetry={refetch}
      />
    );

  const { columns = [], stats = {}, bottleneck, stationAverages = [], slaConfig = [] } = data || {};
  const boardNow = dayClock(date, now);
  const ageSeconds = Math.round((now - dataUpdatedAt) / 1000);
  const stale = !live && ageSeconds > 45;

  const filter = statFilter ? STAT_FILTERS[statFilter] : null;
  const withCoordinator = columns
    .flatMap((col) => col.cards)
    .filter((card) => card.coordinator?.waiting);
  const longestWithCoordinator = Math.max(
    0,
    ...withCoordinator.map((card) => card.coordinator.minutes || 0),
  );
  const searchActive = debouncedSearch.trim().length >= 2;
  const searchIds = searchActive
    ? new Set((searchData?.results || []).map((r) => r.visitId))
    : null;

  const shownColumns =
    filter || searchIds
      ? columns.map((col) => {
          const cards = col.cards.filter(
            (c) => (!filter || filter.match(c)) && (!searchIds || searchIds.has(c.id)),
          );
          return { ...col, cards, count: cards.length };
        })
      : columns;
  const clearFilters = () => {
    setStatFilter(null);
    setSearch("");
  };
  const onDate = (day) => setDate(day === istDay ? null : day);
  const tileFacts = {
    inBuilding: { value: stats.inBuilding ?? 0, sub: `of ${stats.booked ?? 0} booked` },
    completed: {
      value: stats.completed ?? 0,
      sub: stats.avgCompletedMinutes ? `avg ${stats.avgCompletedMinutes} min` : "none yet",
    },
    overBudget: { value: stats.overBudget ?? 0 },
    blocked: { value: stats.blocked ?? 0 },
    withCoordinator: {
      value: withCoordinator.length,
      sub: withCoordinator.length ? `longest ${longestWithCoordinator}m` : "nobody waiting",
    },
    avgJourney: {
      value: stats.avgCompletedMinutes ? `${stats.avgCompletedMinutes}m` : "—",
      sub: `target ${stats.journeyTargetMinutes}m${
        !stats.avgCompletedMinutes
          ? ""
          : stats.avgCompletedMinutes <= stats.journeyTargetMinutes
            ? " · on track"
            : " · over target"
      }`,
    },
    withinSla: {
      value: stats.withinSlaPct == null ? "—" : `${stats.withinSlaPct}%`,
      sub: `${stats.slaTransitions ?? 0} transitions`,
    },
  };
  const filteredCount =
    filter || searchIds ? new Set(shownColumns.flatMap((c) => c.cards.map((x) => x.id))).size : 0;
  // A reorder sends the column's whole order, so it can only be done against the
  // whole column. Dragging a filtered column would write positions for the cards
  // that happen to be visible and leave everyone else unplaced beneath them.
  const hiding = !!filter || searchActive;
  const canRearrange = canManageQueue && !hiding && !date;
  // Pausing is not rearranging. A filter or a search only makes the ORDER of a
  // column unknowable, and a past date has no clock left to hold — neither says
  // anything about one patient stepping out, so the card menu survives both.
  const canUseCardMenu = canManageQueue && !date;

  return (
    <div className="gf mgr-room">
      <StationBar
        icon={<Ico icon={Workflow} size={16} />}
        title="Flow Manager"
        sub={`${longDay(date || istDay)} · ${clockAt(now)}`}
        stale={stale}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label="Search today's patients"
              placeholder="Name, file no, phone…"
              alwaysOpen
            />
            <StationDateFilter
              date={date}
              today={istDay}
              onDate={onDate}
              label="Board date"
              inline
            />
          </>
        }
      >
        {canSeeReports && (
          <Link className="station-bar-btn" to="/giniflow/reports">
            <Ico icon={ChartColumn} size={14} /> Day report
          </Link>
        )}
        {canToken && (
          <button
            type="button"
            className="station-bar-btn"
            data-gf-toggle
            onClick={() => setTokensOpen(true)}
          >
            <Ico icon={Ticket} size={14} /> Chief tokens
          </button>
        )}
        <button
          type="button"
          className="station-bar-btn"
          data-gf-toggle
          onClick={() => setTestsDueOpen(true)}
        >
          <Ico icon={Stethoscope} size={14} /> Tests due
          {testsDueByVisit.size > 0 && <span className="mgr-n">{testsDueByVisit.size}</span>}
        </button>
        <button
          type="button"
          className="station-bar-btn"
          data-gf-toggle
          onClick={() => setDrawerOpen(true)}
        >
          <Ico icon={Settings} size={14} /> Time budgets
        </button>
      </StationBar>

      <StationPastDayBanner
        date={date}
        onToday={() => setDate(null)}
        hint="this board is for viewing only"
      />

      <div className="lab-queue mgr-tiles">
        <div
          className="stats lab-tiles"
          role="group"
          aria-label="Day totals — select one to filter the board"
        >
          {STAT_TILES.map((tile) => (
            <Tile
              key={tile.key}
              ready
              icon={tile.icon}
              tone={tile.tone}
              label={tile.label}
              value={tileFacts[tile.key].value}
              sub={tileFacts[tile.key].sub ?? tile.sub}
              pressed={statFilter === tile.key}
              onPress={() => setStatFilter(statFilter === tile.key ? null : tile.key)}
            />
          ))}
        </div>
      </div>

      {(filter || searchActive) && (
        <div className="filter-bar">
          <Ico icon={!searching && filteredCount === 0 ? SearchX : Search} size={14} />
          <span className="fb-t" role="status">
            {searching && searchActive ? (
              "Searching…"
            ) : (
              <>
                Showing <strong>{filteredCount}</strong> patient
                {filteredCount === 1 ? "" : "s"}
                {filter ? ` · ${filter.label}` : ""}
                {searchActive ? ` · matching "${debouncedSearch.trim()}"` : ""}
                {searchActive && (searchData?.results?.length || 0) > filteredCount
                  ? ` — ${searchData.results.length - filteredCount} more matched but have left the floor`
                  : ""}
                {canManageQueue ? " · rearranging is off while the board is filtered" : ""}
              </>
            )}
          </span>
          <button type="button" className="mgr-btn" onClick={clearFilters}>
            <Ico icon={X} size={13} /> Clear
          </button>
        </div>
      )}

      {bottleneck && (
        <div className="bottleneck">
          <div className="bn-ico">
            <Ico icon={Siren} size={18} />
          </div>
          <div className="bn-t">
            <strong>Bottleneck: {bottleneck.label}</strong> — {bottleneck.count} patient
            {bottleneck.count === 1 ? "" : "s"} queued, avg wait{" "}
            <strong>{bottleneck.avgMinutes} min</strong> against {bottleneck.budgetMinutes} min
            budget.
            {bottleneck.longest
              ? ` Longest: ${bottleneck.longest.name} ${bottleneck.longest.minutes}m.`
              : ""}{" "}
            Suggest: {bottleneck.suggestion}
          </div>
          <button
            type="button"
            className="mgr-btn bn-btn"
            disabled={notifying}
            onClick={() => notifyStations(bottleneck)}
          >
            <Ico icon={Send} size={13} /> {notifying ? "Sending…" : "Notify stations"}
          </button>
        </div>
      )}

      <div className="board-wrap">
        <div className={`board${drag ? " dragging" : ""}`}>
          {shownColumns.map((column) => (
            <Column
              key={column.key}
              testsDue={testsDueByVisit}
              column={column}
              offsetMs={offsetMs}
              now={boardNow}
              onOpen={(c) => setOpenVisit(c)}
              canManage={canRearrange}
              canMenu={canUseCardMenu}
              drag={drag}
              onDragStart={(card) =>
                setDrag({
                  id: card.id,
                  name: card.name,
                  fileNo: card.fileNo,
                  column: card.column,
                  status: card.status,
                  resumeStatus: card.resumeStatus,
                })
              }
              onDragEnd={() => setDrag(null)}
              onReorder={onReorder}
              onMove={onMove}
              onPriority={onPriority}
              onPause={onPause}
              onResume={onResume}
              onRelease={onRelease}
              canAssign={canAssign}
              staff={staff}
              onAssign={onAssign}
              rxMos={rxMos}
              onAssignRxMo={onAssignRxMo}
            />
          ))}
        </div>
      </div>

      <StationAverages stations={stationAverages} />

      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}
      {tokensOpen && <div className="drawer-backdrop" onClick={() => setTokensOpen(false)} />}
      {testsDueOpen && <div className="drawer-backdrop" onClick={() => setTestsDueOpen(false)} />}
      <TestsDueDrawer
        open={testsDueOpen}
        boardDate={date || istDay}
        today={istDay}
        onClose={() => setTestsDueOpen(false)}
      />
      {canToken && (
        <TokenDrawer open={tokensOpen} date={date || istDay} onClose={() => setTokensOpen(false)} />
      )}
      <SlaDrawer
        open={drawerOpen}
        slaConfig={slaConfig}
        canEdit={canEditSla}
        saving={saveSla.isPending}
        onClose={() => setDrawerOpen(false)}
        onSave={saveSla.mutate}
        error={slaError}
      />
      <ConfirmModal
        open={Boolean(pendingMove)}
        variant="brand"
        title={`Send ${pendingMove?.name} to Done?`}
        message={
          <>
            <strong>
              {pendingMove?.name}
              {pendingMove?.fileNo ? ` (${pendingMove.fileNo})` : ""}
            </strong>
            <br />
            Records the medicines as dispensed and ends this journey on the board. Gini Flow&apos;s
            log only moves forward, so it cannot be undone from here.
          </>
        }
        confirmLabel="Yes — dispensed, done"
        focusConfirm
        onCancel={() => setPendingMove(null)}
        onConfirm={() => {
          runMove(pendingMove.visitId, pendingMove.column);
          setPendingMove(null);
        }}
      />
      {openVisit && (
        <TimelineModal
          visitId={openVisit.id}
          card={openVisit}
          canEditJourney={canEditJourney}
          slaConfig={slaConfig}
          onClose={() => setOpenVisit(null)}
        />
      )}
      {toast && (
        <div className="toast show" role="status">
          <Ico icon={toast.icon} size={15} /> {toast.text}
        </div>
      )}
    </div>
  );
}
