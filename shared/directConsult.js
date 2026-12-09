import { chainIndex, isChainStatus } from "./giniflowStatus.js";

export const sqlKey = (column) =>
  `regexp_replace(regexp_replace(lower(btrim(COALESCE(${column}, ''))), '^dr\\.?\\s*', ''), '[^a-z]', '', 'g')`;

export const directConsultSql = (column) =>
  `EXISTS (SELECT 1 FROM doctors dc
            WHERE dc.direct_consult
              AND ${sqlKey("dc.name")} = ${sqlKey(column)}
              AND ${sqlKey(column)} <> '')`;

export const CONSULT_CHOICES = [
  { value: "chief", label: "Chief Consultant Only" },
  { value: "consultant", label: "Consultant Only" },
  { value: "both", label: "Both" },
];

export const DESK_CONSULT_CHOICES = CONSULT_CHOICES.filter((c) => c.value !== "consultant");

export const consultSide = (step) => {
  if (step.catalogId === "wait_sd") return "consultant";
  if (step.catalogId === "wait_chief") return "chief";
  if (step.catalogId === "rx_ready") return null;
  if (step.role === "sd") return "consultant";
  if (step.role === "chief" || step.role === "mo") return "chief";
  return null;
};

export const keepsForChoice = (step, choice) => {
  if (choice === "both") return true;
  const side = consultSide(step);
  return !side || side === choice;
};

export const withoutChief = (steps) => steps.filter((step) => keepsForChoice(step, "consultant"));

export const onlineConsultChoice = (chiefStep) => (chiefStep === true ? "chief" : "consultant");

const CONSULT_CHAIN = ["ready_for_doctor", "with_sd", "with_doctor"];
const SEEN_CHAIN = ["with_sd", "with_doctor"];

export const isConsultStop = (step) =>
  consultSide(step) !== null && CONSULT_CHAIN.includes(step.chainStatus);

export const consultChoiceOf = (steps) => {
  const sides = new Set(
    steps.filter((s) => s.status !== "skipped" && isConsultStop(s)).map(consultSide),
  );
  if (sides.has("chief") && sides.has("consultant")) return "both";
  if (sides.has("chief")) return "chief";
  if (sides.has("consultant")) return "consultant";
  return null;
};

export const consultChoiceLock = (steps, visitStatus) => {
  if (!consultChoiceOf(steps)) return "This journey has no Chief or consultant stop to change.";
  const seen = steps.some(
    (s) =>
      isConsultStop(s) &&
      SEEN_CHAIN.includes(s.chainStatus) &&
      ["in_progress", "done"].includes(s.status),
  );
  const open =
    isChainStatus(visitStatus) &&
    chainIndex(visitStatus) <= chainIndex("ready_for_doctor") &&
    !SEEN_CHAIN.includes(visitStatus);
  if (seen || !open)
    return "The consultation type can only be changed before the consultation starts.";
  return null;
};
