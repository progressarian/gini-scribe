import {
  Ban,
  Calculator,
  CalendarClock,
  Check,
  CircleCheck,
  ClipboardList,
  Droplet,
  FileCheck2,
  FlaskConical,
  House,
  Inbox,
  ListTodo,
  LockOpen,
  Mail,
  Microscope,
  PackageCheck,
  PhoneCall,
  Pill,
  Play,
  Send,
  TestTube,
  Upload,
} from "lucide-react";
import { SENT_OUTSIDE } from "../../../../shared/labStages.js";

export { minutesSince } from "../../../lib/giniflowTime";

export const STAGE_ICONS = {
  pending: PhoneCall,
  drawing: Droplet,
  collected: TestTube,
  sent: Send,
  received: PackageCheck,
  processing: Microscope,
  results: CircleCheck,
  reported: FileCheck2,
};

const ACTION_ICONS = {
  drawing: Play,
  drawing_started: Play,
  sample_collected: TestTube,
  sample_taken: TestTube,
  sample_sent: Send,
  [SENT_OUTSIDE]: Mail,
  sample_received: PackageCheck,
  processing: Microscope,
  results_ready: CircleCheck,
  uploaded: Upload,
  report_uploaded: Check,
};

export const actionIcon = (action) => ACTION_ICONS[action] || Check;

export const VIEW_ICONS = {
  queue: ListTodo,
  home: House,
  calculator: Calculator,
  pharmacy: Pill,
  requests: CalendarClock,
  outside: Mail,
  cancelled: Ban,
  releases: LockOpen,
  analyzer: FlaskConical,
};

export const VIEW_INFO = {
  queue:
    "Uploading a report sets the patient to Results ready on the MO and SD dashboards straight away.",
  calculator:
    "Work out what lab tests will cost, with coupons and a discount. Nothing is saved and no bill is made.",
  outside:
    "Outsourced tests from every day whose report has not been uploaded yet, and the ones uploaded today. Mark the sample sent when it leaves, and upload the report when it comes back.",
  cancelled:
    "Tests cancelled at this station in the last 3 days. Restore one cancelled by mistake.",
};

export const ROOM_ICONS = {
  all: { first: PhoneCall, last: CircleCheck },
  collection: { first: PhoneCall, last: Send },
  processing: { first: Inbox, last: FileCheck2 },
};

export const RECORD_ICON = ClipboardList;

export const plainLabel = (label) => (label || "").replace(/^[^\p{L}\p{N}“"]+/u, "");

export const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      })
    : "—";

export const shortDate = (iso) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
    : null;

export const dayText = (day) =>
  day
    ? new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "No date";

export const waitText = (minutes) => {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24)
    return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours / 24}d`;
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
};

const earliest = (times) => (times.length ? Math.min(...times) : null);
const latest = (times) => (times.length ? Math.max(...times) : null);
const timeOf = (iso) => (iso ? new Date(iso).getTime() : NaN);

export const minutesBetween = (from, to) => {
  const minutes = Math.round((timeOf(to) - timeOf(from)) / 60000);
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
};

export const orderTurnaround = (order) =>
  minutesBetween(order.collectedAt, order.resultsAt || order.uploadedAt);

const caseTimes = (item) => {
  const at = (name) => (item.actions || []).find((action) => action.action === name);
  const taken = at("sample_taken");
  return {
    from: timeOf(taken?.collectedAt || taken?.at || item.collectedOn),
    to: timeOf(
      item.resultSavedOn || at("results_ready")?.at || item.reportedOn || at("report_uploaded")?.at,
    ),
  };
};

export const casesTurnaround = (cases) => {
  const times = cases.map(caseTimes);
  if (times.some(({ from, to }) => Number.isNaN(from) || Number.isNaN(to))) return null;
  return minutesBetween(earliest(times.map(({ from }) => from)), latest(times.map(({ to }) => to)));
};

export const countOf = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export const ageSex = ({ age, sex }) =>
  [age == null || age === "" ? null : `${age}y`, sex].filter(Boolean).join(" / ");

const AVATAR_COLOURS = ["#374151", "#1e3a5f", "#14532d", "#7c2d12", "#7f1d1d", "#b45309"];

export const avatarColour = (id) => AVATAR_COLOURS[Math.abs(id ?? 0) % AVATAR_COLOURS.length];

export const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

export const stationPill = (row) => {
  if (row.labOnly)
    return {
      cls: "sp-process",
      text: "Lab only",
      sub: row.finished ? "has left the floor" : "checked in · free to call",
    };
  if (!row.station)
    return {
      cls: "sp-process",
      text: "Lab only",
      sub: row.lastSeenOn
        ? `walk-in · last seen ${shortDate(row.lastSeenOn)}`
        : "walk-in · no booking",
    };
  if (row.finished) return { cls: "sp-done", text: row.station, sub: "has left the floor" };
  if (row.inARoom)
    return { cls: "sp-ready", text: row.station, sub: "in the room — collect there" };
  const at = row.statusLabel || row.station;
  if (row.awaitingResults)
    return row.stage.key === "pending"
      ? { cls: "sp-sample", text: "Sample not taken", sub: `${at} · nothing drawn yet` }
      : {
          cls: "sp-sample",
          text: "Waiting for lab reports",
          sub: `${at} · floor held on this sample`,
        };
  return { cls: "sp-sample", text: at, sub: "waiting — free to call" };
};

export const reportTitle = (label, { name, fileNo }) =>
  `${label} — ${name}${fileNo ? ` (${fileNo})` : ""}`;

export const uploadedText = ({ uploadedAt, uploadedBy }) =>
  `${new Date(uploadedAt).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  })}${uploadedBy ? ` by ${uploadedBy}` : ""}`;
