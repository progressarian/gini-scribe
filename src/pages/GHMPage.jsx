import { useState, useEffect, useCallback, useMemo, useRef, Fragment } from "react";
import AppDateFlag from "../components/requests/AppDateFlag";
import { setFromApp, useAppDateRequests } from "../queries/hooks/useDateRequests";
import {
  ArrowRight,
  ArrowUp,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Download,
  FileText,
  FolderOpen,
  Hospital,
  House,
  MapPin,
  Maximize2,
  Minimize2,
  MoveDown,
  MoveRight,
  MoveUp,
  Pencil,
  Phone,
  PhoneCall,
  Users,
  Plus,
  RefreshCw,
  Rows3,
  Search,
  Smartphone,
  Star,
  Sunrise,
  Trash2,
  UserPlus,
  X,
  RotateCcw,
  CalendarArrowDown,
  CalendarX,
  History,
  CalendarClock,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import "./GHMPage.css";
import { istClock } from "../../shared/homeCollection.js";
import useAuthStore from "../stores/authStore";
import {
  SLOT_REASON,
  slotOptions,
  slotOptionLabel,
  slotReason,
  useSlotCatalog,
  ARRIVAL_TIME_RANGES,
} from "../lib/slotAvailability.js";
import { ApprovalBadge, ApprovalsProvider } from "../components/booking/ApprovalBadge";
import { capacityNote, PATIENT_TYPES } from "../../shared/slotCapacity";
import ConsultantSlotsPanel from "../components/ghm/ConsultantSlotsPanel";
import DecidedRequests from "../components/ghm/DecidedRequests";
import CallOutcomePrompt from "../components/ghm/CallOutcomePrompt";
import PreferredDateCell from "../components/ghm/PreferredDateCell";
import { exportWatiWorkbook } from "../lib/ghmWatiExport.js";
import { CAPABILITIES as CAP, hasAnyCapability, hasCapability } from "../../shared/permissions";
import ConfirmModal from "../components/ui/ConfirmModal.jsx";
import { PATIENT_CATEGORIES } from "../../shared/patientCategories.js";
import {
  ATTEMPT_OUTCOMES,
  CALL_STATUSES,
  NO_ATTEMPT_STATUSES,
  UNREACHABLE_STATUSES,
  callColor,
  callLabel,
} from "../../shared/callStatuses.js";
import { slotDoctorKey, slotStartHour } from "../../shared/slotHour.js";
import { followUpDueDate, followUpTiming } from "../lib/followUp.js";
import PatientRecordModal from "../components/ghm/PatientRecordModal.jsx";
import StatusChangesView from "../components/ghm/StatusChangesView.jsx";
import Dropdown from "../components/ui/Dropdown.jsx";
import FilterPopover from "../components/ui/FilterPopover.jsx";
import SearchBox from "../components/ui/SearchBox.jsx";
import BlockedBadge from "../components/ui/BlockedBadge.jsx";
import { usePatientBlockStatus } from "../queries/hooks/usePatientBlocks.js";
import DatePicker from "../components/DatePicker.jsx";
import useBodyScrollLock from "../hooks/useBodyScrollLock.js";
import useViewportFill from "../hooks/useViewportFill.js";
import {
  PAGE_SIZE,
  refreshGhmRows,
  fetchLastVisit,
  fetchObtAssignments,
  useActiveCalls,
  useDivideCalls,
  useObtTeam,
  useAppointmentChanges,
  useCallAttemptCounts,
  useCategoryCounts,
  useCallAttempts,
  useCallSessions,
  useCallClaim,
  useCcAgents,
  useCreateAppointment,
  useDayAvailability,
  useGhmDisplaySettings,
  useScheduleSlotsFor,
  useDeleteAppointmentChange,
  useDeleteCallAttempt,
  useDoctorConflicts,
  useExportPages,
  useGhmBiomarkers,
  useGhmDoctors,
  useGhmLastVisit,
  useGhmSlotCounts,
  useGhmList,
  useLogCallAttempt,
  usePatchAppointment,
  useSaveOnlineConsult,
  usePatientByFileNo,
  usePatientsByPhone,
  useReassignAppointment,
  useUpdateAppointmentPatient,
} from "../queries/hooks/useGhm";
import { qk } from "../queries/keys";
import { useGhmLive } from "../queries/hooks/useGhmLive";
import { toast } from "../stores/uiStore";
import { visitStatus } from "../lib/visitStatus.js";
import { isEarlierVisitDue, isNewVisitType, isOnlineRow } from "../../shared/patientLists.js";
import { isInvestigationVisit, LAB_ONLY_DOCTOR } from "../../shared/labOnly.js";
import RegistrationIdentityFields, {
  EMPTY_IDENTITY,
  identityPayload,
  registrationProblems,
} from "../components/patient/RegistrationIdentityFields.jsx";

const safeArr = (v) => (Array.isArray(v) ? v : []);

// How loaded an arrival window already is on a row's date: booked appointments
// in that hour plus the patients whose preferred time is that window. Shown as
// a badge so a narrow cell truncates the time text, never the number.
const slotCountDate = (row) => {
  const [preferred, visit, followUp] = [
    row?.preferred_date,
    row?.appointment_date,
    row?.follow_up_date,
  ].map((d) => String(d || "").slice(0, 10));
  if (preferred) return preferred;
  const today = todayStr();
  return (visit < today && followUp >= today ? followUp : visit) || null;
};

const slotDoctor = (row) => row?.preferred_doctor || row?.doctor_name || "";

const slotBooked = (slot, counts, row) => {
  const hour = slotStartHour(slot);
  if (hour === null) return 0;
  const day = counts?.[slotCountDate(row)];
  const key = slotDoctorKey(slotDoctor(row));
  const bucket = key ? day?.doctors?.[key] : day?.all;
  return bucket?.[hour] || 0;
};

// Colour of the load badge. A clinic hour runs comfortably up to about a dozen
// patients; past that the window is crowded and past twenty it is effectively
// full, so the badge warns before the slot is promised.
const SLOT_BUSY = 12;
const SLOT_FULL = 20;

const slotTone = (n) => (n >= SLOT_FULL ? "high" : n >= SLOT_BUSY ? "mid" : "low");

const hourlyOption = (t, counts, row) => {
  const booked = slotBooked(t, counts, row);
  return {
    value: t,
    label: t,
    badge: booked || undefined,
    badgeTone: slotTone(booked),
    badgeTitle: booked
      ? `${booked} patient${booked > 1 ? "s" : ""} booked in this slot${slotDoctor(row) ? ` for ${slotDoctor(row)}` : ""}`
      : undefined,
  };
};

const scheduleOption = (s, current) => {
  const note = s.available ? capacityNote(s) : "";
  const full = PATIENT_TYPES.some((t) => s.caps?.[t] != null && (s.counts?.[t] ?? 0) >= s.caps[t]);
  return {
    value: s.slot_label,
    label: s.available
      ? s.slot_label
      : `${s.slot_label} — ${s.blocked_by === "break" && s.detail ? s.detail : slotReason(s)}`,
    disabled: !s.available && s.slot_label !== current,
    badge: s.booked || undefined,
    badgeTone: full ? "high" : s.booked ? "mid" : "low",
    badgeTitle:
      note ||
      (s.booked ? `${s.booked} patient${s.booked > 1 ? "s" : ""} booked in this slot` : undefined),
  };
};

const preferredTimeOptions = (row, daySlots, counts) => {
  const current = row.preferred_time_slot;
  const offered = daySlots?.length
    ? daySlots.filter((s) => s.blocked_by !== "not_working").map((s) => scheduleOption(s, current))
    : ARRIVAL_TIME_RANGES.map((t) => hourlyOption(t, counts, row));
  const keep =
    current && !offered.some((o) => o.value === current)
      ? [hourlyOption(current, counts, row)]
      : [];
  return [{ value: "", label: "— No time given" }, ...keep, ...offered];
};

const windowSlot = (daySlots, label) =>
  daySlots?.find((s) => s.slot_label === label) ||
  daySlots?.find(
    (s) =>
      String(s.start_time || "").slice(0, 5) ===
      `${String(slotStartHour(label)).padStart(2, "0")}:00`,
  );

const withFullDisabled = (options, patientSlots, current, checking) =>
  options.map((o) => {
    if (!o.value || o.value === current) return o;
    if (checking) return { ...o, disabled: true, title: "Checking free places…" };
    const slot = windowSlot(patientSlots, o.value);
    return slot?.blocked_by === "full"
      ? { ...o, label: `${o.value} — ${slotReason(slot)}`, disabled: true }
      : o;
  });

function RowTimeSlot({ row, daySlots, counts, ...dropdown }) {
  const [opened, setOpened] = useState(false);
  const day = slotCountDate(row);
  const upcoming = !!day && day >= todayStr();
  const ownVisitUpcoming = String(row.appointment_date || "").slice(0, 10) >= todayStr();
  const { data: patientSlots, isLoading } = useDayAvailability(
    opened && upcoming ? slotDoctor(row) : null,
    day,
    {
      patientId: row.patient_id,
      fileNo: row.file_no,
      walkin: ownVisitUpcoming && row.is_walkin,
      visitType: ownVisitUpcoming ? row.visit_type : null,
      exclude: row.id > 0 ? row.id : null,
    },
  );
  const current = row.preferred_time_slot || "";
  return (
    <Dropdown
      {...dropdown}
      value={current}
      options={withFullDisabled(
        preferredTimeOptions(row, daySlots, counts),
        patientSlots,
        current,
        isLoading,
      )}
      onOpen={() => setOpened(true)}
      variant="cell"
      ariaLabel="Preferred time"
    />
  );
}

const daysAgo = (d) => {
  if (!d) return null;
  const then = new Date(`${String(d).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(then.getTime())) return null;
  return Math.floor((Date.now() - then.getTime()) / 86400000);
};

const agoLabel = (days) => {
  if (days <= 0) return "today";
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  return months < 12 ? `${months} mo ago` : `${(days / 365).toFixed(1)} yr ago`;
};

const fmtPhone = (v) => {
  const digits = String(v || "").replace(/\D/g, "");
  return digits.length === 10 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : v;
};
const todayStr = () => new Date().toISOString().split("T")[0];
// date N days from today as YYYY-MM-DD
const addDaysStr = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().split("T")[0];
};
// pretty label like "Wed, 4 Jun"
const prettyDate = (s) => {
  if (!s) return "";
  const d = new Date(s + "T00:00:00");
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
};
const prettyDateWithYear = (s) =>
  s
    ? new Date(s + "T00:00:00").toLocaleDateString("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

// The day-view tabs
// `cap` gates the tab per role (omitted = visible to anyone who can open /ghm).
// Reassigning appointments between doctors is scheduling-desk work, so it is
// RECEPTION_OPS — the OBT call team reaches /ghm via OBT_OPS and doesn't get it.
const CALL_LOCK_HINT = "Set the call status first — these record who made the call and when.";

const EXPORT_LABELS = {
  by_date: "ghm-by-date",
  tomorrow: "ghm-tomorrow",
  fu3: "wati-appt-confirmation",
  booked10: "ghm-booked-10-days-ago",
  lookup: "ghm-patient-lookup",
};

const BOOKED_LONG_AGO_DAYS = 10;

const VIEW_TABS = [
  { id: "by_date", label: "Today", Icon: CalendarDays, offset: 0 },
  { id: "tomorrow", label: "Tomorrow", Icon: Sunrise, offset: 1 },
  { id: "fu3", label: "Follow-up in 3 Days", Icon: Phone, offset: 3 },
  {
    id: "booked10",
    label: "Booked 10+ Days Ago",
    Icon: CalendarClock,
    offset: null,
    hint: "Every upcoming patient (from tomorrow, any date) booked 10 or more days ago, oldest booking first. HealthRay bookings count from when Scribe first saw them.",
  },
  { id: "missed", label: "Missed", Icon: CalendarX, offset: null },
  { id: "changes", label: "Status Changes", Icon: History, offset: null },
  { id: "lookup", label: "Patient Lookup", Icon: Search, offset: null },
  {
    id: "reassign",
    label: "Reassign Needed",
    Icon: RefreshCw,
    offset: null,
    cap: CAP.RECEPTION_OPS,
  },
];

const MISSED_KIND_LABEL = {
  appointment: "Appointment",
  preferred: "Preferred date",
  follow_up: "Follow-up",
};

const MISS_RISK = {
  often: {
    label: "Often misses",
    tone: "amber",
    action: "Call the day before the visit to confirm.",
  },
  repeatedly: {
    label: "Repeatedly misses",
    tone: "red",
    action: "Offer an online visit or home collection, and confirm 3 days and 1 day before.",
  },
};

const MISS_RISK_OPTIONS = [
  { value: "", label: "All missed patients" },
  { value: "often", label: "Often misses (3+)" },
  { value: "repeatedly", label: "Repeatedly misses (5+)" },
];

const MISS_SORT_OPTIONS = [
  { value: "", label: "Most recently missed" },
  { value: "risk", label: "Most misses first" },
];

const MISSED_MAX_DAYS = 90;

const STALE_ON_MISSED = ["booked", "rescheduled"];

const missedRange = (days) => ({ from: addDaysStr(-days), to: addDaysStr(-1) });

const UNREACHABLE_MISS_HINT = "Not reachable several times — try the alternate number or WhatsApp.";

// The tab survives a reload even when the URL has been stripped (a bookmark, a
// sidebar link, a fresh window) — the URL stays the source of truth, this is the
// fallback behind it.
const TAB_STORE_KEY = "ghm_view_tab";

const readStoredTab = () => {
  try {
    return localStorage.getItem(TAB_STORE_KEY) || "";
  } catch {
    return "";
  }
};

const storeTab = (id) => {
  try {
    localStorage.setItem(TAB_STORE_KEY, id);
  } catch {
    /* private mode / storage disabled — the URL still carries the tab */
  }
};

// ─── Call status options ───────────────────────────────────────────────────
const SHOW_STATUSES = [
  { value: "", label: "— Not Marked", color: "gray" },
  { value: "Show", label: "Patient Came", color: "green" },
  { value: "No Show", label: "Did Not Come", color: "red" },
];

const HOME_COLLECTION_OPTIONS = [
  { value: "no", label: "No", color: "gray" },
  { value: "yes", label: "Yes — home collection", color: "purple" },
];

const RECOVERY_STATUSES = [
  { value: "", label: "—", color: "gray" },
  { value: "Yes", label: "Improving", color: "green" },
  { value: "No", label: "Not Improving", color: "red" },
];

// Outcomes for an individual call attempt (richer than the row summary)

// A claim the agent cleared themselves was measured; one the server expired only
// tells us the call ran at least that long, so it reads "10m+" rather than an
// exact figure it cannot support.
function fmtCallDuration({ duration_secs: secs, ended_reason: reason }) {
  const n = Math.max(0, Number(secs) || 0);
  const mins = Math.floor(n / 60);
  const rest = n % 60;
  const text = mins > 0 ? `${mins}m ${String(rest).padStart(2, "0")}s` : `${rest}s`;
  return reason === "expired" ? `${Math.min(mins, 10)}m+` : text;
}

function fmtDateTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

// Slot catalog + unavailability-reason labels come from ../lib/slotAvailability.

const APPOINTMENT_MODES = ["Physical", "Online"];

const showColor = (v) => SHOW_STATUSES.find((s) => s.value === v)?.color || "gray";

// ─── Custom dropdown — shows max 7 items then scrolls ────────────────────
const doctorOptions = (doctors) => [
  { value: "All", label: "All Doctors" },
  ...doctors.map((d) => ({ value: d, label: d })),
];

const CELL_DATE_STYLE = {
  padding: "5px 26px 5px 26px",
  fontSize: 12,
  borderRadius: 7,
  textAlign: "center",
};

const MODE_OPTIONS = [
  { value: "", label: "—" },
  ...APPOINTMENT_MODES.map((m) => ({ value: m, label: m })),
];

// A cell whose stored value is no longer offered (a retired mode, a doctor who
// left) still has to show it — a dropdown that renders blank reads as "not set"
// and the next edit would wipe the real value.
const withCurrent = (options, value) =>
  !value || options.some((o) => o.value === value)
    ? options
    : [...options, { value, label: `${value} (retired)` }];

const MODE_FILTER_OPTIONS = [
  { value: "all", label: "All modes" },
  ...APPOINTMENT_MODES.map((m) => ({ value: m.toLowerCase(), label: m })),
];

const COLLECTION_OPTIONS = [
  { value: "all", label: "All patients" },
  { value: "home", label: "Home collection only" },
  { value: "home_pending", label: "Home sample — not collected yet" },
  { value: "home_collected", label: "Home sample — collected" },
];

const HOME_SAMPLE_PARAM = { home_pending: "pending", home_collected: "collected" };

function HomeSampleChip({ row }) {
  if (row.home_collection && row.home_collection_refused_at) {
    return (
      <span
        className="home-sample-chip is-refused"
        title={row.home_collection_refusal_reason || ""}
      >
        <House size={11} aria-hidden="true" />
        Refused home collection
        {row.home_collection_refusal_reason ? ` · ${row.home_collection_refusal_reason}` : ""}
      </span>
    );
  }
  if (!row.home_collection || !row.home_sample_status) return null;
  const collected = row.home_sample_status !== "not_collected";
  return (
    <span className={`home-sample-chip${collected ? " is-collected" : ""}`}>
      {row.home_sample_status === "ghm" ? (
        <Hospital size={11} aria-hidden="true" />
      ) : (
        <House size={11} aria-hidden="true" />
      )}
      {row.home_sample_status === "ghm"
        ? "Came to GHM"
        : collected
          ? `Collected · ${[row.home_sample?.by, istClock(row.home_sample?.at)].filter(Boolean).join(" ")}`
          : "Not collected yet"}
    </span>
  );
}

// ─── Inline text/date cell that saves on blur / Enter ─────────────────────
function InlineEdit({
  value,
  onChange,
  placeholder,
  multiline = false,
  disabled = false,
  lockTitle,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value || "");
  const ref = useRef();

  // Keep draft in sync if value changes while not editing
  useEffect(() => {
    if (!editing) setDraft(value || "");
  }, [value, editing]);

  const open = () => {
    setDraft(value || "");
    setEditing(true);
  };
  const commit = () => {
    setEditing(false);
    const v = draft.trim();
    if (v !== (value || "").trim()) onChange(v);
  };

  useEffect(() => {
    if (editing) ref.current?.focus();
  }, [editing]);

  if (!editing) {
    return (
      <span
        className={`ie-text ${!value ? "ie-empty" : ""} ${multiline ? "ie-text--multi" : ""}`}
        onClick={disabled ? undefined : open}
        title={disabled ? lockTitle : "Click to edit"}
      >
        {value || <span className="ie-placeholder">{placeholder || "—"}</span>}
      </span>
    );
  }

  if (multiline) {
    return (
      <textarea
        ref={ref}
        value={draft}
        rows={3}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // Enter adds a new line; Ctrl/Cmd+Enter or Escape commits/closes
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
          if (e.key === "Escape") setEditing(false);
        }}
        placeholder={placeholder}
        className="ie-input ie-textarea"
      />
    );
  }

  return (
    <input
      ref={ref}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setEditing(false);
      }}
      placeholder={placeholder}
      className="ie-input"
    />
  );
}

function ColorSelect({ value, options, onChange, disabled, title }) {
  return (
    <Dropdown
      value={value || ""}
      options={options}
      onChange={onChange}
      variant="color"
      disabled={disabled}
      title={title}
    />
  );
}

// ─── Biomarker cell — auto from lab data, shows latest 2 with trend ─────────
function fmtNum(v) {
  if (v == null) return null;
  // result_text may be "10.2%" or "95.2mg/dL"; extract leading number
  const m = String(v).match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

function BioRow({ label, readings }) {
  if (!readings || !readings.length) return null;
  // readings[0] = latest, readings[1] = previous
  const latest = readings[0];
  const prev = readings[1];
  const lv = fmtNum(latest.v);
  const pv = prev ? fmtNum(prev.v) : null;

  let trend = null;
  if (lv != null && pv != null) {
    if (lv < pv)
      trend = { Icon: MoveDown, cls: "bio-down", label: "improving" }; // lower sugar = improving
    else if (lv > pv) trend = { Icon: MoveUp, cls: "bio-up", label: "worse" };
    else trend = { Icon: MoveRight, cls: "bio-flat", label: "unchanged" };
  }

  return (
    <div className="bio-row">
      <span className="bio-label">{label}</span>
      {prev && <span className="bio-prev">{fmtNum(prev.v)}</span>}
      {prev && (
        <span className="bio-sep">
          <ArrowRight size={11} aria-hidden="true" />
        </span>
      )}
      <span className="bio-latest">{fmtNum(latest.v)}</span>
      {trend && (
        <span className={`bio-arrow ${trend.cls}`} title={trend.label}>
          <trend.Icon size={13} aria-hidden="true" />
        </span>
      )}
    </div>
  );
}

function BiomarkerCell({ bio }) {
  if (!bio || (!bio.hba1c?.length && !bio.fbs?.length)) {
    return <span className="muted">No labs</span>;
  }
  return (
    <div className="bio-cell">
      <BioRow label="HbA1c" readings={bio.hba1c} />
      <BioRow label="FBS" readings={bio.fbs} />
    </div>
  );
}

const SUMMARY_BUCKET = {
  home_collection: (v) => (v ? "home_collection" : null),
  call_status: (v) =>
    ({ called: "called", not_picked: "not_picked", rescheduled: "rescheduled" })[v] ||
    (UNREACHABLE_STATUSES.includes(v) ? "unreachable" : null) ||
    (!v || v === "pending" ? "not_called" : null),
  show_no_show: (v) => (v === "Show" ? "came" : v === "No Show" ? "no_show" : null),
};

const NO_SLOT_ACCESS = "Only staff with time slot access can change this.";
const ONLINE_NO_SLOT = "Not needed — online";
const ONLINE_SLOT_HINT = "Online visits are seen when the doctor is free, so no time slot is set.";

const IST_DAY = { timeZone: "Asia/Kolkata", day: "numeric", month: "short" };

const changedWhen = (at) => {
  const day = new Date(at).toLocaleDateString("en-IN", IST_DAY);
  const today = new Date().toLocaleDateString("en-IN", IST_DAY);
  return day === today ? istClock(at) : `${day}, ${istClock(at)}`;
};

function LastChangePill({ change }) {
  if (!change?.by) return null;
  const full = new Date(change.at).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <span className="last-change" title={`Last changed by ${change.by} · ${full}`}>
      <span className="last-change__who">{change.by}</span>
      <span className="last-change__when">{changedWhen(change.at)}</span>
    </span>
  );
}

// Compact mode cuts the Patient cell down to the name and the number people
// dial. What it drops has no column of its own, so it is read back here in the
// row's expander — nothing compact hides becomes unreachable.
const compactDetails = (row) =>
  [
    [
      "Sex / age",
      [row.disp_sex, row.disp_age != null ? `${row.disp_age} yrs` : null]
        .filter(Boolean)
        .join(" · "),
    ],
    ["Address", row.address],
    ["Condition", row.condition],
    ["Alternate mobile", altList(row.alt_phone).map(fmtPhone).join(", ")],
  ].map(([label, value]) => ({ label, value: value || "—" }));

// Every pill is a filter for its own bucket: clicking one asks the server for
// exactly the rows it counts, clicking it again clears it. `bucket` is the name
// the API takes and `key` the summary column it counts — both are the same word
// on the server (SUMMARY_BUCKETS), so a pill can never open rows it did not
// count. Total is the cleared state rather than a bucket of its own.
const APPT_PILLS = [
  { bucket: "", key: "total", label: "Total", color: "" },
  { bucket: "follow_up", key: "follow_up", label: "Follow-up", color: "amber" },
  { bucket: "new_patient", key: "new_patient", label: "New", color: "teal" },
  { bucket: "coming_today", key: "coming_today", label: "Confirmed", color: "blue" },
  { bucket: "walk_in", key: "walk_in", label: "Walk-in", color: "teal", todayOnly: true },
  { bucket: "pending_booked", key: "pending_booked", label: "Pending (Booked)", color: "orange" },
  {
    bucket: "pending_not_connected",
    key: "pending_not_connected",
    label: "Pending (Not Connected)",
    color: "gray",
  },
  {
    bucket: "pending_rescheduled",
    key: "pending_rescheduled",
    label: "Rescheduled",
    color: "purple",
  },
  { bucket: "home_collection", key: "home_collection", label: "Home Collection", color: "purple" },
  { bucket: "booked", key: "booked", label: "Booked", color: "green" },
  { bucket: "not_booked_active", key: "not_booked_active", label: "Not Booked", color: "red" },
  { bucket: "cancelled", key: "cancelled", label: "Cancelled", color: "gray" },
];

const CALL_PILLS = [
  { bucket: "not_called", key: "not_called", label: "Need to Call", color: "orange" },
  { bucket: "called", key: "called", label: "Spoke", color: "green" },
  { bucket: "not_picked", key: "not_picked", label: "Not Picked", color: "red" },
  { bucket: "unreachable", key: "unreachable", label: "Unreachable", color: "amber" },
  { bucket: "rescheduled", key: "rescheduled", label: "Rescheduled", color: "blue" },
];

const pillSection = (bucket) =>
  CALL_PILLS.some((p) => p.bucket === bucket) ? "calling" : "appointment";

const pillVisible = (bucket, isTodayList) =>
  isTodayList
    ? pillSection(bucket) !== "calling"
    : !APPT_PILLS.some((p) => p.bucket === bucket && p.todayOnly);

const pillList = (filter) => (filter ? filter.split(",") : []);

const knownPills = (filter) =>
  pillList(filter)
    .filter((b) => [...APPT_PILLS, ...CALL_PILLS].some((p) => p.bucket === b))
    .join(",");

const pillFileLabel = (filter) =>
  pillList(filter)
    .map((b) => [...APPT_PILLS, ...CALL_PILLS].find((p) => p.bucket === b))
    .filter(Boolean)
    .map((p) =>
      p.label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, ""),
    )
    .join("_");

const togglePill = (filter, bucket) => {
  const kept = pillList(filter).filter((b) => pillSection(b) !== pillSection(bucket));
  return [...kept, ...(pillList(filter).includes(bucket) ? [] : [bucket])].join(",");
};

function Pill({ pill, count, active, onSelect }) {
  return (
    <button
      type="button"
      className={`spill${pill.color ? ` spill--${pill.color}` : ""} spill--btn${active ? " is-on" : ""}`}
      aria-pressed={active}
      onClick={() => onSelect(active ? "" : pill.bucket)}
    >
      {count} {pill.label}
    </button>
  );
}

function PillGroup({ label, pills, summary, filter, onFilter }) {
  return (
    <div className="summary__group">
      <div className="summary__label">{label}</div>
      <div className="summary__pills">
        {pills.map((p) => (
          <Pill
            key={p.key}
            pill={p}
            count={summary[p.key] || 0}
            active={p.bucket ? pillList(filter).includes(p.bucket) : !filter}
            onSelect={() => onFilter(p.bucket ? togglePill(filter, p.bucket) : "")}
          />
        ))}
      </div>
    </div>
  );
}

function Summary({ summary, filter, onFilter, isTodayList }) {
  return (
    <div className={`summary${isTodayList ? " summary--large" : ""}`}>
      <PillGroup
        label="Appointments"
        pills={APPT_PILLS.filter((p) => isTodayList || !p.todayOnly)}
        summary={summary}
        filter={filter}
        onFilter={onFilter}
      />
      {!isTodayList && (
        <>
          <div className="summary__sep" />
          <PillGroup
            label="Calling"
            pills={CALL_PILLS}
            summary={summary}
            filter={filter}
            onFilter={onFilter}
          />
        </>
      )}
    </div>
  );
}

function GhmFilters({
  view,
  date,
  doctor,
  doctors,
  collectionFilter,
  modeFilter,
  callsFilter,
  defaultCallsFilter,
  team,
  activeCount,
  defaultDate,
  onApply,
  onReset,
}) {
  const [draft, setDraft] = useState({ date, doctor, collectionFilter, modeFilter, callsFilter });

  useEffect(() => {
    setDraft({ date, doctor, collectionFilter, modeFilter, callsFilter });
  }, [date, doctor, collectionFilter, modeFilter, callsFilter]);

  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

  // Lookup ignores the date entirely — it searches every patient on every date,
  // so offering one there only invited the question of what it filtered.
  const showDate =
    view !== "tomorrow" && view !== "lookup" && view !== "missed" && view !== "booked10";
  const showDoctor = view !== "lookup";

  return (
    <FilterPopover
      activeCount={activeCount}
      onApply={() => onApply(draft)}
      onReset={() => {
        setDraft({
          date: defaultDate,
          doctor: "All",
          collectionFilter: "all",
          modeFilter: "all",
          callsFilter: defaultCallsFilter,
        });
        onReset();
      }}
      hint={
        view === "lookup"
          ? "Patient Lookup searches every patient on every date, so it has no date filter — each row shows that patient's most recent appointment."
          : "Filters run on the server, so they cover the whole date — not just the rows already loaded."
      }
    >
      {showDate && (
        <div className="fpop__fld">
          <span>{view === "lookup" ? "Upcoming from (optional)" : "Date"}</span>
          <DatePicker
            value={draft.date}
            onChange={(v) => set("date", v)}
            minDate={view === "fu3" ? todayStr() : undefined}
            placeholder={view === "lookup" ? "Today" : "Select date"}
            clearable={view === "lookup"}
          />
        </div>
      )}
      {view === "tomorrow" && (
        <div className="fpop__fld">
          <span>Date</span>
          <span className="ctrl ctrl--readonly">{prettyDate(date)}</span>
        </div>
      )}

      {showDoctor && (
        <div className="fpop__fld">
          <span>Doctor</span>
          <Dropdown
            value={draft.doctor}
            options={doctorOptions(doctors)}
            onChange={(v) => set("doctor", v)}
            ariaLabel="Doctor"
          />
        </div>
      )}

      <div className="fpop__fld">
        <span>Home collection</span>
        <Dropdown
          value={draft.collectionFilter}
          options={COLLECTION_OPTIONS}
          onChange={(v) => set("collectionFilter", v)}
          ariaLabel="Home collection"
        />
      </div>

      <div className="fpop__fld">
        <span>Mode</span>
        <Dropdown
          value={draft.modeFilter}
          options={MODE_FILTER_OPTIONS}
          onChange={(v) => set("modeFilter", v)}
          ariaLabel="Mode"
        />
      </div>

      {view !== "lookup" && (
        <div className="fpop__fld">
          <span>Calls</span>
          <Dropdown
            value={draft.callsFilter}
            options={callsFilterOptions(team)}
            onChange={(v) => set("callsFilter", v)}
            ariaLabel="Calls"
          />
        </div>
      )}
    </FilterPopover>
  );
}

const toAltList = (v) => {
  const list = (Array.isArray(v) ? v : String(v ?? "").split(/[,;/\s]+/))
    .map((x) => String(x ?? "").replace(/\D/g, ""))
    .filter(Boolean);
  return list.length ? list : [""];
};

const altList = (v) => (Array.isArray(v) ? v.filter(Boolean) : v ? [String(v)] : []);

const BOOKING_STATUSES = [
  { value: "", label: "—", color: "gray" },
  { value: "booked", label: "Booked", color: "green" },
  { value: "not_connected", label: "Not Connected", color: "amber" },
  { value: "rescheduled", label: "Rescheduled", color: "blue" },
  { value: "cancelled", label: "Cancelled", color: "red" },
];

const COLUMN_CALL_STATUSES = CALL_STATUSES.filter((s) => s.value !== "rescheduled");

const callStatusOptions = (value) =>
  value === "rescheduled" ? CALL_STATUSES : COLUMN_CALL_STATUSES;

const VISIT_HAPPENED = ["completed", "seen", "in_visit", "in-progress"];

const bookingStatusOptions = (row) => {
  const past =
    VISIT_HAPPENED.includes(row.status) ||
    (!!row.appointment_date && row.appointment_date < todayStr());
  if (row.booking_lapsed && !row.is_booked)
    return BOOKING_STATUSES.map((o) =>
      o.value === "booked" ? { ...o, label: "Booked — date passed", color: "amber" } : o,
    );
  if (
    row.booking_status === "booked" ||
    isOnlineRow(row) ||
    (past ? row.preferred_time_slot : row.time_slot)
  )
    return BOOKING_STATUSES;
  const title = past ? "Choose a time slot first." : "Allocate a time slot first.";
  return BOOKING_STATUSES.map((o) => (o.value === "booked" ? { ...o, disabled: true, title } : o));
};

// Gender values the patients table accepts — the column has a CHECK on them.
const SEXES = ["Male", "Female", "Other"];

// The desk usually knows the age, not the date of birth. Either is accepted;
// when a DOB is there the age follows from it and is never typed by hand.
const ageFromDob = (dob) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dob || ""))) return "";
  const b = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(b.getTime())) return "";
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
  return age >= 0 && age <= 120 ? String(age) : "";
};

const toDateInput = (v) => (v ? String(v).slice(0, 10) : "");

// Legacy rows carry "male"/"MALE" — match them to the canonical option so the
// dropdown shows what is stored instead of reading as "not set".
const canonSex = (v) => SEXES.find((s) => s.toLowerCase() === String(v || "").toLowerCase()) || "";

// Shared alternate-numbers editor — the booking form and the edit form keep
// the same list of extra numbers for a patient.
function AltPhoneFields({ list, onChange }) {
  const setAt = (i, v) =>
    onChange(list.map((x, j) => (j === i ? v.replace(/\D/g, "").slice(0, 10) : x)));
  const removeAt = (i) => {
    const next = list.filter((_, j) => j !== i);
    onChange(next.length ? next : [""]);
  };
  return (
    <div className="fld">
      <span>
        Alternate Numbers <em className="fld__opt">(optional)</em>
      </span>
      {list.map((v, i) => (
        <div className="altrow" key={i}>
          <input
            type="tel"
            inputMode="numeric"
            maxLength={10}
            value={v}
            onChange={(e) => setAt(i, e.target.value)}
            placeholder="10-digit number"
            aria-label={`Alternate number ${i + 1}`}
          />
          {(v || list.length > 1) && (
            <button
              type="button"
              className="altrow__x"
              onClick={() => removeAt(i)}
              aria-label={`Remove alternate number ${i + 1}`}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
      <button type="button" className="altrow__add" onClick={() => onChange([...list, ""])}>
        <Plus size={12} aria-hidden="true" />
        Add another number
      </button>
    </div>
  );
}

// Everything that tells two family members apart, under their name.
const describeCandidate = (p) =>
  [
    p.file_no,
    canonSex(p.sex),
    p.age != null ? `${p.age} yrs` : null,
    p.last_visit ? `last visit ${prettyDate(String(p.last_visit).slice(0, 10))}` : null,
    p.visit_count ? `${p.visit_count} visits` : null,
  ]
    .filter(Boolean)
    .join(" · ");

// Charts the File No or the phone turned up, offered under the field that found
// them. Nothing is copied into the form until one is clicked — a number belongs
// to a whole family, so a match is a suggestion, not an answer, and filling
// silently is what booked one sibling's visit onto another's chart.
function MatchSuggestions({ items, onPick, onDismiss }) {
  if (!items.length) return null;
  return (
    <div className="sugg">
      <div className="sugg__hdr">
        <span>
          {items.length === 1 ? "1 patient found" : `${items.length} patients found`} — click to use
        </span>
        <button
          type="button"
          className="sugg__x"
          onClick={onDismiss}
          aria-label="Dismiss suggestions"
        >
          <X size={12} aria-hidden="true" />
        </button>
      </div>
      <ul className="sugg__list">
        {items.map((p) => (
          <li key={p.id}>
            <button type="button" className="sugg__opt" onClick={() => onPick(p)}>
              <span className="sugg__name">{p.name || "Unnamed"}</span>
              <span className="sugg__meta">{describeCandidate(p)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Shared DOB / Age / Gender trio — the New Appointment form and the Edit
// Patient form capture exactly the same three facts.
//
// Date of birth and age are alternatives, not a pair: most patients give an
// age ("I'm 43") and cannot recall a date. Either box on its own is enough. A
// date of birth fills the age in and keeps it in step, and typing an age
// clears the date — the server derives age from the date whenever one is set,
// so a leftover date would silently overwrite the age just typed.
function DemographicFields({ dob, age, sex, onChange }) {
  const derived = ageFromDob(dob);
  const setAge = (value) => {
    if (dob) onChange("dob", "");
    onChange("age", value.replace(/\D/g, "").slice(0, 3));
  };
  return (
    <>
      <label className="fld">
        <span>
          Date of Birth <em className="fld__opt">(optional — or just give the age)</em>
        </span>
        <input
          type="date"
          max={todayStr()}
          value={dob}
          onChange={(e) => onChange("dob", e.target.value)}
        />
      </label>
      <label className="fld">
        <span>
          Age{" "}
          <em className="fld__opt">
            {dob ? "— from date of birth" : "(optional — years is enough)"}
          </em>
        </span>
        <input
          type="number"
          min="0"
          max="120"
          inputMode="numeric"
          value={dob ? (derived ?? "") : age}
          onChange={(e) => setAge(e.target.value)}
          placeholder="Years"
        />
      </label>
      <label className="fld">
        <span>Gender</span>
        <select value={sex} onChange={(e) => onChange("sex", e.target.value)}>
          <option value="">— Select gender</option>
          {SEXES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

// ─── New Appointment modal ─────────────────────────────────────────────────
export function NewAppointmentModal({
  doctors,
  defaultDate,
  prefill,
  onClose,
  onCreated,
  canPickSlot = true,
}) {
  const isPrefilled = !!prefill?.patient_name;
  const [form, setForm] = useState({
    patient_name: prefill?.patient_name || "",
    file_no: prefill?.file_no || "",
    phone: prefill?.phone || "",
    alt_phone: toAltList(prefill?.alt_phone),
    dob: toDateInput(prefill?.dob),
    age: prefill?.age != null ? String(prefill.age) : "",
    sex: canonSex(prefill?.sex),
    doctor_name: prefill?.doctor_name ?? doctors[0] ?? "",
    appointment_date: prefill?.preferred_date || defaultDate,
    time_slot: "",
    // A repeat booking for a known patient is almost always a follow-up
    visit_type: prefill?.visit_type || (isPrefilled ? "Follow Up" : "New"),
    appointment_type: "Physical",
    address: prefill?.address || "",
    condition: prefill?.condition || "",
    booked_by_name: "",
    notes: prefill?.notes || "",
    home_collection: Boolean(prefill?.home_collection),
  });
  const [err, setErr] = useState("");
  const [dup, setDup] = useState(null);
  const [booked, setBooked] = useState(null);
  const [identity, setIdentity] = useState(EMPTY_IDENTITY);
  const [idErrs, setIdErrs] = useState({});

  useBodyScrollLock();

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const [fileNoQuery, setFileNoQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setFileNoQuery(form.file_no.trim()), 350);
    return () => clearTimeout(t);
  }, [form.file_no]);

  const { data: lookedUpPatient, isFetching: lookingUp } = usePatientByFileNo(fileNoQuery);

  const [phoneQuery, setPhoneQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setPhoneQuery(form.phone.trim()), 350);
    return () => clearTimeout(t);
  }, [form.phone]);

  const { data: phoneMatches, isFetching: lookingUpPhone } = usePatientsByPhone(phoneQuery);
  const matches = useMemo(() => safeArr(phoneMatches), [phoneMatches]);

  const [picked, setPicked] = useState(null);
  // Suggestions are per-field and each can be waved away on its own. Dismissing
  // is not an answer either way — it just closes the list.
  const [hideFileSugg, setHideFileSugg] = useState(false);
  const [hidePhoneSugg, setHidePhoneSugg] = useState(false);
  useEffect(() => setHideFileSugg(false), [fileNoQuery]);
  useEffect(() => setHidePhoneSugg(false), [phoneQuery]);

  const fileSuggestions = !picked && !hideFileSugg && lookedUpPatient ? [lookedUpPatient] : [];
  const phoneSuggestions = !picked && !hidePhoneSugg ? matches : [];

  const fillFromPatient = useCallback((p) => {
    setForm((f) => ({
      ...f,
      patient_name: p.name || f.patient_name,
      file_no: String(p.file_no || ""),
      phone: String(p.phone || f.phone || "")
        .replace(/\D/g, "")
        .slice(0, 10),
      address: p.address || f.address,
      alt_phone: f.alt_phone.some(Boolean) ? f.alt_phone : toAltList(p.alt_phone),
      dob: toDateInput(p.dob) || f.dob,
      age: p.age != null ? String(p.age) : f.age,
      sex: canonSex(p.sex) || f.sex,
      visit_type: f.visit_type === "New" ? "Follow Up" : f.visit_type,
    }));
  }, []);

  // The choice is cleared by the desk editing File No or Mobile — see the two
  // inputs below. It is deliberately not driven off the lookup results:
  // choosing a patient writes their own File No and phone into the form, and
  // those land before the debounced queries catch up, so a results-driven reset
  // would race and throw the answer away as soon as it was given.

  // "Book Next Appointment" opens from a row, so whose chart it is was settled
  // before the form opened and suggesting it back would be noise.
  const prefilledFileNo = String(prefill?.file_no || "")
    .trim()
    .toLowerCase();
  useEffect(() => {
    if (!prefilledFileNo || !lookedUpPatient) return;
    if (String(lookedUpPatient.file_no || "").toLowerCase() !== prefilledFileNo) return;
    setPicked((prev) => prev || lookedUpPatient);
  }, [lookedUpPatient, prefilledFileNo]);

  const choosePatient = (p) => {
    setPicked(p);
    fillFromPatient(p);
  };

  // Nobody was picked and no File No names a chart, so this is somebody new.
  // The API is told so explicitly, because its own fallback resolves a bare
  // phone to whichever relative holds it — which is how one sibling's visit
  // ended up on another's record. Ignoring the suggestions therefore costs a
  // duplicate chart at worst, never a merged one.
  const bookingIsNewPatient = !picked && !form.file_no.trim();

  const { data: availData } = useDayAvailability(form.doctor_name, form.appointment_date, {
    patientId: picked?.id,
    fileNo: form.file_no.trim() || null,
    visitType: form.visit_type,
  });
  const availSlots = availData ?? null;
  const slotCatalog = useSlotCatalog();

  const createMutation = useCreateAppointment();
  const saving = createMutation.isPending;

  useEffect(() => {
    if (!availSlots) return;
    const sel = availSlots.find((x) => x.slot_label === form.time_slot);
    if (!sel || sel.available) return;
    setForm((f) => ({ ...f, time_slot: "" }));
    setErr(`The ${sel.slot_label} slot is no longer available. Pick another slot.`);
  }, [availSlots]);

  // Phone: keep digits only, cap at 10. A different number is a different
  // family, so whoever was picked off the old one no longer applies.
  const setPhone = (v) => {
    setPicked(null);
    set("phone", v.replace(/\D/g, "").slice(0, 10));
  };

  const save = async (allowDuplicate = false) => {
    const name = form.patient_name.trim();
    if (!name) return setErr("Patient name is required");
    if (!/^[A-Za-z.\s'-]+$/.test(name)) return setErr("Patient name should contain letters only");
    if (!form.doctor_name) return setErr("Please select a doctor");
    if (!form.appointment_date) return setErr("Please select a date");
    if (canPickSlot && !isOnlineRow(form) && !form.time_slot) return setErr("Select a time slot");
    // Phone is optional, but if entered must be exactly 10 digits
    if (form.phone && !/^\d{10}$/.test(form.phone))
      return setErr("Mobile number must be exactly 10 digits");
    const alts = form.alt_phone.map((v) => v.trim()).filter(Boolean);
    if (alts.some((v) => !/^\d{10}$/.test(v)))
      return setErr("Each alternate number must be exactly 10 digits");
    if (alts.some((v) => v === form.phone))
      return setErr("An alternate number must be different from the mobile number");
    if (new Set(alts).size !== alts.length)
      return setErr("The same alternate number is entered twice");
    // A brand-new patient (no file no) needs a phone to be reachable
    if (!form.file_no.trim() && !form.phone)
      return setErr("Mobile number is required for a new patient");
    if (form.file_no && !/^[A-Za-z0-9_-]+$/.test(form.file_no.trim()))
      return setErr("File No can only contain letters, numbers, _ and -");
    if (form.dob && form.dob > todayStr()) return setErr("Date of birth cannot be in the future");
    if (!form.dob && form.age && +form.age > 120) return setErr("Age must be between 0 and 120");
    if (bookingIsNewPatient) {
      const problems = registrationProblems(identity, null, { withFiles: false });
      setIdErrs(problems);
      if (Object.keys(problems).length) return setErr(Object.values(problems)[0]);
    }

    setErr("");
    setDup(null);
    try {
      const created = await createMutation.mutateAsync({
        ...form,
        ...(bookingIsNewPatient ? { ...identityPayload(identity), registration: "desk" } : null),
        new_patient: bookingIsNewPatient,
        ...(allowDuplicate ? { allow_duplicate: true } : null),
      });
      setBooked({
        id: created?.id ?? null,
        patient_name: form.patient_name.trim(),
        file_no: created?.file_no || form.file_no.trim(),
        phone: form.phone,
        doctor_name: form.doctor_name,
        appointment_date: form.appointment_date,
        time_slot: form.time_slot,
        reporting_time_slot: created?.reporting_time_slot || "",
      });
    } catch (e) {
      const data = e?.response?.data;
      if (data?.fields) setIdErrs(data.fields);
      if (data?.error === "duplicate_booking") return setDup(data.detail || {});
      if (data?.error === "already_visited") {
        const where = {
          checkedin: "checked in",
          in_visit: "in their visit",
          "in-progress": "in their visit",
        }[data.detail?.status];
        const doctor = data.detail?.doctor_name ? ` with ${data.detail.doctor_name}` : "";
        return setErr(
          `This patient is already ${where || "seen"} today${doctor}. Book their next visit for a later date.`,
        );
      }
      setErr(data?.error || "Could not save. Please try again.");
    }
  };

  const done = () => onCreated(booked?.appointment_date || form.appointment_date, booked);

  if (booked) {
    return (
      <div className="modal-overlay" onClick={done}>
        <div className="modal modal--sm" onClick={(e) => e.stopPropagation()}>
          <div className="modal__hdr">
            <span className="modal__title">
              <Check size={16} aria-hidden="true" />
              Appointment Booked
            </span>
            <button className="modal__x" onClick={done} aria-label="Close">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="modal__body">
            <div className="booked">
              <div className="booked__line">
                <strong>{booked.patient_name}</strong>
                {booked.file_no ? ` · ${booked.file_no}` : ""}
                {booked.phone ? ` · ${booked.phone}` : ""}
              </div>
              <div className="booked__date">
                Booked for <strong>{prettyDate(booked.appointment_date)}</strong>
                {booked.time_slot ? ` · ${booked.time_slot}` : ""}
              </div>
              <div className="booked__line">
                With <strong>{booked.doctor_name}</strong>
              </div>
              {booked.reporting_time_slot && (
                <div className="booked__line booked__line--muted">
                  Reporting time: {booked.reporting_time_slot}
                </div>
              )}
              <div className="booked__line booked__line--muted">
                Tell the patient this date and slot before ending the call.
              </div>
            </div>
          </div>
          <div className="modal__foot">
            <button className="btn btn--primary" onClick={done}>
              Done
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <div className="modal__hdr">
            <span className="modal__title">
              <Plus size={16} aria-hidden="true" />
              {isPrefilled ? `Book Next Appointment — ${prefill.patient_name}` : "New Appointment"}
            </span>
            <button className="modal__x" onClick={onClose} aria-label="Close">
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="modal__body">
            {err && <div className="modal__err">{err}</div>}
            {dup && (
              <div className="modal__err">
                This patient already has an appointment on {form.appointment_date}
                {dup.doctor_name ? ` with ${dup.doctor_name}` : ""}
                {dup.time_slot ? ` at ${dup.time_slot}` : ""}
                {dup.booked_by_name ? `, booked by ${dup.booked_by_name}` : ""}.
                <button type="button" className="btn btn--ghost" onClick={() => save(true)}>
                  Book anyway
                </button>
              </div>
            )}
            {isPrefilled && (
              <div className="modal__prefill-note">
                <Check size={14} aria-hidden="true" />
                Patient details auto-filled. Just pick the date, slot &amp; doctor.
              </div>
            )}
            {prefill?.preferred_date && form.appointment_date !== prefill.preferred_date && (
              <div className="modal__err" role="status">
                Patient asked for {prettyDate(prefill.preferred_date)}
                {prefill.preferred_time_slot ? `, ${prefill.preferred_time_slot}` : ""}. Booking{" "}
                {form.appointment_date ? prettyDate(form.appointment_date) : "another date"}{" "}
                replaces that request — they will no longer be listed on{" "}
                {prettyDate(prefill.preferred_date)}.
              </div>
            )}
            {prefill?.preferred_date && form.appointment_date === prefill.preferred_date && (
              <div className="modal__prefill-note">
                <Check size={14} aria-hidden="true" />
                Date set to the patient's preferred date
                {prefill.preferred_time_slot
                  ? ` — they asked for ${prefill.preferred_time_slot}`
                  : ""}
                .
              </div>
            )}

            <div className="fgrid">
              <label className="fld fld--wide">
                <span>Patient Name *</span>
                <input
                  value={form.patient_name}
                  onChange={(e) => set("patient_name", e.target.value)}
                  placeholder="Full name"
                  autoFocus
                />
              </label>
              <div className="fld fld--sugg">
                <span>
                  File No <em className="fld__opt">(blank = new patient)</em>
                  {lookingUp && <em className="fld__opt"> — searching…</em>}
                  {!lookingUp && picked && <em className="fld__ok"> — using {picked.name}</em>}
                  {!lookingUp && !picked && fileNoQuery.length >= 3 && !lookedUpPatient && (
                    <em className="fld__warn"> — no match</em>
                  )}
                </span>
                <input
                  aria-label="File No"
                  value={form.file_no}
                  onChange={(e) => {
                    // Typing a File No is the desk pointing at a chart itself, so
                    // it supersedes whatever was picked from the list.
                    setPicked(null);
                    set("file_no", e.target.value);
                  }}
                  placeholder="Leave blank for new patient"
                />
                <MatchSuggestions
                  items={fileSuggestions}
                  onPick={choosePatient}
                  onDismiss={() => setHideFileSugg(true)}
                />
              </div>
              <div className="fld fld--sugg">
                <span>
                  Mobile{" "}
                  {form.phone && form.phone.length !== 10 && (
                    <em className="fld__warn">{form.phone.length}/10</em>
                  )}
                  {lookingUpPhone && <em className="fld__opt"> — searching…</em>}
                  {!lookingUpPhone && !picked && phoneQuery.length === 10 && !matches.length && (
                    <em className="fld__warn"> — no match</em>
                  )}
                </span>
                <input
                  aria-label="Mobile"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={form.phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit number"
                />
                <MatchSuggestions
                  items={phoneSuggestions}
                  onPick={choosePatient}
                  onDismiss={() => setHidePhoneSugg(true)}
                />
              </div>
              <AltPhoneFields list={form.alt_phone} onChange={(next) => set("alt_phone", next)} />
              <DemographicFields
                dob={form.dob}
                age={form.age}
                sex={form.sex}
                onChange={(k, v) => set(k, v)}
              />
              <label className="fld">
                <span>Date *</span>
                <input
                  type="date"
                  value={form.appointment_date}
                  onChange={(e) => set("appointment_date", e.target.value)}
                />
              </label>
              <label className="fld">
                <span>{canPickSlot && !isOnlineRow(form) ? "Time Slot *" : "Time Slot"}</span>
                <select
                  value={isOnlineRow(form) ? "" : form.time_slot}
                  onChange={(e) => set("time_slot", e.target.value)}
                  disabled={!canPickSlot || isOnlineRow(form)}
                  title={
                    isOnlineRow(form) ? ONLINE_SLOT_HINT : canPickSlot ? undefined : NO_SLOT_ACCESS
                  }
                >
                  <option value="">
                    {isOnlineRow(form)
                      ? ONLINE_NO_SLOT
                      : canPickSlot
                        ? "— Select slot"
                        : "Set later by slot staff"}
                  </option>
                  {slotOptions(availSlots, slotCatalog).map((s) => (
                    <option key={s.slot_label} value={s.slot_label} disabled={!s.available}>
                      {slotOptionLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld fld--wide">
                <span>Doctor *</span>
                <select
                  value={form.doctor_name}
                  onChange={(e) => set("doctor_name", e.target.value)}
                >
                  <option value="">— Select doctor</option>
                  {(form.doctor_name && !doctors.includes(form.doctor_name)
                    ? [form.doctor_name, ...doctors]
                    : doctors
                  ).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Visit Type</span>
                <select
                  value={form.appointment_type}
                  onChange={(e) => set("appointment_type", e.target.value)}
                >
                  {APPOINTMENT_MODES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Condition</span>
                <input
                  value={form.condition}
                  onChange={(e) => set("condition", e.target.value)}
                  placeholder="Diabetes / Thyroid…"
                />
              </label>
              <label className="fld fld--wide">
                <span>Address</span>
                <input
                  value={form.address}
                  onChange={(e) => set("address", e.target.value)}
                  placeholder="House / street, area, city, pincode"
                />
              </label>
              {bookingIsNewPatient && (
                <div className="fld--wide regid-ghm">
                  <RegistrationIdentityFields
                    value={identity}
                    onChange={(v) => {
                      setIdentity(v);
                      setIdErrs({});
                    }}
                    errors={idErrs}
                    withFiles={false}
                  />
                  <span className="capslot__hint">
                    New patient: the ID or card scan is taken at reception on arrival.
                  </span>
                </div>
              )}
              <label className="fld">
                <span>Booked By</span>
                <input
                  value={form.booked_by_name}
                  onChange={(e) => set("booked_by_name", e.target.value)}
                  placeholder="Your name"
                />
              </label>
              <label className="fld fld--wide">
                <span>Notes</span>
                <input
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                  placeholder="Any note…"
                />
              </label>
              <label className="fld fld--check fld--wide">
                <input
                  type="checkbox"
                  checked={form.home_collection}
                  onChange={(e) => set("home_collection", e.target.checked)}
                />
                <span>Needs home sample collection</span>
              </label>
            </div>

            <p className="modal__hint">
              <Smartphone size={13} aria-hidden="true" /> WhatsApp message &amp; reporting time are
              generated automatically after booking.
              <br />
              <Plus size={13} aria-hidden="true" /> If File No is blank, a new patient record is
              created automatically with a new File No.
            </p>
          </div>

          <div className="modal__foot">
            <button className="btn btn--ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => save()} disabled={saving}>
              {saving ? "Booking…" : "Book Appointment"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ─── Edit Patient modal ────────────────────────────────────────────────────
// A booking is made on the phone, often before the desk has the patient's full
// details — so everything the booking form captures stays correctable from the
// row afterwards. File No is the one exception: it identifies the chart, and
// re-pointing a booking at a different patient is a reassignment, not an edit.
// The save writes the appointment and the patient master together, so the next
// booking starts from the corrected record.
function EditPatientModal({ row, doctors, onClose, canPickSlot = true }) {
  const [form, setForm] = useState({
    patient_name: row.patient_name || "",
    phone: String(row.phone || "")
      .replace(/\D/g, "")
      .slice(-10),
    alt_phone: toAltList(row.alt_phone),
    dob: toDateInput(row.disp_dob),
    age: row.disp_age != null ? String(row.disp_age) : "",
    sex: canonSex(row.disp_sex),
    appointment_date: toDateInput(row.appointment_date),
    time_slot: row.time_slot || "",
    doctor_name: row.doctor_name || "",
    appointment_type: row.appointment_type || row.mode_of_appointment || "",
    condition: row.condition || "",
    address: row.address || "",
    booked_by_name: row.booked_by_name || "",
    notes: row.notes || "",
    home_collection: !!row.home_collection,
  });
  const [err, setErr] = useState("");

  useBodyScrollLock();

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data: availData } = useDayAvailability(form.doctor_name, form.appointment_date, {
    patientId: row.patient_id,
    fileNo: row.file_no,
    exclude: row.id > 0 ? row.id : null,
  });
  const availSlots = availData ?? null;
  const slotCatalog = useSlotCatalog();

  const updateMutation = useUpdateAppointmentPatient();
  const saving = updateMutation.isPending;

  // A slot that has gone unavailable since the booking is still the one this
  // patient holds — it stays selectable so an unrelated edit never silently
  // drops it. Only a fresh pick has to land on a free slot.
  //
  // It is listed verbatim rather than through withCurrent(): most bookings
  // carry a sheet ("05. 1-2PM") or HealthRay ("13:00") label that the catalog
  // never had, so tagging those "(retired)" would claim the patient's slot was
  // discontinued when it is only written in another format.
  const offered = slotOptions(availSlots, slotCatalog).map((s) => ({
    value: s.slot_label,
    label: slotOptionLabel(s),
    available: s.available,
  }));
  const slotList = offered.some((s) => s.value === form.time_slot)
    ? offered
    : [
        ...(form.time_slot
          ? [{ value: form.time_slot, label: `${form.time_slot} — booked`, available: true }]
          : []),
        ...offered,
      ];

  const doctorList = withCurrent(
    doctors.map((d) => ({ value: d, label: d })),
    form.doctor_name,
  );

  const save = async () => {
    const name = form.patient_name.trim();
    if (!name) return setErr("Patient name is required");
    if (!/^[A-Za-z.\s'-]+$/.test(name)) return setErr("Patient name should contain letters only");
    if (!form.doctor_name) return setErr("Please select a doctor");
    if (!form.appointment_date) return setErr("Please select a date");
    if (form.phone && !/^\d{10}$/.test(form.phone))
      return setErr("Mobile number must be exactly 10 digits");
    const alts = form.alt_phone.map((v) => v.trim()).filter(Boolean);
    if (alts.some((v) => !/^\d{10}$/.test(v)))
      return setErr("Each alternate number must be exactly 10 digits");
    if (alts.some((v) => v === form.phone))
      return setErr("An alternate number must be different from the mobile number");
    if (new Set(alts).size !== alts.length)
      return setErr("The same alternate number is entered twice");
    if (form.dob && form.dob > todayStr()) return setErr("Date of birth cannot be in the future");
    if (!form.dob && form.age && +form.age > 120) return setErr("Age must be between 0 and 120");

    setErr("");
    try {
      await updateMutation.mutateAsync({
        id: row.id,
        patient_name: name,
        phone: form.phone,
        alt_phone: alts,
        dob: form.dob,
        age: form.dob ? "" : form.age,
        sex: form.sex,
        appointment_date: form.appointment_date,
        ...(canPickSlot && !isOnlineRow(form) ? { time_slot: form.time_slot } : null),
        doctor_name: form.doctor_name,
        appointment_type: form.appointment_type,
        condition: form.condition.trim(),
        address: form.address.trim(),
        booked_by_name: form.booked_by_name.trim(),
        notes: form.notes.trim(),
        home_collection: form.home_collection,
      });
      onClose();
    } catch (e) {
      setErr(e?.response?.data?.error || "Could not save. Please try again.");
    }
  };

  return (
    <>
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <div className="modal__hdr">
            <span className="modal__title">
              <Pencil size={16} aria-hidden="true" />
              {row.file_no ? `Edit Patient Details — ${row.file_no}` : "Edit Patient Details"}
            </span>
            <button className="modal__x" onClick={onClose} aria-label="Close">
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="modal__body">
            {err && <div className="modal__err">{err}</div>}

            <div className="fgrid">
              <label className="fld fld--wide">
                <span>Patient Name *</span>
                <input
                  value={form.patient_name}
                  onChange={(e) => set("patient_name", e.target.value)}
                  placeholder="Full name"
                  autoFocus
                />
              </label>
              <label className="fld">
                <span>
                  Mobile{" "}
                  {form.phone && form.phone.length !== 10 && (
                    <em className="fld__warn">{form.phone.length}/10</em>
                  )}
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={form.phone}
                  onChange={(e) => set("phone", e.target.value.replace(/\D/g, "").slice(0, 10))}
                  placeholder="10-digit number"
                />
              </label>
              <AltPhoneFields list={form.alt_phone} onChange={(next) => set("alt_phone", next)} />
              <DemographicFields
                dob={form.dob}
                age={form.age}
                sex={form.sex}
                onChange={(k, v) => set(k, v)}
              />
              <label className="fld">
                <span>Date *</span>
                <input
                  type="date"
                  value={form.appointment_date}
                  onChange={(e) => set("appointment_date", e.target.value)}
                />
              </label>
              <label className="fld">
                <span>Time Slot</span>
                <select
                  value={isOnlineRow(form) ? "" : form.time_slot}
                  onChange={(e) => set("time_slot", e.target.value)}
                  disabled={!canPickSlot || isOnlineRow(form)}
                  title={
                    isOnlineRow(form) ? ONLINE_SLOT_HINT : canPickSlot ? undefined : NO_SLOT_ACCESS
                  }
                >
                  <option value="">{isOnlineRow(form) ? ONLINE_NO_SLOT : "— Select slot"}</option>
                  {slotList.map((s) => (
                    <option
                      key={s.value}
                      value={s.value}
                      disabled={s.available === false && s.value !== form.time_slot}
                    >
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld fld--wide">
                <span>Doctor *</span>
                <select
                  value={form.doctor_name}
                  onChange={(e) => set("doctor_name", e.target.value)}
                >
                  <option value="">— Select doctor</option>
                  {doctorList.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Visit Type</span>
                <select
                  value={form.appointment_type}
                  onChange={(e) => set("appointment_type", e.target.value)}
                >
                  {withCurrent(MODE_OPTIONS, form.appointment_type).map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="fld">
                <span>Condition</span>
                <input
                  value={form.condition}
                  onChange={(e) => set("condition", e.target.value)}
                  placeholder="Diabetes / Thyroid…"
                />
              </label>
              <label className="fld fld--wide">
                <span>Address</span>
                <input
                  value={form.address}
                  onChange={(e) => set("address", e.target.value)}
                  placeholder="House / street, area, city, pincode"
                />
              </label>
              <label className="fld">
                <span>Booked By</span>
                <input
                  value={form.booked_by_name}
                  onChange={(e) => set("booked_by_name", e.target.value)}
                  placeholder="Your name"
                />
              </label>
              <label className="fld fld--wide">
                <span>Notes</span>
                <input
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                  placeholder="Any note…"
                />
              </label>
              <label className="fld fld--check fld--wide">
                <input
                  type="checkbox"
                  checked={form.home_collection}
                  onChange={(e) => set("home_collection", e.target.checked)}
                />
                <span>Needs home sample collection</span>
              </label>
            </div>

            <p className="modal__hint">
              File No is fixed: moving this booking to another patient is a reassignment, not an
              edit.
              <br />
              <Smartphone size={13} aria-hidden="true" /> Changing the date, slot, doctor or visit
              type regenerates the reporting time &amp; WhatsApp message.
            </p>
          </div>

          <div className="modal__foot">
            <button className="btn btn--ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ─── Call history expandable row content ───────────────────────────────────
// The two per-patient actions. They live in the Patient cell normally and move
// into the row's expander in compact mode, where that cell is cut down to the
// name and number — so compact never costs the desk an action.
function RowActions({ row, onBookNext, onRecords, onEditPatient, lockTitle }) {
  return (
    <>
      <button
        className="edit-pt-btn"
        title={
          lockTitle ||
          "Edit this patient's name, number, alternate numbers, age, gender and address"
        }
        onClick={() => onEditPatient(row)}
        disabled={!!lockTitle}
      >
        <Pencil size={12} aria-hidden="true" />
        Edit details
      </button>
      <button
        className="book-next-btn"
        title={lockTitle || "Book next appointment for this patient"}
        onClick={() => onBookNext(row)}
        disabled={!!lockTitle}
      >
        <Plus size={12} aria-hidden="true" />
        Book next
      </button>
      {row.patient_id && (
        <button
          className="records-btn"
          title="View all documents, prescriptions, labs and past visits"
          onClick={() => onRecords({ id: row.patient_id, name: row.patient_name })}
        >
          <FolderOpen size={12} aria-hidden="true" />
          All records
        </button>
      )}
    </>
  );
}

const CHANGE_GROUP_GAP_MS = 2 * 60 * 1000;
const CHANGES_SHOWN = 10;

const sameAction = (head, c) =>
  head.kind === "change" &&
  c.kind === "change" &&
  head.changed_by === c.changed_by &&
  head.appointment_id === c.appointment_id &&
  Math.abs(new Date(head.changed_at) - new Date(c.changed_at)) <= CHANGE_GROUP_GAP_MS;

const groupChanges = (changes) => {
  const groups = [];
  for (const c of changes) {
    const last = groups[groups.length - 1];
    if (last && sameAction(last[0], c)) last.push(c);
    else groups.push([c]);
  }
  return groups.map((items) => items.reverse());
};

const changeKey = (c) => `${c.kind}-${c.id ?? c.appointment_id}-${c.changed_at}`;

function CallHistoryPanel({ row, ccAgents, colSpan, details, actions, lockTitle }) {
  const [outcome, setOutcome] = useState("not_picked");
  const [calledBy, setCalledBy] = useState("");
  const [notes, setNotes] = useState("");
  const [reschedule, setReschedule] = useState("");
  const [confirmDel, setConfirmDel] = useState(null); // attempt object pending delete
  const [confirmChg, setConfirmChg] = useState(null); // change object pending delete
  const [showOlderChanges, setShowOlderChanges] = useState(false);

  useBodyScrollLock(!!confirmDel || !!confirmChg);

  const attemptsQuery = useCallAttempts(row.id);
  const changesQuery = useAppointmentChanges(row.id);
  const sessionsQuery = useCallSessions(row.id);
  const history = attemptsQuery.isPending ? null : attemptsQuery.data || [];
  const changes = changesQuery.data || [];
  const changeGroups = useMemo(() => groupChanges(changesQuery.data || []), [changesQuery.data]);
  const shownGroups = showOlderChanges ? changeGroups : changeGroups.slice(0, CHANGES_SHOWN);
  const sessions = sessionsQuery.data || [];

  const logMutation = useLogCallAttempt();
  const deleteAttempt = useDeleteCallAttempt();
  const deleteChange = useDeleteAppointmentChange();
  const saving = logMutation.isPending;
  const deleting = deleteAttempt.isPending || deleteChange.isPending;

  const logAttempt = async () => {
    if (!outcome) return;
    try {
      await logMutation.mutateAsync({
        appointment_id: row.id,
        outcome,
        called_by: calledBy.trim() || null,
        notes: notes.trim() || null,
        reschedule_date: outcome === "rescheduled" ? reschedule || null : null,
      });
      setNotes("");
      setReschedule("");
    } catch (e) {
      toast(e?.response?.data?.error || "Could not log this call. Please try again.", "error");
    }
  };

  const confirmDelete = async () => {
    if (!confirmDel) return;
    try {
      await deleteAttempt.mutateAsync(confirmDel.id);
    } finally {
      setConfirmDel(null);
    }
  };

  const confirmDeleteChange = async () => {
    if (!confirmChg) return;
    try {
      await deleteChange.mutateAsync(confirmChg.id);
    } finally {
      setConfirmChg(null);
    }
  };

  return (
    <tr className="hist-row">
      <td colSpan={colSpan} className="hist-cell">
        <div className="hist-wrap">
          {details && (
            <div className="rowdet">
              {details.map((d) => (
                <div className="rowdet__item" key={d.label}>
                  <span className="rowdet__lab">{d.label}</span>
                  <span className="rowdet__val">{d.value}</span>
                </div>
              ))}
              {actions && <div className="rowdet__actions">{actions}</div>}
              <div className="rowdet__hint">
                Shown in the Patient column when Compact rows is off.
              </div>
            </div>
          )}
          <div className="hist-title">
            <Phone size={14} aria-hidden="true" />
            Call History — {row.patient_name}
          </div>

          {row.booked_by_name && (
            <div className="hist-booked">
              <UserPlus size={13} aria-hidden="true" />
              <span>
                Booked by <strong>{row.booked_by_name}</strong>
                {row.booking_source ? ` · ${row.booking_source}` : ""}
                {/* created_at is when the booking was actually taken. booking_date
                    falls back to the appointment date when the form omits it, so it
                    can name a day the booking was not made on. */}
                {row.booked_at
                  ? ` · ${fmtDateTime(row.booked_at)}`
                  : row.booking_date
                    ? ` · ${prettyDate(row.booking_date)}`
                    : ""}
              </span>
              <span className="hist-booked__tag" title="Who took the booking, not a call attempt.">
                Booking
              </span>
            </div>
          )}

          {history === null ? (
            <div className="hist-loading">Loading history…</div>
          ) : history.length === 0 ? (
            <div className="hist-empty">No calls logged yet. Add the first attempt below.</div>
          ) : (
            <div className="hist-list">
              {history.map((h) => (
                <div key={h.id} className="hist-item">
                  <span className="hist-no">#{h.attempt_no}</span>
                  <span className="hist-when">{fmtDateTime(h.called_at)}</span>
                  <span className={`badge badge--${callColor(h.outcome)}`}>
                    {callLabel(h.outcome)}
                  </span>
                  {h.called_by && <span className="hist-by">— {h.called_by}</span>}
                  {h.reschedule_date && (
                    <span className="hist-resch">
                      <ArrowRight size={12} aria-hidden="true" />
                      {h.reschedule_date}
                    </span>
                  )}
                  {h.notes && <span className="hist-notes">“{h.notes}”</span>}
                  <button
                    className="hist-del"
                    title="Delete this call log"
                    aria-label="Delete this call log"
                    onClick={() => setConfirmDel(h)}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {sessions.length > 0 && (
            <div className="chg-section">
              <div className="chg-title">
                <PhoneCall size={13} aria-hidden="true" />
                Calling Activity (who pressed Calling, and for how long)
              </div>
              <div className="hist-list">
                {sessions.map((cs) => (
                  <div key={cs.id} className="hist-item">
                    <span className="hist-when">{fmtDateTime(cs.started_at)}</span>
                    {cs.called_by && <span className="hist-by">{cs.called_by}</span>}
                    <span className="badge badge--gray">{fmtCallDuration(cs)}</span>
                    {cs.ended_reason === "expired" && (
                      <span
                        className="hist-notes"
                        title="Nobody cleared the flag — it lapsed after 10 minutes, so this is a minimum, not a measured call."
                      >
                        timed out
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {changes.length > 0 && (
            <div className="chg-section">
              <div className="chg-title">
                <FileText size={13} aria-hidden="true" />
                Change History — all of this patient's visits
              </div>
              <div className="hist-list">
                {shownGroups.map((items) => {
                  const c = items[0];
                  const grouped = items.length > 1;
                  return (
                    <div
                      key={changeKey(c)}
                      className={`hist-item${c.kind === "superseded" ? " hist-item--superseded" : ""}`}
                    >
                      <span className="hist-when">{fmtDateTime(c.changed_at)}</span>
                      {grouped && c.changed_by && <span className="chg-by">{c.changed_by}</span>}
                      {items.map((ch) => (
                        <span key={changeKey(ch)} className={grouped ? "chg-chip" : "chg-one"}>
                          <span className="chg-field">{ch.field_label}</span>
                          {ch.kind === "audit" ? (
                            <span className="chg-new">{ch.new_value || ch.old_value || "—"}</span>
                          ) : (
                            <>
                              {ch.kind !== "booking" && ch.old_value && (
                                <>
                                  <span className="chg-old">{ch.old_value}</span>
                                  <span className="chg-arrow">
                                    <ArrowRight size={12} aria-hidden="true" />
                                  </span>
                                </>
                              )}
                              <span className="chg-new">{ch.new_value || "—"}</span>
                            </>
                          )}
                          {grouped && (
                            <button
                              className="hist-del hist-del--chip"
                              title={`Delete this ${ch.field_label} change`}
                              aria-label={`Delete this ${ch.field_label} change`}
                              onClick={() => setConfirmChg(ch)}
                            >
                              <X size={12} aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      ))}
                      {!grouped && c.changed_by && (
                        <span className="chg-by">by {c.changed_by}</span>
                      )}
                      {c.visit_date && c.appointment_id !== row.id && (
                        <span
                          className="chg-visit"
                          title="Recorded on another visit of this patient"
                        >
                          {prettyDate(String(c.visit_date).slice(0, 10))} visit
                        </span>
                      )}
                      {!grouped && c.kind === "change" && (
                        <button
                          className="hist-del"
                          title="Delete this change log"
                          aria-label="Delete this change log"
                          onClick={() => setConfirmChg(c)}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {changeGroups.length > CHANGES_SHOWN && (
                <button
                  type="button"
                  className="chg-more"
                  aria-expanded={showOlderChanges}
                  onClick={() => setShowOlderChanges((v) => !v)}
                >
                  {showOlderChanges
                    ? "Show fewer"
                    : `Show older (${changeGroups.length - CHANGES_SHOWN})`}
                </button>
              )}
            </div>
          )}

          {lockTitle && <p className="hist-lock">{lockTitle}</p>}
          <div className="hist-form" hidden={!!lockTitle}>
            <select
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              className={`csel csel--${callColor(outcome)}`}
            >
              {ATTEMPT_OUTCOMES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <input
              list="cc-agents-list"
              value={calledBy}
              onChange={(e) => setCalledBy(e.target.value)}
              placeholder="Called by"
              className="hist-input hist-input--by"
            />
            {outcome === "rescheduled" && (
              <input
                type="date"
                value={reschedule}
                onChange={(e) => setReschedule(e.target.value)}
                className="hist-input"
              />
            )}
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") logAttempt();
              }}
              placeholder="What happened / patient said…"
              className="hist-input hist-input--notes"
            />
            <button
              className="btn btn--primary hist-log-btn"
              onClick={logAttempt}
              disabled={saving}
            >
              {saving ? "Saving…" : "+ Log Call"}
            </button>
          </div>
        </div>

        {/* Delete confirmation dialog */}
        {confirmDel && (
          <div className="cdlg-overlay" onClick={() => !deleting && setConfirmDel(null)}>
            <div className="cdlg" onClick={(e) => e.stopPropagation()}>
              <div className="cdlg__icon">
                <Trash2 size={22} aria-hidden="true" />
              </div>
              <div className="cdlg__title">Delete this call log?</div>
              <div className="cdlg__body">
                <div className="cdlg__line">
                  <strong>#{confirmDel.attempt_no}</strong> · {fmtDateTime(confirmDel.called_at)}
                </div>
                <span className={`badge badge--${callColor(confirmDel.outcome)}`}>
                  {callLabel(confirmDel.outcome)}
                </span>
                {confirmDel.called_by && <span className="cdlg__by">— {confirmDel.called_by}</span>}
                {confirmDel.notes && <div className="cdlg__notes">“{confirmDel.notes}”</div>}
              </div>
              <div className="cdlg__hint">This action cannot be undone.</div>
              <div className="cdlg__actions">
                <button
                  className="btn btn--ghost"
                  onClick={() => setConfirmDel(null)}
                  disabled={deleting}
                >
                  Cancel
                </button>
                <button className="btn btn--danger" onClick={confirmDelete} disabled={deleting}>
                  {deleting ? "Deleting…" : "Delete"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete doctor-change confirmation dialog */}
        {confirmChg && (
          <div className="cdlg-overlay" onClick={() => !deleting && setConfirmChg(null)}>
            <div className="cdlg" onClick={(e) => e.stopPropagation()}>
              <div className="cdlg__icon">
                <Trash2 size={22} aria-hidden="true" />
              </div>
              <div className="cdlg__title">Delete this change log?</div>
              <div className="cdlg__body">
                <div className="cdlg__line">{fmtDateTime(confirmChg.changed_at)}</div>
                <span className="chg-field">{confirmChg.field_label}</span>
                <div className="cdlg__notes">
                  {confirmChg.old_value || "—"}{" "}
                  <ArrowRight size={12} aria-label="changed to" className="cdlg__arrow" />{" "}
                  {confirmChg.new_value || "—"}
                </div>
              </div>
              <div className="cdlg__hint">This action cannot be undone.</div>
              <div className="cdlg__actions">
                <button
                  className="btn btn--ghost"
                  onClick={() => setConfirmChg(null)}
                  disabled={deleting}
                >
                  Cancel
                </button>
                <button
                  className="btn btn--danger"
                  onClick={confirmDeleteChange}
                  disabled={deleting}
                >
                  {deleting ? "Deleting…" : "Delete"}
                </button>
              </div>
            </div>
          </div>
        )}
      </td>
    </tr>
  );
}

// call_date is the day the call was actually made, so the status is tied
// to that day and no other: a patient rung on the 20th for a visit on the
// 21st counts as called on the 20th, and the 21st reads "not called"
// again. Overwritten, not filled-in-if-empty — a date left by an earlier
// day's call would otherwise file today's call under that older day.
const callStatusPatches = (row, value, loggedInName) => {
  const patches = [["call_status", value]];
  if (value && !NO_ATTEMPT_STATUSES.includes(value)) {
    const today = todayStr();
    if (row.call_date !== today) patches.push(["call_date", today]);
    if (loggedInName && row.call_made_by !== loggedInName)
      patches.push(["call_made_by", loggedInName]);
  }
  return patches;
};

function PatientContact({ row }) {
  return (
    <>
      {row.phone ? (
        <a
          className="pcell__ph"
          href={`tel:${String(row.phone).replace(/\D/g, "")}`}
          title="Call this patient"
        >
          <Phone size={12} aria-hidden="true" />
          {fmtPhone(row.phone)}
        </a>
      ) : (
        <span className="pcell__ph pcell__ph--none">
          <Phone size={12} aria-hidden="true" />
          No phone number
        </span>
      )}
      {altList(row.alt_phone).map((alt) => (
        <a
          key={alt}
          className="pcell__ph pcell__ph--alt"
          href={`tel:${String(alt).replace(/\D/g, "")}`}
          title="Call this patient on the alternate number"
        >
          <Phone size={12} aria-hidden="true" />
          {fmtPhone(alt)}
          <em className="pcell__phtag">Alt</em>
        </a>
      ))}
      {row.file_no && <span className="pcell__file">{row.file_no}</span>}
      {(row.disp_sex || row.disp_age != null) && (
        <span className="pcell__ageSex">
          {[row.disp_sex, row.disp_age != null ? `${row.disp_age} yrs` : null]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
    </>
  );
}

function LastVisitCell({ lv }) {
  if (!lv?.date && !lv?.testsDate) return <span className="muted">No visit on record</span>;
  const age = daysAgo(lv.date);
  return (
    <div className="lastmo-cell">
      {lv.date ? (
        <>
          <span className="fu-date">
            {prettyDateWithYear(lv.date)}
            {age != null && ` · ${agoLabel(age)}`}
          </span>
          {lv.doctor || lv.mo ? (
            <>
              {lv.doctor && <span className="lastmo-name">{lv.doctor}</span>}
              {lv.mo && <span className="lastmo-date">MO: {lv.mo}</span>}
            </>
          ) : (
            <span className="lastmo-date">Doctor not recorded</span>
          )}
        </>
      ) : (
        <span className="muted">No consultation on record</span>
      )}
      {lv.testsDate && <span className="lastmo-date">Tests only: {prettyDate(lv.testsDate)}</span>}
    </div>
  );
}

// ─── Reassign Needed view ──────────────────────────────────────────────────
// Patients booked to a doctor who is now unavailable (leave / break / day off /
// holiday) for that date+slot. Shows the previous doctor + reason and lets you
// reassign to a free doctor.
function ReassignNeededView({ search }) {
  const [picks, setPicks] = useState({}); // appointment_id → doctor_id
  const [busyId, setBusyId] = useState(null);
  const [msg, setMsg] = useState(null);

  const conflictsQuery = useDoctorConflicts();
  const all = conflictsQuery.data || [];
  const words = String(search || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const conflicts = words.length
    ? all.filter((c) => {
        const text = [c.patient_name, c.file_no, c.phone, c.current_doctor]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return words.every((w) => text.includes(w));
      })
    : all;
  const days = new Set(conflicts.map((c) => c.appointment_date?.slice(0, 10))).size;
  const loading = conflictsQuery.isPending;

  const reassignMutation = useReassignAppointment();
  const loggedInName = useAuthStore(
    (s) => s.currentDoctor?.short_name || s.currentDoctor?.name || "",
  );
  const patientIds = useMemo(() => conflicts.map((c) => c.patient_id).filter(Boolean), [conflicts]);
  const lastVisit = useGhmLastVisit(patientIds).data || {};
  const patchMutation = usePatchAppointment(
    qk.ghm.conflicts("upcoming"),
    (old, id, field, value) =>
      Array.isArray(old)
        ? old.map((c) => (c.appointment_id === id ? { ...c, [field]: value } : c))
        : old,
  );
  const patch = (c, field, value) => patchMutation.mutate({ id: c.appointment_id, field, value });
  const setCallStatus = (c, value) => {
    for (const [field, v] of callStatusPatches(c, value, loggedInName)) patch(c, field, v);
  };

  const rowKey = (c) => `${c.plan || "booking"}-${c.appointment_id}`;

  const reassign = async (c) => {
    const did = picks[rowKey(c)];
    const target = c.suggested_doctors?.find((x) => x.doctor_id === did);
    if (!target) return setMsg({ ok: false, text: "Pick a doctor to reassign to." });
    setBusyId(rowKey(c));
    setMsg(null);
    try {
      await reassignMutation.mutateAsync({
        appointmentId: c.appointment_id,
        body: {
          to_doctor_id: target.doctor_id,
          to_doctor_name: target.doctor_name,
          reason: `Reassigned from ${c.current_doctor} (${c.reason})`,
          trigger: "manual",
          plan: c.plan || "booking",
        },
      });
      setMsg({
        ok: true,
        text:
          c.plan === "preferred"
            ? `${c.patient_name}'s preferred plan moved to ${target.doctor_name}`
            : `${c.patient_name} moved to ${target.doctor_name}`,
      });
    } catch (e) {
      const body = e?.response?.data;
      setMsg({ ok: false, text: body?.message || body?.error || "Reassign failed." });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="qfilter qfilter--note">
        <span className="qfilter__hint">
          Patients booked, or with a preferred date and time, from today onwards whose doctor is now
          unavailable (leave / break / day off) at that time. Reassign each to a free doctor.
          {!loading && conflicts.length > 0 && (
            <>
              {" "}
              <strong>
                {conflicts.length} patient{conflicts.length === 1 ? "" : "s"} across {days} day
                {days === 1 ? "" : "s"}
              </strong>
              {words.length ? ` match "${String(search).trim()}"` : ""}.
            </>
          )}
        </span>
      </div>

      {msg && (
        <div className={`reassign-msg reassign-msg--${msg.ok ? "ok" : "err"}`}>
          {msg.ok ? (
            <CheckCircle2 size={14} aria-hidden="true" />
          ) : (
            <X size={14} aria-hidden="true" />
          )}
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="ghm__loading">
          <div className="spinner" />
          Loading…
        </div>
      ) : conflictsQuery.isError ? (
        <div className="ghm__empty" role="alert">
          <div className="ghm__empty-title">Could not load the patients who need reassigning.</div>
          <div className="ghm__empty-sub">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => conflictsQuery.refetch()}
            >
              Try again
            </button>
          </div>
        </div>
      ) : conflicts.length === 0 ? (
        <div className="ghm__empty">
          <div className="ghm__empty-icon">
            <CheckCircle2 size={34} aria-hidden="true" />
          </div>
          <div className="ghm__empty-title">
            {words.length && all.length
              ? `No patient needing reassignment matches "${String(search).trim()}"`
              : "No reassignment needed from today onwards"}
          </div>
          <div className="ghm__empty-sub">
            {words.length && all.length
              ? `${all.length} patient${all.length === 1 ? "" : "s"} need reassigning. Clear the search to see them.`
              : "Every booked patient's doctor is available at their time."}
          </div>
        </div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th style={{ width: 36 }}>#</th>
                <th className="tl" style={{ minWidth: 170 }}>
                  Patient
                </th>
                <th style={{ width: 110 }}>Date</th>
                <th style={{ width: 130 }}>Slot</th>
                <th style={{ width: 180 }}>Previous Doctor</th>
                <th style={{ width: 130 }}>Why unavailable</th>
                <th style={{ width: 100 }}>Visit Type</th>
                <th style={{ width: 140 }}>Booking Status</th>
                <th style={{ width: 165 }}>Category</th>
                <th style={{ width: 110 }}>Mode</th>
                <th style={{ minWidth: 230, whiteSpace: "nowrap" }}>Last Visit</th>
                <th style={{ minWidth: 175, whiteSpace: "nowrap" }}>Call Status</th>
                <th style={{ minWidth: 120, whiteSpace: "nowrap" }}>Called By</th>
                <th className="tl" style={{ minWidth: 210 }}>
                  Notes / Reason
                </th>
                <th style={{ width: 200 }}>Reassign to</th>
                <th style={{ width: 110 }}></th>
              </tr>
            </thead>
            <tbody>
              {conflicts.map((c, i) => (
                <tr key={rowKey(c)}>
                  <td className="tc">
                    <span className="rnum">{i + 1}</span>
                  </td>
                  <td>
                    <div className="pcell">
                      <span className="pcell__name">{c.patient_name || "—"}</span>
                      <PatientContact row={c} />
                    </div>
                  </td>
                  <td>
                    {prettyDateWithYear(c.appointment_date?.slice(0, 10))}
                    {c.plan === "preferred" && (
                      <span
                        className="pref-tag"
                        title="The patient's preferred date and time, not a booking yet. Reassigning changes the preferred doctor only."
                      >
                        Preferred plan
                      </span>
                    )}
                  </td>
                  <td>{c.time_slot}</td>
                  <td>
                    <strong>{c.current_doctor}</strong>
                  </td>
                  <td>
                    <span
                      style={{
                        fontSize: 12,
                        background: "#fbeceb",
                        color: "#a05049",
                        borderRadius: 10,
                        padding: "2px 8px",
                      }}
                    >
                      {SLOT_REASON[c.reason] || c.reason}
                      {c.detail ? ` · ${c.detail}` : ""}
                    </span>
                  </td>
                  <td>
                    {c.visit_type && (
                      <span
                        className={`badge badge--${isNewVisitType(c.visit_type) ? "blue" : "amber"}`}
                      >
                        {c.visit_type}
                      </span>
                    )}
                  </td>
                  <td>
                    <ColorSelect
                      value={c.booking_status || ""}
                      options={bookingStatusOptions(c)}
                      onChange={(v) => patch(c, "booking_status", v)}
                    />
                  </td>
                  <td>
                    <ColorSelect
                      value={c.patient_category || ""}
                      options={PATIENT_CATEGORIES}
                      onChange={(v) => patch(c, "patient_category", v)}
                    />
                  </td>
                  <td>
                    <Dropdown
                      value={c.appointment_type || ""}
                      options={withCurrent(MODE_OPTIONS, c.appointment_type)}
                      onChange={(v) => patch(c, "appointment_type", v)}
                      variant="cell"
                      ariaLabel="Mode of appointment"
                    />
                  </td>
                  <td>
                    <LastVisitCell lv={lastVisit[c.patient_id]} />
                  </td>
                  <td>
                    <ColorSelect
                      value={c.call_status || "pending"}
                      options={callStatusOptions(c.call_status || "pending")}
                      onChange={(v) => setCallStatus(c, v)}
                    />
                  </td>
                  <td>
                    {c.call_made_by ? (
                      <div className="fu-cell">
                        <span className="fu-date">{c.call_made_by}</span>
                        {c.call_date && (
                          <span className="fu-time">
                            {prettyDate(String(c.call_date).slice(0, 10))}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <InlineEdit
                      value={c.call_notes}
                      onChange={(v) => patch(c, "call_notes", v)}
                      placeholder="Patient said… / reason…"
                      multiline
                    />
                  </td>
                  <td>
                    {c.suggested_doctors?.length ? (
                      <Dropdown
                        value={picks[rowKey(c)] || ""}
                        options={[
                          { value: "", label: "— choose —" },
                          ...c.suggested_doctors.map((d) => ({
                            value: d.doctor_id,
                            label: `${d.doctor_name}${d.same_specialty ? " (same specialty)" : ""}`,
                          })),
                        ]}
                        onChange={(v) => setPicks((p) => ({ ...p, [rowKey(c)]: Number(v) || "" }))}
                        variant="cell"
                        ariaLabel="Reassign to doctor"
                      />
                    ) : (
                      <em style={{ color: "#c0392b", fontSize: 12 }}>No doctor free this slot</em>
                    )}
                  </td>
                  <td>
                    <button
                      className="btn btn--primary"
                      disabled={busyId === rowKey(c) || !picks[rowKey(c)]}
                      title={
                        picks[rowKey(c)]
                          ? undefined
                          : c.suggested_doctors?.length
                            ? "Pick a doctor in Reassign to first"
                            : "No doctor is free at this time — move the patient to another date or slot"
                      }
                      onClick={() => reassign(c)}
                    >
                      {busyId === rowKey(c) ? "…" : "Reassign"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── "Calling now" flag ────────────────────────────────────────────────────
// One patient, one caller: an OBT agent marks the row before dialling so the
// rest of the team sees the call in progress instead of ringing the patient a
// second time. The claim expires server-side, so a closed tab never leaves a
// row locked.
function callMinsAgo(ts) {
  if (!ts) return 0;
  return Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 60000));
}

const CALLS_FILTER_OPTIONS = [
  { value: "all", label: "All patients" },
  { value: "mine", label: "My patients" },
  { value: "unassigned", label: "Unassigned" },
];

const callsFilterOptions = (team) => [
  ...CALLS_FILTER_OPTIONS,
  ...team.map((m) => ({ value: `member:${m.id}`, label: `Assigned to ${m.name}` })),
];

const memberOfFilter = (team, filter) =>
  team.find((m) => `member:${m.id}` === filter)?.name || null;

function DivideCallsDialog({ open, onClose, team, loadList, divide }) {
  const [list, setList] = useState(null);
  const [members, setMembers] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setList(null);
    setError("");
    setMembers(team.map((m) => m.id));
    loadList()
      .then(setList)
      .catch(() => setError("Could not load this list. Close and try again."));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadOf = (memberId) =>
    list ? Object.values(list.assignments).filter((a) => a.assigned_to_id === memberId).length : 0;
  const unassigned = list ? list.patientIds.filter((id) => !list.assignments[id]).length : 0;

  const toggle = (id) =>
    setMembers((cur) => (cur.includes(id) ? cur.filter((m) => m !== id) : [...cur, id]));

  const confirm = async () => {
    setError("");
    try {
      const res = await divide.mutateAsync({ patientIds: list.patientIds, memberIds: members });
      toast(
        `${res.assigned} patient${res.assigned === 1 ? "" : "s"} divided between the team.`,
        "success",
      );
      onClose();
    } catch (e) {
      setError(e?.response?.data?.error || "Could not divide the calls. Please try again.");
    }
  };

  return (
    <ConfirmModal
      open={open}
      title="Divide calls for today"
      variant="primary"
      confirmLabel={divide.isPending ? "Dividing…" : `Divide ${unassigned} patients`}
      confirmDisabled={!list || !unassigned || !members.length || divide.isPending}
      busy={divide.isPending}
      error={error || null}
      onCancel={onClose}
      onConfirm={confirm}
      message={
        !list ? (
          error ? null : (
            "Loading this list…"
          )
        ) : (
          <div className="divide">
            <p className="divide__sum">
              {list.patientIds.length} patients on this list ·{" "}
              <strong>{unassigned} unassigned</strong>
            </p>
            <fieldset className="divide__team">
              <legend>Share the unassigned patients between</legend>
              {team.map((m) => (
                <label key={m.id} className="divide__member">
                  <input
                    type="checkbox"
                    checked={members.includes(m.id)}
                    onChange={() => toggle(m.id)}
                  />
                  <span className="divide__name">{m.name}</span>
                  <span className="divide__load">{loadOf(m.id)} assigned</span>
                </label>
              ))}
            </fieldset>
            <p className="divide__hint">
              Patients already assigned keep their caller. The rest are shared so everyone ends up
              with a similar number. Assignments last for today only.
            </p>
            {list.withoutChart > 0 && (
              <p className="divide__hint">
                {list.withoutChart} row{list.withoutChart === 1 ? " has" : "s have"} no patient
                record and cannot be assigned.
              </p>
            )}
          </div>
        )
      }
    />
  );
}

function CallingFlag({ row, active, mine, claim, release, takeOver, lockLabel, lockTitle }) {
  const [error, setError] = useState("");
  const busy =
    (claim.isPending && claim.variables === row.id) ||
    (release.isPending && release.variables === row.id) ||
    (takeOver.isPending && takeOver.variables === row.id);

  const switchCall = async () => {
    try {
      await takeOver.mutateAsync(row.id);
      toast(`Previous call ended. You are now calling ${row.patient_name}.`, "success");
    } catch (e) {
      toast(e?.response?.data?.error || "Could not switch the call. Please try again.", "error");
    }
  };

  const toggle = async () => {
    setError("");
    try {
      if (mine) await release.mutateAsync(row.id);
      else await claim.mutateAsync(row.id);
    } catch (e) {
      const body = e?.response?.data;
      if (body?.error === "still_calling") {
        toast(body.message, "warn", 15000, {
          label: `End that call & call ${row.patient_name}`,
          onClick: switchCall,
        });
        return;
      }
      setError(body?.error || "Could not update the calling flag");
    }
  };

  if (lockLabel && !active) {
    return (
      <span className="calling-flag calling-flag--other" title={lockTitle}>
        <PhoneCall size={11} aria-hidden="true" />
        <span className="calling-flag__who">{lockLabel}</span>
      </span>
    );
  }

  if (active && !mine) {
    const mins = callMinsAgo(active.calling_since);
    return (
      <span
        className="calling-flag calling-flag--other"
        title={`${active.calling_by} is calling this patient — started ${mins} min ago`}
      >
        <PhoneCall size={11} aria-hidden="true" />
        <span className="calling-flag__who">{active.calling_by}</span>
        {mins > 0 && <span className="calling-flag__mins">{mins}m</span>}
      </span>
    );
  }

  return (
    <>
      <button
        className={`calling-flag calling-flag--btn${mine ? " calling-flag--mine" : ""}`}
        onClick={toggle}
        disabled={busy}
        aria-pressed={mine}
        title={
          mine
            ? "You marked this call in progress — click to end it (it ends on its own after 10 minutes)"
            : "Tell the team you are calling this patient now (ends on its own after 10 minutes)"
        }
      >
        <PhoneCall size={11} aria-hidden="true" />
        {mine ? "You" : "Calling"}
      </button>
      {error && <span className="calling-flag__err">{error}</span>}
    </>
  );
}

// ─── Main page ─────────────────────────────────────────────────────────────
export default function GHMPage() {
  const currentDoctor = useAuthStore((s) => s.currentDoctor);
  const loggedInName = currentDoctor?.short_name || currentDoctor?.name || "";
  const visibleTabs = VIEW_TABS.filter(
    (t) => !t.cap || hasAnyCapability(currentDoctor?.role, t.cap),
  );
  const canReassign = visibleTabs.some((t) => t.id === "reassign");
  const canAssignCalls = hasCapability(currentDoctor, CAP.OBT_ASSIGN);
  const canAssignSlots = hasCapability(currentDoctor, CAP.GHM_SLOT_ASSIGN);
  const defaultCallsFilter = "all";
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab =
    VIEW_TABS.find((t) => t.id === searchParams.get("tab")) ||
    VIEW_TABS.find((t) => t.id === readStoredTab()) ||
    VIEW_TABS[0];
  const [view, setView] = useState(initialTab.id); // by_date | tomorrow | fu3
  const [date, setDate] = useState(
    (/^\d{4}-\d{2}-\d{2}$/.test(searchParams.get("date") || "") && searchParams.get("date")) ||
      (initialTab.offset !== null ? addDaysStr(initialTab.offset) : todayStr()),
  );
  const [showNew, setShowNew] = useState(false);
  const [showSlots, setShowSlots] = useState(false);
  const [newPrefill, setNewPrefill] = useState(null);
  const [doctor, setDoctor] = useState(searchParams.get("doctor") || "All");
  const [collectionFilter, setCollectionFilter] = useState(searchParams.get("collection") || "all");
  const [modeFilter, setModeFilter] = useState(searchParams.get("appt_mode") || "all");
  const [callsFilter, setCallsFilter] = useState(searchParams.get("calls") || defaultCallsFilter);
  const [divideOpen, setDivideOpen] = useState(false);
  const [pillFilter, setPillFilter] = useState(() => knownPills(searchParams.get("pill")));
  const [missedFrom, setMissedFrom] = useState(searchParams.get("from") || missedRange(7).from);
  const [missedTo, setMissedTo] = useState(searchParams.get("to") || missedRange(7).to);
  const [missRisk, setMissRisk] = useState(searchParams.get("risk") || "");
  const [missSort, setMissSort] = useState(searchParams.get("sort") || "");
  const isMissed = view === "missed";
  const isChanges = view === "changes";
  const isTodayList = view === "by_date" && date === todayStr();
  const [compact, setCompact] = useState(searchParams.get("rows") === "compact");
  const [fullscreen, setFullscreen] = useState(false);
  // Debounced copy of `search` — drives the date-independent Patient Lookup fetch
  const [debouncedSearch, setDebouncedSearch] = useState(searchParams.get("q") || "");
  const [search, setSearch] = useState(searchParams.get("q") || "");
  const [recordFor, setRecordFor] = useState(null);
  const [editPatientFor, setEditPatientFor] = useState(null);
  const [expanded, setExpanded] = useState(null); // appointment_id of open history row
  const EXPORT_PAGE_SIZE = 100;

  const doctors = useGhmDoctors().data || [];
  const ccAgents = useCcAgents().data || [];

  // ── Switch the day-view tab (also sets the date) ─────────────────────────
  // Only `view` moves here. The URL is written in one place (the sync effect
  // below) — writing `tab` here too raced that effect, which rebuilds the query
  // from the searchParams of the render it was created in and so could replay a
  // snapshot taken before this write and drop `tab` again.
  const switchView = (tab) => {
    setView(tab.id);
    setExpanded(null);
    if (tab.offset !== null) setDate(addDaysStr(tab.offset));
    else setDate(todayStr());
  };

  const searchQ = debouncedSearch.trim();
  const lookupQ = view === "lookup" ? searchQ : "";

  const tabDefaultDate = (id) => {
    const t = VIEW_TABS.find((x) => x.id === id);
    return t && t.offset !== null ? addDaysStr(t.offset) : todayStr();
  };

  useEffect(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        const put = (k, v, def) => (v && v !== def ? next.set(k, v) : next.delete(k));
        next.set("tab", view);
        put("doctor", doctor, "All");
        put("collection", collectionFilter, "all");
        put("appt_mode", modeFilter, "all");
        put("calls", callsFilter, defaultCallsFilter);
        put("pill", pillFilter, "");
        put("rows", compact ? "compact" : "", "");
        put("q", searchQ, "");
        put("date", isMissed ? "" : date, tabDefaultDate(view));
        put("from", isMissed ? missedFrom : "", missedRange(7).from);
        put("to", isMissed ? missedTo : "", missedRange(7).to);
        put("risk", isMissed ? missRisk : "", "");
        put("sort", isMissed ? missSort : "", "");
        if (view !== "changes") {
          for (const k of ["cfrom", "cto", "ckind", "cdoctor", "cby", "cq"]) next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  }, [
    doctor,
    collectionFilter,
    modeFilter,
    callsFilter,
    defaultCallsFilter,
    pillFilter,
    compact,
    searchQ,
    date,
    view,
    isMissed,
    missedFrom,
    missedTo,
    missRisk,
    missSort,
    setSearchParams,
  ]);

  useEffect(() => {
    setPillFilter((prev) =>
      pillList(prev)
        .filter((b) => pillVisible(b, isTodayList))
        .join(","),
    );
  }, [isTodayList]);

  useEffect(() => {
    storeTab(view);
  }, [view]);

  // A stored or linked tab the role cannot open (Reassign is RECEPTION_OPS) would
  // otherwise leave the page on a tab with no visible button.
  useEffect(() => {
    if (visibleTabs.length && !visibleTabs.some((t) => t.id === view)) {
      switchView(visibleTabs[0]);
    }
  }, [view, visibleTabs.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtersActive =
    doctor !== "All" ||
    collectionFilter !== "all" ||
    modeFilter !== "all" ||
    callsFilter !== defaultCallsFilter ||
    pillFilter !== "" ||
    searchQ !== "" ||
    (isMissed
      ? missedFrom !== missedRange(7).from ||
        missedTo !== missedRange(7).to ||
        missRisk !== "" ||
        missSort !== ""
      : date !== tabDefaultDate(view));

  const resetFilterFields = () => {
    setDoctor("All");
    setCollectionFilter("all");
    setModeFilter("all");
    setCallsFilter(defaultCallsFilter);
    setPillFilter("");
    setDate(tabDefaultDate(view));
    setMissedFrom(missedRange(7).from);
    setMissedTo(missedRange(7).to);
    setMissRisk("");
    setMissSort("");
  };

  const resetFilters = () => {
    resetFilterFields();
    setSearch("");
    setDebouncedSearch("");
  };

  const buildQuery = useCallback(
    (pageNum, limit) => {
      const p = new URLSearchParams({ limit, page: pageNum });
      if (view === "missed") {
        p.set("mode", "missed");
        p.set("from", missedFrom);
        p.set("to", missedTo);
        if (missRisk) p.set("risk", missRisk);
        if (missSort) p.set("sort", missSort);
        if (doctor !== "All") p.set("doctor", doctor);
        if (collectionFilter === "home") p.set("home_collection", "1");
        if (HOME_SAMPLE_PARAM[collectionFilter])
          p.set("home_sample", HOME_SAMPLE_PARAM[collectionFilter]);
        if (modeFilter !== "all") p.set("appt_mode", modeFilter);
        if (callsFilter !== "all") p.set("calls", callsFilter);
        if (searchQ) p.set("q", searchQ);
        return p;
      }
      // Lookup is date-independent: it has no date filter, and the backend falls
      // back to today for the "upcoming booking" cutoff.
      if (view !== "lookup") p.set("date", date);
      if (doctor !== "All") p.set("doctor", doctor);
      if (collectionFilter === "home") p.set("home_collection", "1");
      if (HOME_SAMPLE_PARAM[collectionFilter])
        p.set("home_sample", HOME_SAMPLE_PARAM[collectionFilter]);
      if (modeFilter !== "all") p.set("appt_mode", modeFilter);
      if (callsFilter !== "all" && view !== "lookup") p.set("calls", callsFilter);
      if (pillFilter) p.set("bucket", pillFilter);
      // The Tomorrow and Follow-up tabs are follow-up calling lists: patients
      // whose follow-up is DUE on this date (matched on follow_up_date), not
      // appointments booked that day. Only "By Date" lists booked appointments.
      if (view === "tomorrow" || view === "fu3") p.set("mode", "followup");
      if (view === "booked10") {
        p.set("booked_before_days", String(BOOKED_LONG_AGO_DAYS));
        p.set("upcoming", "1");
      }
      if (view === "lookup") {
        p.set("mode", "lookup");
        p.set("q", lookupQ);
      } else if (searchQ) {
        p.set("q", searchQ);
      }
      return p;
    },
    [
      date,
      doctor,
      collectionFilter,
      modeFilter,
      callsFilter,
      pillFilter,
      view,
      lookupQ,
      searchQ,
      missedFrom,
      missedTo,
      missRisk,
      missSort,
    ],
  );

  const listEnabled = !isChanges && (view !== "lookup" || lookupQ.length > 0);
  const listKey = qk.ghm.list(buildQuery(1, PAGE_SIZE).toString());
  const queryClient = useQueryClient();
  const refreshRows = useCallback(
    (ids) => refreshGhmRows(queryClient, buildQuery, ids),
    [queryClient, buildQuery],
  );
  useGhmLive({ paused: showNew || !!editPatientFor, refreshRows });
  const listQuery = useGhmList({
    buildQuery,
    enabled: listEnabled,
    keepPrevious: view !== "lookup",
  });

  const pages = listEnabled ? listQuery.data?.pages || [] : [];
  const rows = useMemo(() => pages.flatMap((pg) => safeArr(pg?.data)), [pages]);
  const appDateAsks = useAppDateRequests("visit");
  const summary = pages[0]?.summary || {};
  const total = pages[0]?.total || 0;
  const loading = listEnabled && listQuery.isPending;
  const loadingMore = listQuery.isFetchingNextPage;
  const loadMore = () => listQuery.fetchNextPage();

  const patientIds = useMemo(() => rows.map((r) => r.patient_id).filter(Boolean), [rows]);
  const appointmentIds = useMemo(() => rows.map((r) => r.id).filter(Boolean), [rows]);
  const biomarkerQuery = useGhmBiomarkers(patientIds);
  const blockQuery = usePatientBlockStatus(patientIds);
  const lastVisitQuery = useGhmLastVisit(patientIds);
  const obtTeam = useObtTeam().data || [];
  const divideCalls = useDivideCalls();
  const attemptQuery = useCallAttemptCounts(appointmentIds);
  const activeCallQuery = useActiveCalls(appointmentIds);
  const categoryQuery = useCategoryCounts(view === "lookup" || isMissed ? null : date);
  const { claim: claimCall, release: releaseCall, takeOver: takeOverCall } = useCallClaim();
  // The date a row's preferred time applies to: the preferred date once one is
  // set, otherwise the appointment's own date.
  const preferredDates = useMemo(() => rows.map(slotCountDate), [rows]);
  const slotCountQuery = useGhmSlotCounts(preferredDates);
  const slotCounts = slotCountQuery.data || {};
  const biomarkers = biomarkerQuery.data || {};
  const blocks = blockQuery.data || {};
  const lastVisit = lastVisitQuery.data || {};
  const attemptCounts = attemptQuery.data || {};
  const activeCalls = activeCallQuery.data || {};
  const categoryCounts = categoryQuery.data || null;
  const slotsFromSchedule = useGhmDisplaySettings().data?.slots_from_schedule === true;
  const schedulePairs = useMemo(
    () =>
      rows
        .map((r) =>
          slotDoctor(r) && slotCountDate(r) ? `${slotDoctor(r)}|${slotCountDate(r)}` : null,
        )
        .filter(Boolean),
    [rows],
  );
  const scheduleSlots = useScheduleSlotsFor(schedulePairs, slotsFromSchedule).data || {};

  // Category options carry the day's headcount as a badge, the same way the
  // preferred-time options show how full a slot already is — the OBT agent sees
  // the mix while choosing, not only in the summary bar.
  const categoryOptions = useMemo(
    () =>
      PATIENT_CATEGORIES.map((c) => {
        const entry = c.value ? categoryCounts?.[c.value] : null;
        const count = entry?.count || 0;
        const cap = entry?.cap ?? null;
        // With a ceiling the badge reads "8/10", so the desk sees the limit
        // before it is hit rather than after (33-PATIENT-SCHEME-PLAN.md §5).
        const full = cap !== null && count >= cap;
        return {
          ...c,
          badge: cap !== null ? `${count}/${cap}` : count || undefined,
          badgeTone: full ? "red" : undefined,
          badgeTitle:
            cap !== null
              ? full
                ? `${c.label} is full for today — ${count} of ${cap}`
                : `${count} of ${cap} allowed today`
              : count
                ? `${count} patient${count > 1 ? "s" : ""} in this category today`
                : undefined,
        };
      }),
    [categoryCounts],
  );
  // The list itself is being refetched while rows are already on screen — a
  // refetch on focus or a stale-time refresh. The rows shown are the previous
  // answer until it lands, so the header says so. The per-row batches
  // (biomarkers, last MO, slot counts, attempt counts) are decorations that
  // fill in on their own; they must not make the whole sheet look busy.
  const refreshing = !listQuery.isPending && listQuery.isFetching;

  const exportMutation = useExportPages(buildQuery, EXPORT_PAGE_SIZE);
  const buildDivideQuery = useCallback(
    (pageNum, limit) => {
      const p = buildQuery(pageNum, limit);
      p.delete("calls");
      return p;
    },
    [buildQuery],
  );
  const divideListMutation = useExportPages(buildDivideQuery, EXPORT_PAGE_SIZE);

  const loadDivideList = useCallback(async () => {
    const all = await divideListMutation.mutateAsync();
    const patientIds = [...new Set(all.map((r) => r.patient_id).filter(Boolean))];
    return {
      patientIds,
      assignments: await fetchObtAssignments(patientIds),
      withoutChart: all.filter((r) => !r.patient_id).length,
    };
  }, [divideListMutation]);

  const buildBookedTodayQuery = useCallback(
    (pageNum, limit) =>
      new URLSearchParams({ limit, page: pageNum, date: todayStr(), booked: "today" }),
    [],
  );
  const bookedTodayMutation = useExportPages(buildBookedTodayQuery, EXPORT_PAGE_SIZE);
  const exporting = exportMutation.isPending || bookedTodayMutation.isPending;

  // Exports whatever the current tab is showing, filters included — the file is
  // named after the tab and its date so a By Date and a Follow-up export of the
  // same day do not overwrite each other in the downloads folder.
  const runExport = useCallback(async (mutation, label, sheetDate, options, emptyMessage) => {
    try {
      const all = await mutation.mutateAsync();
      if (!all.length) {
        toast(emptyMessage, "warn");
        return;
      }
      // The sheet names the last consultant seen, which lives outside the row —
      // fetched for the exported rows, not just the ones on screen.
      const lastSeen = await fetchLastVisit(
        all.map((r) => r.patient_id),
        String(sheetDate).slice(0, 10),
      ).catch(() => ({}));
      const owners = await fetchObtAssignments(all.map((r) => r.patient_id)).catch(() => ({}));
      const counts = await exportWatiWorkbook(all, sheetDate, label, lastSeen, owners, options);
      if (!counts.total) toast("No patients with a phone number to export.", "warn");
    } catch (e) {
      // Without this the whole export failed into an unhandled rejection and
      // the button just looked broken.
      console.error("[GHM export] failed", e);
      toast(`Export failed: ${e?.response?.data?.error || e?.message || e}`, "error");
    }
  }, []);

  const exportWati = useCallback(
    () =>
      runExport(
        exportMutation,
        [EXPORT_LABELS[view] || "ghm-export", pillFileLabel(pillFilter)].filter(Boolean).join("_"),
        view === "lookup" ? todayStr() : date,
        {},
        "Nothing to export for this view.",
      ),
    [runExport, exportMutation, date, view, pillFilter],
  );

  const exportBookedToday = useCallback(
    () =>
      runExport(
        bookedTodayMutation,
        "ghm-booked-today",
        todayStr(),
        { bookings: true, singleSheet: "Booked Today" },
        "No appointments have been booked today yet.",
      ),
    [runExport, bookedTodayMutation],
  );

  // Debounce the search box so the Patient Lookup fetch fires after typing stops.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const patchMutation = usePatchAppointment(listKey, (old, id, field, value) => {
    if (!old?.pages) return old;
    const before = old.pages.flatMap((pg) => safeArr(pg?.data)).find((r) => r.id === id);
    const bucket = SUMMARY_BUCKET[field];
    const from = before && bucket ? bucket(before[field]) : null;
    const to = bucket ? bucket(value) : null;
    const moved = from !== to;
    return {
      ...old,
      pages: old.pages.map((pg) => ({
        ...pg,
        data: safeArr(pg?.data).map((r) => (r.id === id ? { ...r, [field]: value } : r)),
        summary: moved
          ? {
              ...pg.summary,
              ...(from ? { [from]: Math.max(0, (pg.summary?.[from] || 0) - 1) } : null),
              ...(to ? { [to]: (pg.summary?.[to] || 0) + 1 } : null),
            }
          : pg.summary,
      })),
    };
  });

  const patch = useCallback(
    (id, field, value, extra) => patchMutation.mutate({ id, field, value, extra }),
    [patchMutation],
  );
  const saveOnlineConsult = useSaveOnlineConsult(listKey);

  const [preferredChange, setPreferredChange] = useState(null);
  const changePreferredDate = useCallback(
    (row, value) => {
      const current = String(row.preferred_date || "").slice(0, 10);
      const setBySomeoneElse =
        current &&
        value !== current &&
        row.preferred_set_by_id &&
        row.preferred_set_by_id !== currentDoctor?.id;
      if (setBySomeoneElse) setPreferredChange({ row, current, value });
      else patch(row.id, "preferred_date", value);
    },
    [patch, currentDoctor?.id],
  );
  const confirmPreferredChange = () => {
    patch(preferredChange.row.id, "preferred_date", preferredChange.value);
    setPreferredChange(null);
  };

  const bookNext = useCallback((row) => {
    setNewPrefill({
      patient_name: row.patient_name,
      file_no: row.file_no,
      phone: row.phone,
      condition: row.condition,
      address: row.address,
      doctor_name: row.doctor_name,
      alt_phone: row.alt_phone,
      dob: row.disp_dob,
      age: row.disp_age,
      sex: row.disp_sex,
      preferred_date:
        row.preferred_date && String(row.preferred_date).slice(0, 10) >= todayStr()
          ? String(row.preferred_date).slice(0, 10)
          : "",
      preferred_time_slot: row.preferred_time_slot || "",
    });
    setShowNew(true);
  }, []);

  const saving = useMemo(() => {
    const v = patchMutation.variables;
    return patchMutation.isPending && v ? { [v.id]: true } : {};
  }, [patchMutation.isPending, patchMutation.variables]);

  // ── When call status changes, auto-fill date + caller (logged-in user) ────
  const handleCallStatus = useCallback(
    (row, value) => {
      for (const [field, v] of callStatusPatches(row, value, loggedInName)) patch(row.id, field, v);
    },
    [patch, loggedInName],
  );

  // Per-tab column visibility
  const showShowNoShow = false; // Show/No-Show column hidden on all tabs
  const showRecovery = false; // Recovery column hidden on all tabs
  const showCallStatus = true;
  const showCalledBy = false;
  const showCallDate = true;
  const showFollowUpDate = true;
  const showOnlineConsult = true;
  // Which visit each row is showing. Lookup spans every date, and the Tomorrow
  // and Follow-up tabs mix two kinds of row — an appointment booked on the
  // date, and an older visit whose follow-up falls due on it — which look
  // identical without this column: the follow-up rows carry their own (older)
  // visit date, so a date matching the tab means "booked that day". Only the
  // Today tab is one kind of row throughout, where it would repeat 50 times.
  const showApptDate = view !== "by_date";
  // Where the patient is in the day — the same states the OPD board shows.
  // Only once the day has arrived: on a future date nobody has checked in yet,
  // so every row would read "Pending".
  const showVisitStatus = view === "by_date" && date <= todayStr();
  const showBookedOn = view === "booked10";
  // The table's columns in render order — the same order as the <thead> cells
  // and the row's <td>s below. Compact mode hides columns by position, and the
  // expander spans them, so both read this list instead of counting by hand.
  const columnKeys = useMemo(
    () =>
      [
        "calling",
        "num",
        isMissed && "missed",
        isMissed && "miss_history",
        showApptDate && "appt_date",
        showBookedOn && "booked_on",
        showBookedOn && "booked_ago",
        showVisitStatus && "visit_status",
        "patient",
        "biomarkers",
        "booking_status",
        "visit_type",
        "category",
        "mode",
        "doctor",
        "last_visit",
        showShowNoShow && "show_no_show",
        showCallStatus && "call_status",
        showRecovery && "recovery",
        showCalledBy && "called_by",
        showCallDate && "call_date",
        showFollowUpDate && "follow_up",
        showOnlineConsult && "online_consult",
        "preferred_doctor",
        "preferred_date",
        "preferred_time",
        "home_collection",
        "notes",
        "rx_by",
      ].filter(Boolean),
    [
      isMissed,
      showApptDate,
      showBookedOn,
      showVisitStatus,
      showShowNoShow,
      showCallStatus,
      showRecovery,
      showCalledBy,
      showCallDate,
      showFollowUpDate,
      showOnlineConsult,
    ],
  );

  const colSpan = columnKeys.length;

  const activeFilters =
    (doctor !== "All" ? 1 : 0) +
    (collectionFilter !== "all" ? 1 : 0) +
    (modeFilter !== "all" ? 1 : 0) +
    (callsFilter !== defaultCallsFilter ? 1 : 0) +
    (pillFilter ? 1 : 0);

  const typing = view === "lookup" && search.trim() !== debouncedSearch.trim();
  const searching = view === "lookup" && (typing || (listEnabled && loading));
  const busy = ((loading && rows.length > 0) || refreshing) && !searching;
  const coldLoading = (loading && rows.length === 0) || searching;
  const showRows = rows.length > 0 && !searching;

  const canFit = view !== "reassign" && showRows;
  const { ref: pageRef, height: pageHeight, fitted } = useViewportFill(canFit);

  // Full screen drops the header chrome so the list itself gets the whole
  // screen. It asks the browser for real fullscreen too, but the layout does
  // not depend on that being granted — the page covers the viewport either way,
  // and Escape leaves in both cases.
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      setFullscreen(false);
      return;
    }
    setFullscreen(true);
    pageRef.current?.requestFullscreen?.().catch(() => {});
  }, [pageRef]);

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setFullscreen(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape" || document.fullscreenElement) return;
      setFullscreen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  return (
    <ApprovalsProvider ids={appointmentIds}>
      <div
        className={`ghm ${fitted ? "ghm--fit" : ""} ${fullscreen ? "ghm--full" : ""}`}
        ref={pageRef}
        style={fitted && !fullscreen ? { height: pageHeight } : undefined}
      >
        <ConfirmModal
          open={!!preferredChange}
          title="Change the preferred date someone else set?"
          variant="primary"
          cancelLabel={preferredChange ? `Keep ${prettyDate(preferredChange.current)}` : "Cancel"}
          confirmLabel={
            preferredChange?.value
              ? `Change to ${prettyDate(preferredChange.value)}`
              : "Remove preferred date"
          }
          onCancel={() => setPreferredChange(null)}
          onConfirm={confirmPreferredChange}
          message={
            preferredChange && (
              <>
                <strong>
                  {preferredChange.row.patient_name}
                  {preferredChange.row.file_no ? ` · ${preferredChange.row.file_no}` : ""}
                </strong>
                <br />
                {preferredChange.row.preferred_set_by || "Someone"} set the preferred date to{" "}
                <strong>{prettyDate(preferredChange.current)}</strong>
                {preferredChange.row.preferred_set_at
                  ? ` on ${fmtDateTime(preferredChange.row.preferred_set_at)}`
                  : ""}
                .
                <br />
                {preferredChange.value ? (
                  <>
                    You are changing it to <strong>{prettyDate(preferredChange.value)}</strong>.
                  </>
                ) : (
                  "You are removing it."
                )}{" "}
                Check with the patient or the caller before you change it.
              </>
            )
          }
        />

        <DivideCallsDialog
          open={divideOpen}
          onClose={() => setDivideOpen(false)}
          team={obtTeam}
          loadList={loadDivideList}
          divide={divideCalls}
        />

        {/* CC agents datalist — used by all "Called By" inputs */}
        <datalist id="cc-agents-list">
          {ccAgents.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>

        <div className="ghm__top">
          {/* ── Header ── */}
          <div className="ghm__hdr">
            <div className="ghm__title">
              <h1>Daily Patient Sheet</h1>
              {busy && (
                <span className="ghm__busy">
                  <span className="ghm__busy-dot" aria-hidden="true" />
                  {searchQ || typing ? "Searching…" : "Updating…"}
                </span>
              )}
            </div>
            <div className="ghm__controls">
              {!isChanges && (
                <>
                  <SearchBox
                    value={search}
                    onChange={setSearch}
                    placeholder={
                      view === "lookup"
                        ? "Search any patient — name, file no, phone"
                        : isMissed
                          ? "Search missed patients — name, file no, phone"
                          : view === "reassign"
                            ? "Search by patient name, file no, phone or doctor"
                            : "Search this date — name, file no, phone, condition"
                    }
                  />
                  {view !== "reassign" && (
                    <GhmFilters
                      view={view}
                      date={date}
                      doctor={doctor}
                      doctors={doctors}
                      collectionFilter={collectionFilter}
                      modeFilter={modeFilter}
                      callsFilter={callsFilter}
                      defaultCallsFilter={defaultCallsFilter}
                      team={obtTeam}
                      activeCount={activeFilters}
                      onApply={(next) => {
                        setDate(next.date || todayStr());
                        setDoctor(next.doctor);
                        setCollectionFilter(next.collectionFilter);
                        setModeFilter(next.modeFilter);
                        setCallsFilter(next.callsFilter);
                      }}
                      defaultDate={tabDefaultDate(view)}
                      onReset={resetFilterFields}
                    />
                  )}
                  {filtersActive && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={resetFilters}
                      title="Clear search, doctor, collection, mode, calls and date filters"
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      <span className="ghm__btn-label">Reset filters</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn btn--ghost ${compact ? "btn--on" : ""}`}
                    aria-pressed={compact}
                    onClick={() => setCompact((v) => !v)}
                    title={
                      compact
                        ? "Back to the roomier row height"
                        : "Smaller text and tighter rows — every column stays, so more patients fit a screen"
                    }
                  >
                    <Rows3 size={14} aria-hidden="true" />
                    <span className="ghm__btn-label">Compact rows</span>
                  </button>
                </>
              )}
              <CallOutcomePrompt />
              <button
                type="button"
                className={`btn btn--ghost ${fullscreen ? "btn--on" : ""}`}
                aria-pressed={fullscreen}
                onClick={toggleFullscreen}
                title={
                  fullscreen
                    ? "Leave full screen (Esc)"
                    : "Hide the header and tabs so the list fills the screen"
                }
              >
                {fullscreen ? (
                  <Minimize2 size={14} aria-hidden="true" />
                ) : (
                  <Maximize2 size={14} aria-hidden="true" />
                )}
                <span className="ghm__btn-label">
                  {fullscreen ? "Exit full screen" : "Full screen"}
                </span>
              </button>
              {canAssignCalls &&
                view !== "reassign" &&
                view !== "lookup" &&
                !isMissed &&
                !isChanges && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => setDivideOpen(true)}
                    disabled={!listEnabled || total === 0 || !obtTeam.length}
                    title={
                      obtTeam.length
                        ? "Share today's calls on this list between the OBT team"
                        : "No OBT team members found"
                    }
                  >
                    <Users size={14} aria-hidden="true" />
                    <span className="ghm__btn-label">Divide calls</span>
                  </button>
                )}
              {view !== "reassign" && !isMissed && !isChanges && (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={exportWati}
                  disabled={exporting || !listEnabled || total === 0}
                  title={
                    total === 0 ? "Nothing to export in this view" : "Download this list as Excel"
                  }
                >
                  <Download size={14} aria-hidden="true" />
                  <span className="ghm__btn-label">
                    {exportMutation.isPending ? "Exporting…" : "Export Excel"}
                  </span>
                </button>
              )}
              {view !== "reassign" && (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={exportBookedToday}
                  disabled={exporting}
                  title="Download every appointment booked today, whatever date it is for"
                >
                  <CalendarArrowDown size={14} aria-hidden="true" />
                  <span className="ghm__btn-label">
                    {bookedTodayMutation.isPending ? "Exporting…" : "Booked today"}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setShowSlots(true)}
                title="See any consultant's slots for a day, with how many patients each holds and its limits"
              >
                <CalendarClock size={14} aria-hidden="true" />
                <span className="ghm__btn-label">Consultant slots</span>
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  setNewPrefill(null);
                  setShowNew(true);
                }}
              >
                <Plus size={15} aria-hidden="true" />
                New Appointment
              </button>
            </div>
          </div>

          <DecidedRequests
            doctorId={currentDoctor?.id}
            onShow={(a) => {
              setView("by_date");
              setDate(a.appointment_date);
              setSearch(a.file_no || a.patient_name || "");
              setDebouncedSearch(a.file_no || a.patient_name || "");
            }}
          />

          {/* ── View tabs ── */}
          <div className="ghm__tabs">
            {visibleTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`ghm__tab ${view === t.id ? "ghm__tab--active" : ""}`}
                title={t.hint}
                onClick={() => switchView(t)}
              >
                <t.Icon size={14} aria-hidden="true" />
                {/* The By Date tab is "Today" until another date is picked — then
                  it says so, with the date underneath, rather than still
                  claiming to show today. */}
                {t.id === "by_date" && view === t.id && date !== todayStr() ? "By Date" : t.label}
                {t.offset !== null && (
                  <span className="ghm__tab-date">
                    {prettyDate(view === t.id ? date : addDaysStr(t.offset))}
                  </span>
                )}
              </button>
            ))}
          </div>

          {isMissed && (
            <div className="miss-range" role="group" aria-label="Missed date range">
              <div className="miss-range__fld">
                <span>Missed from</span>
                <DatePicker
                  value={missedFrom}
                  onChange={(v) => setMissedFrom(v || missedRange(7).from)}
                  minDate={addDaysStr(-MISSED_MAX_DAYS)}
                  maxDate={missedTo}
                  clearable={false}
                />
              </div>
              <div className="miss-range__fld">
                <span>to</span>
                <DatePicker
                  value={missedTo}
                  onChange={(v) => setMissedTo(v || missedRange(7).to)}
                  minDate={missedFrom}
                  maxDate={addDaysStr(-1)}
                  clearable={false}
                />
              </div>
              <div className="miss-range__quick">
                {[
                  { days: 1, label: "Yesterday" },
                  { days: 7, label: "Last 7 days" },
                  { days: 30, label: "Last 30 days" },
                ].map((q) => {
                  const r = missedRange(q.days);
                  const on = missedFrom === r.from && missedTo === r.to;
                  return (
                    <button
                      key={q.days}
                      type="button"
                      className={`btn btn--ghost ${on ? "btn--on" : ""}`}
                      aria-pressed={on}
                      onClick={() => {
                        setMissedFrom(r.from);
                        setMissedTo(r.to);
                      }}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
              <Dropdown
                value={missRisk}
                options={MISS_RISK_OPTIONS}
                onChange={setMissRisk}
                ariaLabel="Missed history"
              />
              <Dropdown
                value={missSort}
                options={MISS_SORT_OPTIONS}
                onChange={setMissSort}
                ariaLabel="Sort missed patients"
              />
              <span className="miss-range__hint">
                Up to {MISSED_MAX_DAYS} days back. Today's patients appear here once the day is
                over.
              </span>
            </div>
          )}
        </div>

        {showSlots && (
          <ConsultantSlotsPanel
            doctors={doctors}
            defaultDate={date}
            onClose={() => setShowSlots(false)}
          />
        )}

        {/* ── New Appointment modal ── */}
        {showNew && (
          <NewAppointmentModal
            doctors={doctors}
            canPickSlot={canAssignSlots}
            defaultDate={date}
            prefill={newPrefill}
            onClose={() => {
              setShowNew(false);
              setNewPrefill(null);
            }}
            onCreated={(createdDate) => {
              setShowNew(false);
              setNewPrefill(null);
              if (!isMissed && createdDate !== date) setDate(createdDate);
            }}
          />
        )}

        {editPatientFor && (
          <EditPatientModal
            row={editPatientFor}
            doctors={doctors}
            canPickSlot={canAssignSlots}
            onClose={() => setEditPatientFor(null)}
          />
        )}

        {recordFor && (
          <PatientRecordModal
            patientId={recordFor.id}
            patientName={recordFor.name}
            onClose={() => setRecordFor(null)}
          />
        )}

        {/* canReassign re-checks the capability here, not just on the tab: hiding a
          tab is presentation, and the body must not render if the view is ever
          reached another way (deep link, persisted view state). */}
        {view === "reassign" && canReassign ? (
          <ReassignNeededView search={search} />
        ) : isChanges ? (
          <StatusChangesView
            doctors={doctors}
            renderHistory={(row, colSpan) => (
              <CallHistoryPanel row={row} ccAgents={ccAgents} colSpan={colSpan} />
            )}
          />
        ) : (
          <>
            {/* ── Summary ── */}
            {!isMissed && (showRows || pillFilter) && (
              <Summary
                summary={summary}
                filter={pillFilter}
                onFilter={setPillFilter}
                isTodayList={isTodayList}
              />
            )}

            {/* ── Loading ── */}
            {coldLoading && (
              <div className="ghm__loading">
                <div className="spinner" />
                {searching ? "Searching…" : "Loading…"}
              </div>
            )}

            {/* ── Empty ── */}
            {!coldLoading && !loading && rows.length === 0 && view === "lookup" && (
              <div className="ghm__empty">
                <div className="ghm__empty-icon">
                  <Search size={34} aria-hidden="true" />
                </div>
                <div className="ghm__empty-title">
                  {lookupQ ? "No patient found" : "Search a patient to begin"}
                </div>
                <div className="ghm__empty-sub">
                  {lookupQ
                    ? "No patient matches that name, file number, or phone. Clearing the filters may widen the search."
                    : "Type a name, file number, or phone. Every patient is searched, whatever date is selected — the date only sets the point the Follow-up column counts forward from."}
                </div>
              </div>
            )}
            {!coldLoading && !loading && rows.length === 0 && isMissed && (
              <div className="ghm__empty">
                <div className="ghm__empty-icon">
                  <CalendarX size={34} aria-hidden="true" />
                </div>
                <div className="ghm__empty-title">
                  {searchQ
                    ? `No missed patient matches “${searchQ}”`
                    : `No missed patients between ${prettyDate(missedFrom)} and ${prettyDate(missedTo)}`}
                </div>
                <div className="ghm__empty-sub">
                  Everyone due in this range came in, has a new booking, or was closed as Not
                  Interested. Widen the date range or clear the filters to see more.
                </div>
                {filtersActive && (
                  <button type="button" className="btn btn--ghost" onClick={resetFilters}>
                    Clear filters
                  </button>
                )}
              </div>
            )}
            {!coldLoading && !loading && rows.length === 0 && view !== "lookup" && !isMissed && (
              <div className="ghm__empty">
                <div className="ghm__empty-icon">
                  {searchQ ? (
                    <Search size={34} aria-hidden="true" />
                  ) : (
                    <ClipboardList size={34} aria-hidden="true" />
                  )}
                </div>
                <div className="ghm__empty-title">
                  {searchQ
                    ? view === "booked10"
                      ? `No upcoming patient matches “${searchQ}”`
                      : `No patient matches “${searchQ}” on ${prettyDate(date)}`
                    : callsFilter === "mine"
                      ? "No patients assigned to you on this list"
                      : callsFilter === "unassigned"
                        ? "Every patient on this list is assigned"
                        : memberOfFilter(obtTeam, callsFilter)
                          ? `No patients assigned to ${memberOfFilter(obtTeam, callsFilter)} on this list`
                          : view === "booked10"
                            ? `No upcoming patients were booked ${BOOKED_LONG_AGO_DAYS} or more days ago`
                            : `No appointments found for ${date}`}
                </div>
                <div className="ghm__empty-sub">
                  {searchQ
                    ? "The search covers this whole date, not just the rows loaded. Try Patient Lookup to search every date."
                    : callsFilter === "mine"
                      ? "Today's calls have not been divided yet, or none of your patients are on this list. Ask your team lead to divide the calls, or see the whole list."
                      : callsFilter !== "all"
                        ? "Clear the Calls filter to see the whole list."
                        : "Select a different date or check if appointments have been booked."}
                </div>
                {!searchQ && callsFilter !== "all" && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => setCallsFilter("all")}
                  >
                    Show all patients
                  </button>
                )}
              </div>
            )}

            {/* ── Table ── */}
            {showRows && (
              <div className="tbl-wrap">
                <table className={`tbl ${compact ? "tbl--compact" : ""}`}>
                  <thead>
                    <tr>
                      <th style={{ width: 96 }}>Calling</th>
                      <th style={{ width: 36 }}>#</th>
                      {isMissed && <th style={{ minWidth: 150 }}>Missed</th>}
                      {isMissed && (
                        <th className="tl" style={{ minWidth: 260 }}>
                          Missed history &amp; next step
                        </th>
                      )}
                      {showApptDate && <th style={{ width: 120 }}>Appointment</th>}
                      {showBookedOn && (
                        <th style={{ width: 150 }} title="Oldest booking first">
                          <span className="th-sort">
                            Booked On
                            <ArrowUp size={12} aria-label="oldest first" />
                          </span>
                        </th>
                      )}
                      {showBookedOn && (
                        <th style={{ width: 110 }} title="Days since the booking was taken">
                          Booked Ago
                        </th>
                      )}
                      {showVisitStatus && <th style={{ width: 120 }}>Visit Status</th>}
                      <th className="tl" style={{ minWidth: 170 }}>
                        Patient
                      </th>
                      <th className="tl" style={{ width: 155 }}>
                        Biomarkers (auto)
                      </th>
                      <th style={{ width: 140 }}>Booking Status</th>
                      <th style={{ width: 100 }}>Visit Type</th>
                      <th style={{ width: 165 }}>Category</th>
                      <th style={{ width: 110 }}>Mode</th>
                      <th style={{ width: 220 }}>Doctor</th>
                      <th style={{ minWidth: 230, whiteSpace: "nowrap" }}>Last Visit</th>
                      {showShowNoShow && <th style={{ width: 150 }}>Show / No Show</th>}
                      {showCallStatus && (
                        <th style={{ minWidth: 175, whiteSpace: "nowrap" }}>Call Status</th>
                      )}
                      {showRecovery && <th style={{ width: 150 }}>Recovery</th>}
                      {showCalledBy && (
                        <th style={{ minWidth: 120, whiteSpace: "nowrap" }}>Called By</th>
                      )}
                      {showCallDate && <th style={{ minWidth: 110 }}>Call Date</th>}
                      {showFollowUpDate && (
                        <th style={{ width: 130 }}>
                          {/* Lookup fills this column with the patient's next
                            upcoming date of ANY kind — a booking counts — so
                            calling it "Follow-up Date" there reads as a
                            clinical follow-up the patient may not have. */}
                          {view === "lookup" ? "Next Visit" : "Follow-up Date"}
                        </th>
                      )}
                      {showOnlineConsult && <th style={{ minWidth: 170 }}>Online Consultation</th>}
                      <th style={{ width: 180 }}>Preferred Doctor</th>
                      <th style={{ width: 150 }}>Preferred Date</th>
                      <th style={{ width: 195 }}>Time Slot</th>
                      <th style={{ width: 130 }}>Home Collection</th>
                      <th className="tl" style={{ minWidth: 210 }}>
                        Notes / Reason
                      </th>
                      <th style={{ width: 160 }}>Prescription Explained By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => {
                      const isSaving = saving[row.id];
                      const callStat = row.call_status || "pending";
                      const callLogged = !NO_ATTEMPT_STATUSES.includes(callStat);
                      const showStat = row.show_no_show || "";

                      const isOpen = expanded === row.id;
                      const attempts = attemptCounts[row.id] || 0;
                      const activeCall = activeCalls[row.id] || null;
                      const callingIsMine =
                        !!activeCall &&
                        (activeCall.calling_by_id === currentDoctor?.id ||
                          (!activeCall.calling_by_id && activeCall.calling_by === loggedInName));
                      const rowLocked = !!activeCall && !callingIsMine;
                      const lockTitle = rowLocked
                        ? `${activeCall.calling_by} is calling this patient. Wait until they finish.`
                        : undefined;

                      return (
                        <Fragment key={row.id}>
                          <tr
                            className={[
                              "tbl__row",
                              showStat === "Show" ? "tbl__row--came" : "",
                              showStat === "No Show" ? "tbl__row--noshow" : "",
                              callStat === "not_picked" ? "tbl__row--notpicked" : "",
                              activeCall && !callingIsMine ? "tbl__row--calling" : "",
                              isSaving ? "tbl__row--saving" : "",
                              isOpen ? "tbl__row--open" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                          >
                            {/* Chevron toggle + the team-wide "calling now" flag.
                              First column so a call in progress is the first
                              thing any OBT agent sees on the row. */}
                            <td className="tc">
                              <div className="callcol">
                                <LastChangePill change={row.last_change} />
                                <button
                                  className={`chev ${isOpen ? "chev--open" : ""}`}
                                  title={isOpen ? "Hide call history" : "Show call history"}
                                  aria-label={isOpen ? "Hide call history" : "Show call history"}
                                  aria-expanded={isOpen}
                                  onClick={() => setExpanded(isOpen ? null : row.id)}
                                >
                                  <ChevronRight size={16} aria-hidden="true" />
                                  <span className="chev__txt">History</span>
                                </button>
                                <CallingFlag
                                  row={row}
                                  active={activeCall}
                                  mine={callingIsMine}
                                  claim={claimCall}
                                  release={releaseCall}
                                  takeOver={takeOverCall}
                                />
                              </div>
                            </td>

                            {/* # */}
                            <td className="tc">
                              <span className="rnum">{i + 1}</span>
                            </td>

                            {isMissed && (
                              <td>
                                <div className="fu-cell">
                                  <span className="fu-date">
                                    {prettyDateWithYear(row.missed_date)}
                                  </span>
                                  <span className="fu-time">
                                    {MISSED_KIND_LABEL[row.missed_kind] || "Visit"} ·{" "}
                                    {agoLabel(daysAgo(row.missed_date))}
                                  </span>
                                </div>
                              </td>
                            )}
                            {isMissed && (
                              <td className="miss-hist">
                                <div className="miss-hist__counts">
                                  Visits done {row.visit_count || 0} · Cancelled{" "}
                                  {row.cancelled_count || 0} · Rescheduled{" "}
                                  {row.rescheduled_count || 0} · Missed {row.missed_count || 0}
                                </div>
                                {MISS_RISK[row.miss_risk] && (
                                  <>
                                    <span
                                      className={`badge badge--${MISS_RISK[row.miss_risk].tone}`}
                                    >
                                      {MISS_RISK[row.miss_risk].label}
                                    </span>
                                    <div className="miss-hist__action">
                                      {MISS_RISK[row.miss_risk].action}
                                    </div>
                                  </>
                                )}
                                {UNREACHABLE_STATUSES.includes(row.call_status_any) &&
                                  (attemptCounts[row.id] || 0) >= 2 && (
                                    <div className="miss-hist__action">{UNREACHABLE_MISS_HINT}</div>
                                  )}
                              </td>
                            )}

                            {/* Time */}
                            {showApptDate && (
                              <td>
                                {row.appointment_date ? (
                                  <div className="fu-cell">
                                    <span className="fu-date">
                                      {prettyDate(row.appointment_date)}
                                    </span>
                                    {/* {row.time_slot && (
                                    <span className="fu-time">{row.time_slot}</span>
                                  )} */}
                                  </div>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                            )}

                            {showBookedOn && (
                              <td
                                title={
                                  row.booking_source
                                    ? `Booked by ${row.booked_by_name || row.booking_source}`
                                    : "First seen in Scribe (HealthRay booking)"
                                }
                              >
                                {row.booked_at ? (
                                  fmtDateTime(row.booked_at)
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                            )}
                            {showBookedOn && (
                              <td>
                                {row.booked_days_ago === null ||
                                row.booked_days_ago === undefined ? (
                                  <span className="muted">—</span>
                                ) : (
                                  `${row.booked_days_ago} ${row.booked_days_ago === 1 ? "day" : "days"}`
                                )}
                              </td>
                            )}

                            {showVisitStatus && (
                              <td>
                                {(() => {
                                  const onThisDate =
                                    String(row.appointment_date || "").slice(0, 10) === date;
                                  const st = visitStatus(onThisDate ? row.status : null);
                                  return (
                                    <span className={`badge badge--${st.tone}`}>{st.label}</span>
                                  );
                                })()}
                              </td>
                            )}

                            {/* Patient */}
                            <td>
                              <div className="pcell">
                                <span className="pcell__name">
                                  {row.patient_name || "—"}
                                  {row.via_preferred && (
                                    <span
                                      className="pref-tag"
                                      title={`Appears here because patient's preferred date is ${date}. Actual appointment: ${row.appointment_date}`}
                                    >
                                      <Star size={11} aria-hidden="true" />
                                      Preferred
                                    </span>
                                  )}
                                  {row.replaced_doctor && (
                                    <span
                                      className="pref-tag"
                                      title={`Another booking today with ${row.replaced_doctor} was cancelled — this is the booking that stands`}
                                    >
                                      {row.doctor_name === LAB_ONLY_DOCTOR
                                        ? `Consult with ${row.replaced_doctor} cancelled`
                                        : row.replaced_doctor === row.doctor_name
                                          ? "Rebooked"
                                          : `Doctor changed from ${row.replaced_doctor}`}
                                    </span>
                                  )}
                                  {row.app_confirmed_at && !row.moved_away && (
                                    <span
                                      className="app-confirmed-tag"
                                      title={`Patient tapped Confirm in the My Gini app on ${fmtDateTime(row.app_confirmed_at)}. Call to reconfirm closer to the day.`}
                                    >
                                      ✓ Confirmed in app · {fmtDateTime(row.app_confirmed_at)}
                                    </span>
                                  )}
                                  {row.app_service && (
                                    <span
                                      className="app-service-tag"
                                      title={`Booked from the patient's My Gini request for ${row.app_service.service}. Call to confirm before the day.`}
                                    >
                                      From app · {row.app_service.service}
                                    </span>
                                  )}
                                  {row.app_service?.new_date && (
                                    <span
                                      className="dcr-flag dcr-flag--pending"
                                      title="Decide it in Desk requests → App bookings"
                                    >
                                      Patient asked for {prettyDate(row.app_service.new_date)} · app
                                    </span>
                                  )}
                                  {row.moved_away && (
                                    <span
                                      className="moved-tag"
                                      title={`Moved to ${prettyDate(row.booked_on || row.booked_for_date)} — not coming on this day, so filters leave this patient out`}
                                    >
                                      Rescheduled →{" "}
                                      {prettyDate(row.booked_on || row.booked_for_date)}
                                    </span>
                                  )}
                                  {row.booked_on && (
                                    <span
                                      className="booked-tag"
                                      title={`Already booked for ${prettyDate(row.booked_on)} — no need to book again`}
                                    >
                                      Booked {prettyDate(row.booked_on)}
                                    </span>
                                  )}
                                  {row.is_booked && !row.booked_on && (
                                    <span className="booked-tag">Booked</span>
                                  )}
                                  {row.booking_lapsed && !row.is_booked && !row.booked_on && (
                                    <span
                                      className="lapsed-tag"
                                      title={`Marked booked for ${prettyDate(row.booked_for_date)}, but that date has passed and there is no newer appointment — call and book again`}
                                    >
                                      Booking lapsed · {prettyDate(row.booked_for_date)}
                                    </span>
                                  )}
                                  {row.booking_no_slot && !row.is_booked && !row.booked_on && (
                                    <span
                                      className="lapsed-tag"
                                      title={`Marked booked for ${prettyDate(row.booked_for_date)}, but no time is set — choose a time slot or use Book next`}
                                    >
                                      No time slot yet · {prettyDate(row.booked_for_date)}
                                    </span>
                                  )}
                                  {row.booking_status === "cancelled" && (
                                    <span className="cancel-tag">Cancelled</span>
                                  )}
                                  <BlockedBadge block={blocks[row.patient_id]} size="sm" />
                                </span>
                                <HomeSampleChip row={row} />
                                <PatientContact row={row} />
                                {row.address && (
                                  <span className="pcell__addr">
                                    <MapPin size={11} aria-hidden="true" />
                                    {row.address}
                                  </span>
                                )}
                                {row.condition && (
                                  <span className="pcell__cond">{row.condition}</span>
                                )}
                                {!compact && (
                                  <RowActions
                                    row={row}
                                    onBookNext={bookNext}
                                    onRecords={setRecordFor}
                                    onEditPatient={setEditPatientFor}
                                    lockTitle={rowLocked ? lockTitle : undefined}
                                  />
                                )}
                              </div>
                            </td>

                            {/* Biomarkers — auto from lab data */}
                            <td>
                              <BiomarkerCell bio={biomarkers[row.patient_id]} />
                            </td>

                            {/* Booking status — OBT marks a cancellation from the call */}
                            <td>
                              <ColorSelect
                                value={
                                  isMissed && STALE_ON_MISSED.includes(row.booking_status)
                                    ? ""
                                    : row.booking_status || ""
                                }
                                options={bookingStatusOptions(row)}
                                onChange={(v) => patch(row.id, "booking_status", v)}
                                disabled={rowLocked}
                                title={lockTitle}
                              />
                              {!isMissed &&
                                row.booking_status === "booked" &&
                                row.booked_by_name && (
                                  <span
                                    className="booked-by"
                                    title={row.booked_at ? fmtDateTime(row.booked_at) : undefined}
                                  >
                                    by {row.booked_by_name}
                                  </span>
                                )}
                            </td>

                            {/* Visit type */}
                            <td>
                              {(() => {
                                const visitType =
                                  view !== "lookup" &&
                                  isEarlierVisitDue(row, isMissed ? row.missed_date : date) &&
                                  isNewVisitType(row.visit_type)
                                    ? "Follow-Up"
                                    : row.visit_type;
                                return (
                                  visitType && (
                                    <span
                                      className={`badge badge--${isNewVisitType(visitType) ? "blue" : "amber"}`}
                                    >
                                      {visitType}
                                    </span>
                                  )
                                );
                              })()}
                              <ApprovalBadge appointmentId={row.id} timeSlot={row.time_slot} />
                            </td>

                            {/* Discount category — editable */}
                            <td>
                              <ColorSelect
                                value={row.patient_category || ""}
                                options={categoryOptions}
                                onChange={(v) => patch(row.id, "patient_category", v)}
                                disabled={rowLocked}
                                title={lockTitle}
                              />
                            </td>

                            {/* Mode of appointment — editable */}
                            <td>
                              <Dropdown
                                value={row.appointment_type || ""}
                                options={withCurrent(MODE_OPTIONS, row.appointment_type)}
                                onChange={(v) => patch(row.id, "appointment_type", v)}
                                disabled={rowLocked}
                                title={lockTitle}
                                variant="cell"
                                ariaLabel="Mode of appointment"
                              />
                            </td>

                            {/* Doctor — editable. Investigation/lab tests default to Hospital Admin. */}
                            <td>
                              {(() => {
                                const isInvestigation =
                                  (row.visit_type || "").toLowerCase() === "investigation";
                                // build option list; ensure current value + Hospital Admin are present
                                const opts = [...doctors];
                                if (!opts.includes("Dr. Hospital Admin"))
                                  opts.unshift("Dr. Hospital Admin");
                                if (row.doctor_name && !opts.includes(row.doctor_name))
                                  opts.unshift(row.doctor_name);
                                // for investigation rows with no doctor set, show Hospital Admin as selected
                                const current =
                                  row.doctor_name || (isInvestigation ? "Dr. Hospital Admin" : "");
                                return (
                                  <Dropdown
                                    value={current}
                                    options={[
                                      { value: "", label: "— Assign Doctor" },
                                      ...opts.map((d) => ({ value: d, label: d })),
                                    ]}
                                    onChange={(v) => patch(row.id, "doctor_name", v)}
                                    disabled={rowLocked}
                                    title={lockTitle}
                                    variant="cell"
                                    ariaLabel="Doctor"
                                  />
                                );
                              })()}
                            </td>

                            <td>
                              <LastVisitCell lv={lastVisit[row.patient_id]} />
                            </td>

                            {/* Came? */}
                            {showShowNoShow && (
                              <td>
                                <ColorSelect
                                  value={row.show_no_show}
                                  options={SHOW_STATUSES}
                                  onChange={(v) => patch(row.id, "show_no_show", v)}
                                  disabled={rowLocked}
                                  title={lockTitle}
                                />
                              </td>
                            )}

                            {/* Call status */}
                            {showCallStatus && (
                              <td>
                                <div className="callstat-cell">
                                  <ColorSelect
                                    value={callStat}
                                    options={callStatusOptions(callStat)}
                                    onChange={(v) => handleCallStatus(row, v)}
                                    disabled={rowLocked}
                                    title={lockTitle}
                                  />
                                  {attempts > 0 && (
                                    <button
                                      className="attempt-badge"
                                      title={`${attempts} call attempt(s) — click to view history`}
                                      onClick={() => setExpanded(isOpen ? null : row.id)}
                                    >
                                      <Phone size={11} aria-hidden="true" />×{attempts}
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}

                            {/* Recovery — is patient improving? */}
                            {showRecovery && (
                              <td>
                                <ColorSelect
                                  value={row.pt_recovery}
                                  options={RECOVERY_STATUSES}
                                  onChange={(v) => patch(row.id, "pt_recovery", v)}
                                  disabled={rowLocked}
                                  title={lockTitle}
                                />
                              </td>
                            )}

                            {/* Called by — auto-fills logged-in user, editable, with dropdown.
                          Locked until the call status says a call happened: a name
                          filled in beside "Not Called Yet" reads as a call nobody made. */}
                            {showCalledBy && (
                              <td>
                                <input
                                  list="cc-agents-list"
                                  defaultValue={
                                    callLogged
                                      ? row.call_made_by ||
                                        activeCall?.calling_by ||
                                        loggedInName ||
                                        ""
                                      : row.call_made_by || ""
                                  }
                                  key={`cb-${row.id}-${row.call_made_by}-${activeCall?.calling_by || ""}-${callLogged ? 1 : 0}`}
                                  disabled={!callLogged || rowLocked}
                                  title={lockTitle || (callLogged ? undefined : CALL_LOCK_HINT)}
                                  onBlur={(e) => {
                                    const v = e.target.value.trim();
                                    if (v !== (row.call_made_by || ""))
                                      patch(row.id, "call_made_by", v);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") e.target.blur();
                                  }}
                                  placeholder={callLogged ? "CC name" : "Set call status"}
                                  className="cc-input"
                                />
                              </td>
                            )}

                            {/* Call date — locked with Called By, for the same reason */}
                            {showCallDate && (
                              <td title={lockTitle || (callLogged ? undefined : CALL_LOCK_HINT)}>
                                <DatePicker
                                  value={row.call_date || ""}
                                  onChange={(v) => patch(row.id, "call_date", v)}
                                  placeholder="—"
                                  disabled={!callLogged || rowLocked}
                                  style={CELL_DATE_STYLE}
                                />
                              </td>
                            )}

                            {/* Follow-up date — next booked appt, else prescription timing/notes.
                          Hidden on the Tomorrow tab (every row is due tomorrow). */}
                            {showFollowUpDate && (
                              <td>
                                {(() => {
                                  if (isInvestigationVisit(row))
                                    return <span className="muted">—</span>;
                                  // 1) Next booked appointment after this visit → most reliable date
                                  if (row.follow_up_date) {
                                    return (
                                      <div className="fu-cell">
                                        <span className="fu-date">{row.follow_up_date}</span>
                                        {row.follow_up_time && (
                                          <span className="fu-time">{row.follow_up_time}</span>
                                        )}
                                      </div>
                                    );
                                  }
                                  // 2) Else the latest prescription's follow-up DATE or
                                  //    timing only. The free-text notes (e.g. "FBG and PP
                                  //    glucose charting") are clinical instructions, not a
                                  //    date — never render them as the cell value; keep them
                                  //    on hover so the info isn't lost.
                                  const hr = row.healthray_follow_up || row.last_rx_follow_up || {};
                                  const hrDate = hr.date || "";
                                  const rawTiming = hr.timing || "";
                                  const hrTiming = followUpTiming(rawTiming);
                                  const hrNotes = [hrTiming ? "" : rawTiming, hr.notes || ""]
                                    .filter(Boolean)
                                    .join(" · ");
                                  const dueDate = hrDate
                                    ? ""
                                    : followUpDueDate(
                                        row.appointment_date,
                                        rawTiming,
                                        row.doctor_off_weekdays,
                                        row.doctor_open_dates,
                                      );
                                  if (hrDate || hrTiming || dueDate) {
                                    return (
                                      <div
                                        className="fu-cell"
                                        title={
                                          dueDate
                                            ? `${hrTiming || rawTiming} after the visit on ${prettyDate(row.appointment_date)} — the prescription gives no exact date`
                                            : undefined
                                        }
                                      >
                                        {hrDate && <span className="fu-date">{hrDate}</span>}
                                        {dueDate && (
                                          <span className="fu-date">≈ {prettyDate(dueDate)}</span>
                                        )}
                                        {hrTiming && <span className="fu-time">{hrTiming}</span>}
                                      </div>
                                    );
                                  }
                                  return (
                                    <span className="muted" title={hrNotes || undefined}>
                                      —
                                    </span>
                                  );
                                })()}
                              </td>
                            )}

                            {showOnlineConsult && (
                              <td>
                                {row.online_consult ? (
                                  <div
                                    className="fu-cell"
                                    title={row.online_consult.note || undefined}
                                  >
                                    <PreferredDateCell
                                      label="Online consultation date"
                                      value={row.online_consult.date || ""}
                                      patientId={row.patient_id}
                                      doctor={row.doctor_name}
                                      mode="online"
                                      onChange={(v) =>
                                        saveOnlineConsult.mutate({
                                          id: row.id,
                                          date: v || null,
                                          note: row.online_consult.note || null,
                                        })
                                      }
                                      disabled={rowLocked || saveOnlineConsult.isPending}
                                      title={lockTitle}
                                    />
                                    {row.online_consult.date && row.online_consult.note && (
                                      <span className="fu-time online-consult-note">
                                        {row.online_consult.note}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span
                                    className="muted"
                                    title="Set from the prescription once the patient has a Gini Flow visit"
                                  >
                                    —
                                  </span>
                                )}
                              </td>
                            )}

                            {/* Preferred doctor — doctor the patient prefers (editable) */}
                            <td>
                              <Dropdown
                                value={row.preferred_doctor || ""}
                                options={[
                                  { value: "", label: "— No preference" },
                                  ...(row.preferred_doctor &&
                                  !doctors.includes(row.preferred_doctor)
                                    ? [row.preferred_doctor, ...doctors]
                                    : doctors
                                  ).map((d) => ({ value: d, label: d })),
                                ]}
                                onChange={(v) => patch(row.id, "preferred_doctor", v)}
                                disabled={rowLocked}
                                title={lockTitle}
                                variant="cell"
                                ariaLabel="Preferred doctor"
                              />
                            </td>

                            {/* Preferred date — date the patient wants (editable) */}
                            <td>
                              <PreferredDateCell
                                value={row.preferred_date}
                                patientId={row.patient_id}
                                doctor={row.preferred_doctor || row.doctor_name}
                                mode={isOnlineRow(row) ? "online" : "physical"}
                                onChange={(v) => changePreferredDate(row, v)}
                                disabled={rowLocked}
                                title={lockTitle}
                              />
                              <AppDateFlag
                                pending={appDateAsks.pending.get(row.id)}
                                approved={row.preferred_date && setFromApp(row.preferred_set_by)}
                              />
                            </td>

                            <td>
                              {isOnlineRow(row) ? (
                                <Dropdown
                                  value=""
                                  options={[{ value: "", label: ONLINE_NO_SLOT }]}
                                  onChange={() => {}}
                                  disabled
                                  title={ONLINE_SLOT_HINT}
                                  variant="cell"
                                  ariaLabel="Preferred time: not needed for an online visit"
                                />
                              ) : (
                                <RowTimeSlot
                                  row={row}
                                  daySlots={
                                    slotsFromSchedule
                                      ? scheduleSlots[`${slotDoctor(row)}|${slotCountDate(row)}`]
                                      : null
                                  }
                                  counts={slotCounts}
                                  onChange={(v) => patch(row.id, "preferred_time_slot", v)}
                                  disabled={!canAssignSlots || rowLocked}
                                  title={lockTitle || (canAssignSlots ? undefined : NO_SLOT_ACCESS)}
                                />
                              )}
                            </td>

                            <td>
                              <ColorSelect
                                value={row.home_collection ? "yes" : "no"}
                                options={HOME_COLLECTION_OPTIONS}
                                onChange={(v) => patch(row.id, "home_collection", v === "yes")}
                                disabled={rowLocked}
                                title={lockTitle}
                              />
                            </td>

                            {/* Notes / reason (multiline) */}
                            <td>
                              <InlineEdit
                                value={row.call_notes}
                                onChange={(v) => patch(row.id, "call_notes", v)}
                                disabled={rowLocked}
                                lockTitle={lockTitle}
                                placeholder="Patient said… / reason…"
                                multiline
                              />
                            </td>

                            {/* Prescription explained by — editable */}
                            <td>
                              <InlineEdit
                                value={row.prescription_explained_by}
                                onChange={(v) => patch(row.id, "prescription_explained_by", v)}
                                disabled={rowLocked}
                                lockTitle={lockTitle}
                                placeholder="Explained by…"
                              />
                            </td>
                          </tr>

                          {isOpen && (
                            <CallHistoryPanel
                              row={row}
                              lockTitle={rowLocked ? lockTitle : undefined}
                              ccAgents={ccAgents}
                              colSpan={colSpan}
                              details={compact ? compactDetails(row) : null}
                              actions={
                                compact ? (
                                  <RowActions
                                    row={row}
                                    onBookNext={bookNext}
                                    onRecords={setRecordFor}
                                    onEditPatient={setEditPatientFor}
                                    lockTitle={rowLocked ? lockTitle : undefined}
                                  />
                                ) : null
                              }
                            />
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* ── Load more (pagination) ── */}
            {showRows && (
              <div className="ghm__load-more">
                {listQuery.hasNextPage ? (
                  <button
                    type="button"
                    className="ghm__load-more-btn"
                    onClick={loadMore}
                    disabled={loadingMore}
                  >
                    {loadingMore ? "Loading…" : `Load More (${rows.length} of ${total})`}
                  </button>
                ) : (
                  rows.length > PAGE_SIZE && (
                    <div className="ghm__load-more-end">— Showing all {total} —</div>
                  )
                )}
              </div>
            )}
          </>
        )}
      </div>
    </ApprovalsProvider>
  );
}
