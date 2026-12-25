import {
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Eye,
  FileX,
  FlaskConical,
  Hourglass,
  Stethoscope,
  TrendingUp,
  UserRound,
  Users,
} from "lucide-react";
import { CHAIN } from "../../../../shared/giniflowStatus";

export const CATEGORY = {
  worse_out_of_range: { cls: "b-red", icon: TrendingUp, label: "HbA1c: Worse — out of range" },
  worse_in_range: { cls: "b-amb", icon: Eye, label: "HbA1c: Worse — in range" },
  getting_better: { cls: "b-amb", icon: ClipboardCheck, label: "HbA1c: Getting better" },
  in_control: { cls: "b-grn", icon: CircleCheck, label: "HbA1c: In control" },
  no_reports: { cls: "b-ink", icon: FileX, label: "HbA1c: No reports" },
};

export const OTHER_CONSULTANTS = {
  key: "otherConsultants",
  icon: Stethoscope,
  title: "Other consultants' patients",
  detail: "opens the consultant screen",
};

export const MO_GROUPS = [
  { key: "withMe", icon: Stethoscope, title: "With me now", sub: "at my desk" },
  { key: "waitingForMe", icon: Hourglass, title: "Waiting for me", sub: "ready to call" },
  { key: "awaitingResults", icon: FlaskConical, title: "Waiting on results", sub: "at the lab" },
  {
    key: "missingReports",
    icon: CircleX,
    title: "Missing reports",
    sub: "can't proceed",
    detail: "can't proceed",
  },
  {
    key: "inPipeline",
    icon: ClipboardCheck,
    title: "In pipeline",
    sub: "not ready yet",
    detail: "you can add data before they reach you",
  },
  {
    key: "waitingForDoctor",
    icon: UserRound,
    title: "Waiting for the doctor",
    sub: "can still add data",
    detail: "you can add data until the doctor calls them in",
  },
  {
    key: "withOtherSd",
    icon: Users,
    title: "With another SD",
    sub: "at their desk",
    detail: "opening one moves them to you",
  },
  { key: "done", icon: CircleCheck, title: "Passed on / closed", sub: "finished here" },
];

export const WAIT_WORD = {
  with_sd: "at my desk",
  with_vitals: "at vitals",
  with_doctor: "with the doctor",
  ready_for_doctor: "waiting for the doctor",
  doctor_done: "since the doctor",
};

export const LAB_STAGE = {
  ordered: "ordered — not paid yet",
  payment_pending: "waiting on payment",
  paid: "paid — sample not drawn yet",
  drawing: "being drawn at Lab 1 now",
  sample_collected: "sample taken, not sent yet",
  sample_sent: "sent to the lab",
  sent_outside: "sent to outside lab",
  sample_received: "received at the lab",
  processing: "on the analyser",
  results_ready: "reporting",
};

const CHIEF_STOP = "Chief Endo";
const STOPS = [
  { name: "Check-in", from: "checked_in", until: "vitals_pending" },
  { name: "Vitals", from: "vitals_pending", until: "vitals_done" },
  { name: CHIEF_STOP, from: "vitals_done", until: "ready_for_doctor" },
  { name: "Doctor", from: "ready_for_doctor", until: "pharmacy_pending" },
  { name: "Pharmacy", from: "pharmacy_pending", until: null },
];

export const journeySteps = (status, atLab = false) => {
  const here = CHAIN.indexOf(status);
  const steps = STOPS.map(({ name, from, until }) => {
    const end = until ? CHAIN.indexOf(until) : CHAIN.length;
    if (here < 0 || here < CHAIN.indexOf(from)) return { name, state: "next" };
    return { name, state: here >= end ? "done" : "now" };
  });
  const chief = steps.findIndex((step) => step.name === CHIEF_STOP);
  if (atLab && status !== "with_sd" && steps[chief].state === "now") {
    steps[chief] = { ...steps[chief], state: "next" };
    steps.splice(chief, 0, { name: "Lab", state: "now" });
  }
  return steps;
};
