import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  Info,
  Layers,
  PackageCheck,
  TriangleAlert,
} from "lucide-react";

const PENDING = {
  key: "pending",
  label: "Pending",
  sub: "waiting for you",
  icon: Clock,
  tone: "amber",
};
const APPROVED = {
  key: "approved",
  label: "Approved",
  sub: "accepted",
  icon: CircleCheck,
  tone: "green",
};
const REJECTED = {
  key: "rejected",
  label: "Rejected",
  sub: "turned down",
  icon: CircleX,
  tone: "red",
};
const allOf = (sub) => ({ key: "all", label: "All", sub, icon: Layers, tone: "muted" });

export const REFILL_STATES = [
  allOf("every request"),
  PENDING,
  { ...APPROVED, sub: "to be given" },
  {
    key: "fulfilled",
    label: "Fulfilled",
    sub: "medicines given",
    icon: PackageCheck,
    tone: "blue",
  },
  REJECTED,
];

export const DOSE_STATES = [
  allOf("every request"),
  PENDING,
  APPROVED,
  REJECTED,
  { key: "cancelled", label: "Cancelled", sub: "withdrawn", icon: Ban, tone: "muted" },
];

export const SIDE_EFFECT_STATES = [
  allOf("every report"),
  { key: "active", label: "Active", sub: "needs follow-up", icon: CircleAlert, tone: "amber" },
  { key: "resolved", label: "Resolved", sub: "follow-up done", icon: CircleCheck, tone: "green" },
];

export const SEVERITIES = [
  { key: "warn", label: "Warning", icon: TriangleAlert, tone: "red" },
  { key: "uncommon", label: "Uncommon", icon: CircleAlert, tone: "amber" },
  { key: "common", label: "Common", icon: Info, tone: "muted" },
];

export const stateIn = (states, key, fallback) =>
  states.find((state) => state.key === key) || states.find((state) => state.key === fallback);
