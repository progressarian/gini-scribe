import {
  ArrowUp,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Eye,
  FileClock,
  FileX,
  Flag,
  FlaskConical,
  Hourglass,
  Stethoscope,
  TrendingUp,
  Users,
} from "lucide-react";

export const CATEGORY_BADGE = {
  worse_out_of_range: { cls: "b-red", label: "HbA1c: Worse", icon: TrendingUp },
  worse_in_range: { cls: "b-amb", label: "HbA1c: Watch", icon: Eye },
  getting_better: { cls: "b-amb", label: "HbA1c: Flag", icon: Flag },
  in_control: { cls: "b-grn", label: "HbA1c: In control", icon: CircleCheck },
  no_reports: { cls: "b-blu", label: "HbA1c: No reports", icon: FileX },
};

export const PRIORITY_CHIP = {
  urgent: { cls: "pri-urgent", label: "Urgent", icon: CircleAlert },
  high: { cls: "pri-high", label: "High", icon: ArrowUp },
};

export const RESULT_ICONS = {
  ready: CircleCheck,
  partial: FlaskConical,
  pending: Hourglass,
  awaiting: Hourglass,
  previous: FileClock,
  missing: CircleX,
};

export const DOCTOR_GROUPS = [
  {
    key: "withMe",
    icon: Stethoscope,
    title: "With me now",
    detail: "in visit",
    empty: "No patient in the room",
  },
  {
    key: "withOtherDoctor",
    icon: Users,
    title: "In consultation elsewhere",
    detail: "another doctor's room",
    hideWhenEmpty: true,
  },
  {
    key: "resultsReady",
    icon: ClipboardCheck,
    title: "Results ready",
    detail: "waiting for me",
    empty: "Nobody is ready for you yet",
  },
  {
    key: "pipeline",
    icon: Hourglass,
    title: "In pipeline",
    detail: "not ready yet",
    empty: "Nobody in your pipeline right now",
  },
  {
    key: "done",
    icon: CircleCheck,
    title: "Completed",
    empty: "No consultation completed yet",
    hideWhenEmpty: true,
  },
  {
    key: "earlier",
    icon: CalendarDays,
    title: "Earlier days",
    detail: "tests pending or new reports",
    hideWhenEmpty: true,
  },
];

const TRACK_STATE = { done: "done", current: "now", todo: "next" };

export const trackSteps = (journey) => {
  const lastReached = journey.findLastIndex((step) => step.state !== "todo");
  return journey.map((step, index) => ({
    name: step.label,
    state: step.state === "todo" && index < lastReached ? "skipped" : TRACK_STATE[step.state],
  }));
};
