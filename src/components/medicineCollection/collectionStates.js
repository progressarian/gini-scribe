import { CircleCheck, CircleDashed, CircleSlash, CircleX, Clock } from "lucide-react";

export const MARKS = [
  { key: "given", label: "Given", icon: CircleCheck, tone: "green" },
  { key: "partial", label: "Partial", icon: CircleDashed, tone: "amber" },
  { key: "not_given", label: "Not given", icon: CircleX, tone: "red" },
];

export const REASONS = [
  { value: "out_of_stock", label: "Out of stock" },
  { value: "patient_declined", label: "Patient declined" },
  { value: "buying_outside", label: "Buying outside" },
  { value: "not_available", label: "Not available" },
  { value: "other", label: "Other" },
];

const REASON_LABEL = Object.fromEntries(REASONS.map(({ value, label }) => [value, label]));
export const reasonText = (reason) => REASON_LABEL[reason] || reason || "—";

export const ROLLUPS = [
  { key: "all", label: "All collected", icon: CircleCheck, tone: "green" },
  { key: "partial", label: "Partial", icon: CircleDashed, tone: "amber" },
  { key: "none", label: "None collected", icon: CircleX, tone: "red" },
  { key: "pending", label: "Pending", icon: Clock, tone: "muted" },
  { key: "none_prescribed", label: "No medicines", icon: CircleSlash, tone: "muted" },
];
